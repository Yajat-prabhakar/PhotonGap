'use client'

import { useState, useRef, useCallback } from 'react'
import {
  SessionState,
  SessionRole,
  PhotonFrame,
  FLAG_INIT,
  FLAG_INIT_ACK,
  FLAG_DATA,
  FLAG_ACK,
  FLAG_NACK,
  FLAG_EOF,
  generateSessionId,
  chunkFile,
  assembleFile,
  crc32,
  calcThroughput,
  SLIDING_WINDOW_SIZE,
  MAX_RETRIES,
} from '@photongap/protocol'
import { calcBytesPerFrame } from '../lib/encoder'

// ── What the UI sees ──────────────────────────
export interface TransferStats {
  role: SessionRole
  sessionId: string
  fileName: string
  fileSizeBytes: number
  bytesTransferred: number
  totalFrames: number
  framesReceived: number
  throughputBps: number        // bytes per second
  signalStrength: number       // 0–1
  status: TransferStatus
  errorMessage: string | null
  completedFile: { name: string; type: string; data: Uint8Array } | null
}

export type TransferStatus =
  | 'idle'
  | 'handshake'
  | 'transferring'
  | 'reassembling'
  | 'complete'
  | 'error'

const INITIAL_STATS: TransferStats = {
  role: 'idle',
  sessionId: '',
  fileName: '',
  fileSizeBytes: 0,
  bytesTransferred: 0,
  totalFrames: 0,
  framesReceived: 0,
  throughputBps: 0,
  signalStrength: 0,
  status: 'idle',
  errorMessage: null,
  completedFile: null,
}

export function useSession(canvasW: number, canvasH: number) {
  const [stats, setStats] = useState<TransferStats>(INITIAL_STATS)
  const sessionRef = useRef<Partial<SessionState>>({})
  const chunksRef = useRef<Uint8Array[]>([])
  const retriesRef = useRef<Map<number, number>>(new Map())

  const bytesPerFrame = calcBytesPerFrame(canvasW, canvasH)

  // ── Update stats helper ───────────────────────
  const update = useCallback((patch: Partial<TransferStats>) => {
    setStats(prev => ({ ...prev, ...patch }))
  }, [])

  // ── Start as SENDER ───────────────────────────
  const initSender = useCallback((file: File): Promise<PhotonFrame[]> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = (e) => {
        const data = new Uint8Array(e.target!.result as ArrayBuffer)
        const sessionId = generateSessionId()
        const chunks = chunkFile(data, bytesPerFrame)

        chunksRef.current = chunks
        retriesRef.current = new Map()

        sessionRef.current = {
          role: 'sender',
          sessionId,
          totalFrames: chunks.length,
          fileName: file.name,
          fileType: file.type,
          fileSizeBytes: data.length,
          startTime: Date.now(),
          bytesTransferred: 0,
          receivedFrames: new Set(),
          missingFrames: new Set(),
          assembledChunks: new Map(),
        }

        update({
          role: 'sender',
          sessionId,
          fileName: file.name,
          fileSizeBytes: data.length,
          totalFrames: chunks.length,
          status: 'handshake',
        })

        // Build all frames upfront
        const frames: PhotonFrame[] = chunks.map((chunk, i) => ({
          frameId: i,
          totalFrames: chunks.length,
          flags: i === chunks.length - 1 ? FLAG_DATA | FLAG_EOF : FLAG_DATA,
          sessionId,
          checksum: crc32(chunk),
          payload: chunk,
        }))

        resolve(frames)
      }
      reader.onerror = () => reject(new Error('File read failed'))
      reader.readAsArrayBuffer(file)
    })
  }, [bytesPerFrame, update])

  // ── Handle incoming frame (RECEIVER side) ─────
  const handleIncomingFrame = useCallback((frame: PhotonFrame, signalStrength: number) => {
    const s = sessionRef.current

    // INIT frame — sender is announcing a new session
    if (frame.flags & FLAG_INIT) {
      const sessionId = frame.sessionId
      sessionRef.current = {
        role: 'receiver',
        sessionId,
        totalFrames: 0,   // learned from first DATA frame
        startTime: Date.now(),
        bytesTransferred: 0,
        receivedFrames: new Set(),
        missingFrames: new Set(),
        assembledChunks: new Map(),
        fileName: '',
        fileType: '',
        fileSizeBytes: 0,
      }

      update({
        role: 'receiver',
        sessionId,
        status: 'handshake',
        signalStrength,
      })

      // Return INIT_ACK frame for sender to display
      return buildAckFrame(sessionId, -1, FLAG_INIT_ACK)
    }

    // DATA frame
    if (frame.flags & FLAG_DATA) {
      const session = sessionRef.current
      if (!session.assembledChunks) return null

      // First data frame tells us total frames
      if (!session.totalFrames) {
        session.totalFrames = frame.totalFrames
        update({
          totalFrames: frame.totalFrames,
          status: 'transferring',
        })
      }

      // Store chunk if not already received
      if (!session.assembledChunks.has(frame.frameId)) {
        session.assembledChunks.set(frame.frameId, frame.payload)
        session.receivedFrames!.add(frame.frameId)

        const bytesTransferred = (session.bytesTransferred ?? 0) + frame.payload.length
        session.bytesTransferred = bytesTransferred

        update({
          framesReceived: session.receivedFrames!.size,
          bytesTransferred,
          throughputBps: calcThroughput(bytesTransferred, session.startTime!),
          signalStrength,
        })
      }

      // EOF — try to assemble
      if (frame.flags & FLAG_EOF) {
        update({ status: 'reassembling' })
        const assembled = assembleFile(session.assembledChunks, session.totalFrames!)

        if (assembled) {
          update({
            status: 'complete',
            completedFile: {
              name: session.fileName ?? 'received_file',
              type: session.fileType ?? 'application/octet-stream',
              data: assembled,
            },
          })
        } else {
          // Find missing frames and send NACK
          const missing: number[] = []
          for (let i = 0; i < session.totalFrames!; i++) {
            if (!session.assembledChunks.has(i)) missing.push(i)
          }
          // For now just report — retransmit logic is in the sender loop
          update({ status: 'transferring' })
        }
      }

      return buildAckFrame(session.sessionId!, frame.frameId, FLAG_ACK)
    }

    return null
  }, [update])

  // ── Handle ACK frame (SENDER side) ───────────
  const handleAck = useCallback((frame: PhotonFrame): {
    advance: boolean
    retransmit: number | null
  } => {
    if (frame.flags & FLAG_ACK) {
      const session = sessionRef.current
      session.receivedFrames?.add(frame.frameId)

      const bytes = (session.bytesTransferred ?? 0) +
        (chunksRef.current[frame.frameId]?.length ?? 0)
      session.bytesTransferred = bytes

      update({
        framesReceived: session.receivedFrames!.size,
        bytesTransferred: bytes,
        throughputBps: calcThroughput(bytes, session.startTime!),
      })

      return { advance: true, retransmit: null }
    }

    if (frame.flags & FLAG_NACK) {
      const retries = (retriesRef.current.get(frame.frameId) ?? 0) + 1
      retriesRef.current.set(frame.frameId, retries)

      if (retries > MAX_RETRIES) {
        update({ status: 'error', errorMessage: `Frame ${frame.frameId} failed after ${MAX_RETRIES} retries` })
        return { advance: false, retransmit: null }
      }

      return { advance: false, retransmit: frame.frameId }
    }

    return { advance: false, retransmit: null }
  }, [update])

  const reset = useCallback(() => {
    sessionRef.current = {}
    chunksRef.current = []
    retriesRef.current = new Map()
    setStats(INITIAL_STATS)
  }, [])

  return {
    stats,
    initSender,
    handleIncomingFrame,
    handleAck,
    reset,
    bytesPerFrame,
  }
}

// ── Build ACK/NACK/INIT_ACK frame ────────────
function buildAckFrame(
  sessionId: string,
  frameId: number,
  flags: number
): PhotonFrame {
  const payload = new Uint8Array(0)
  return {
    frameId,
    totalFrames: 0,
    flags,
    sessionId,
    checksum: crc32(payload),
    payload,
  }
}
