'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useSession } from '../hooks/useSession'
import { renderFrameToCanvas } from '../lib/encoder'
import { decodeCanvasFrame } from '../lib/decoder'
import { FLAG_DATA, FLAG_EOF, FLAG_INIT, PhotonFrame, FRAME_RATE_TARGET } from '@photongap/protocol'

const CANVAS_W = 640
const CANVAS_H = 480

// ── Format helpers ────────────────────────────
const fmtBytes = (b: number) =>
  b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`

const fmtBps = (b: number) =>
  b < 1024 ? `${b.toFixed(0)} B/s` : `${(b / 1024).toFixed(1)} KB/s`

export default function PhotonGapApp() {
  const [mode, setMode] = useState<'home' | 'sender' | 'receiver'>('home')

  return (
    <main className="min-h-screen bg-bg flex flex-col">
      {/* Header */}
      <header className="border-b border-border px-6 py-4 flex items-center justify-between">
        <button onClick={() => setMode('home')} className="flex items-center gap-3 group">
          <div className="w-8 h-8 rounded border border-accent/50 flex items-center justify-center glow-accent">
            <span className="text-accent text-xs font-display font-bold">PG</span>
          </div>
          <span className="font-display font-bold text-lg tracking-tight text-white">
            PhotonGap
          </span>
        </button>
        <span className="text-muted text-xs font-mono">v1.0 · optical air-gap transfer</span>
      </header>

      <AnimatePresence mode="wait">
        {mode === 'home' && <HomeScreen key="home" onSelect={setMode} />}
        {mode === 'sender' && <SenderScreen key="sender" onBack={() => setMode('home')} />}
        {mode === 'receiver' && <ReceiverScreen key="receiver" onBack={() => setMode('home')} />}
      </AnimatePresence>
    </main>
  )
}

// ── Home ──────────────────────────────────────
function HomeScreen({ onSelect }: { onSelect: (m: 'sender' | 'receiver') => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="flex-1 flex flex-col items-center justify-center gap-12 px-6"
    >
      {/* Hero */}
      <div className="text-center space-y-4 max-w-xl">
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ delay: 0.1 }}
          className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-accent/30 text-accent text-xs mb-2"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse-slow" />
          No WiFi · No Bluetooth · No RF · Pure optical
        </motion.div>

        <h1 className="font-display font-bold text-4xl md:text-5xl text-white leading-tight">
          Transfer data with<br />
          <span className="text-accent">light alone.</span>
        </h1>
        <p className="text-muted text-sm leading-relaxed">
          PhotonGap encodes your file into a spatial block matrix displayed on screen.
          The receiving device decodes it frame-by-frame via camera. No network required.
        </p>
      </div>

      {/* Role cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full max-w-2xl">
        <RoleCard
          title="Send"
          description="Display encoded frames on this screen"
          icon="⟶"
          color="accent"
          onClick={() => onSelect('sender')}
        />
        <RoleCard
          title="Receive"
          description="Use this camera to decode incoming frames"
          icon="⟵"
          color="success"
          onClick={() => onSelect('receiver')}
        />
      </div>

      {/* Stats row */}
      <div className="flex gap-8 text-center">
        {[
          ['Protocol', 'Spatial RGB'],
          ['Error correction', 'CRC32 + retransmit'],
          ['ACK', 'Optical bidirectional'],
        ].map(([label, value]) => (
          <div key={label} className="space-y-1">
            <div className="text-muted text-xs">{label}</div>
            <div className="text-white text-xs font-mono">{value}</div>
          </div>
        ))}
      </div>
    </motion.div>
  )
}

function RoleCard({
  title, description, icon, color, onClick
}: {
  title: string; description: string; icon: string
  color: 'accent' | 'success'; onClick: () => void
}) {
  const c = color === 'accent' ? 'border-accent/30 hover:border-accent text-accent' : 'border-success/30 hover:border-success text-success'
  return (
    <motion.button
      whileHover={{ scale: 1.02, y: -2 }}
      whileTap={{ scale: 0.98 }}
      onClick={onClick}
      className={`p-6 rounded-xl border ${c} bg-surface text-left transition-all duration-200 group`}
    >
      <div className="text-3xl mb-3">{icon}</div>
      <div className="font-display font-bold text-xl text-white mb-1">{title}</div>
      <div className="text-muted text-sm">{description}</div>
    </motion.button>
  )
}

// ── Sender ────────────────────────────────────
function SenderScreen({ onBack }: { onBack: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { stats, initSender, handleAck, reset } = useSession(CANVAS_W, CANVAS_H)
  const [file, setFile] = useState<File | null>(null)
  const framesRef = useRef<PhotonFrame[]>([])
  const currentFrameRef = useRef(0)
  const rafRef = useRef<number>(0)
  const lastFrameTime = useRef(0)
  const frameInterval = 1000 / FRAME_RATE_TARGET

  const startTransfer = useCallback(async () => {
    if (!file || !canvasRef.current) return
    const frames = await initSender(file)
    framesRef.current = frames
    currentFrameRef.current = 0
    lastFrameTime.current = 0

    const loop = (now: number) => {
      if (now - lastFrameTime.current >= frameInterval) {
        const idx = currentFrameRef.current
        if (idx < frames.length) {
          renderFrameToCanvas(frames[idx], canvasRef.current!)
          currentFrameRef.current = idx + 1
          lastFrameTime.current = now
        }
      }
      if (currentFrameRef.current < frames.length) {
        rafRef.current = requestAnimationFrame(loop)
      }
    }
    rafRef.current = requestAnimationFrame(loop)
  }, [file, initSender, frameInterval])

  useEffect(() => () => cancelAnimationFrame(rafRef.current), [])

  const handleReset = () => {
    cancelAnimationFrame(rafRef.current)
    setFile(null)
    framesRef.current = []
    reset()
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d')
      ctx?.clearRect(0, 0, CANVAS_W, CANVAS_H)
    }
  }

  const pct = stats.totalFrames > 0
    ? Math.round((stats.framesReceived / stats.totalFrames) * 100)
    : 0

  return (
    <motion.div
      initial={{ opacity: 0, x: 40 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 40 }}
      className="flex-1 flex flex-col lg:flex-row gap-6 p-6"
    >
      {/* Canvas */}
      <div className="flex-1 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <button onClick={onBack} className="text-muted text-xs hover:text-white transition-colors">
            ← back
          </button>
          <span className="text-accent text-xs font-mono">SENDER</span>
        </div>

        <div className="relative rounded-xl overflow-hidden border border-border bg-black">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="w-full"
          />
          {stats.status === 'idle' && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-muted text-sm">Canvas ready — select a file to begin</span>
            </div>
          )}
          {stats.status === 'transferring' && (
            <div className="absolute top-2 right-2 flex items-center gap-1.5 bg-black/70 px-2 py-1 rounded text-xs">
              <span className="w-1.5 h-1.5 bg-accent rounded-full animate-pulse" />
              <span className="text-accent font-mono">TRANSMITTING</span>
            </div>
          )}
        </div>

        <p className="text-muted text-xs text-center">
          Point the receiving device's camera at this screen
        </p>
      </div>

      {/* Controls */}
      <div className="w-full lg:w-72 flex flex-col gap-4">
        <div className="bg-surface rounded-xl border border-border p-4 space-y-4">
          <div className="text-xs text-muted uppercase tracking-widest">File</div>

          {!file ? (
            <label className="flex flex-col items-center gap-2 border border-dashed border-border rounded-lg p-6 cursor-pointer hover:border-accent/50 transition-colors">
              <span className="text-2xl">📄</span>
              <span className="text-white text-sm">Select file</span>
              <span className="text-muted text-xs">Any file type</span>
              <input
                type="file"
                className="hidden"
                onChange={e => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          ) : (
            <div className="space-y-2">
              <div className="bg-bg rounded-lg p-3 border border-border">
                <div className="text-white text-sm truncate">{file.name}</div>
                <div className="text-muted text-xs mt-1">{fmtBytes(file.size)}</div>
              </div>
              <button
                onClick={() => setFile(null)}
                className="text-muted text-xs hover:text-danger transition-colors"
              >
                remove
              </button>
            </div>
          )}
        </div>

        {/* Stats */}
        <div className="bg-surface rounded-xl border border-border p-4 space-y-3">
          <div className="text-xs text-muted uppercase tracking-widest">Transfer</div>

          <StatRow label="Status" value={stats.status} highlight={stats.status === 'transferring'} />
          <StatRow label="Frames" value={`${stats.framesReceived} / ${stats.totalFrames}`} />
          <StatRow label="Throughput" value={fmtBps(stats.throughputBps)} />
          <StatRow label="Transferred" value={fmtBytes(stats.bytesTransferred)} />
          <StatRow label="Session" value={stats.sessionId || '—'} />

          {stats.totalFrames > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-muted">Progress</span>
                <span className="text-white">{pct}%</span>
              </div>
              <div className="h-1.5 bg-bg rounded-full overflow-hidden">
                <motion.div
                  className="h-full bg-accent rounded-full"
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-col gap-2">
          <button
            onClick={startTransfer}
            disabled={!file || stats.status === 'transferring'}
            className="w-full py-3 rounded-lg bg-accent text-bg font-display font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed hover:bg-accent/90 transition-colors glow-accent"
          >
            {stats.status === 'transferring' ? 'Transmitting...' : 'Start Transfer'}
          </button>
          <button
            onClick={handleReset}
            className="w-full py-2 rounded-lg border border-border text-muted text-sm hover:text-white hover:border-white/30 transition-colors"
          >
            Reset
          </button>
        </div>
      </div>
    </motion.div>
  )
}

// ── Receiver ──────────────────────────────────
function ReceiverScreen({ onBack }: { onBack: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const ackCanvasRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number>(0)
  const { stats, handleIncomingFrame, reset } = useSession(CANVAS_W, CANVAS_H)
  const [camActive, setCamActive] = useState(false)
  const [camError, setCamError] = useState<string | null>(null)
  const lastFrameIdRef = useRef(-1)

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: CANVAS_W, height: CANVAS_H, facingMode: 'environment' }
      })
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
        setCamActive(true)
      }
    } catch (e) {
      setCamError('Camera access denied. Please allow camera permissions.')
    }
  }, [])

  useEffect(() => {
    if (!camActive) return
    const canvas = canvasRef.current
    const video = videoRef.current
    if (!canvas || !video) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const tick = () => {
      ctx.drawImage(video, 0, 0, CANVAS_W, CANVAS_H)
      const imageData = ctx.getImageData(0, 0, CANVAS_W, CANVAS_H)
      const result = decodeCanvasFrame(imageData)

      if (result.frame && result.frame.frameId !== lastFrameIdRef.current) {
        lastFrameIdRef.current = result.frame.frameId
        handleIncomingFrame(result.frame, result.signalStrength)
      }

      rafRef.current = requestAnimationFrame(tick)
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [camActive, handleIncomingFrame])

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current)
    const stream = videoRef.current?.srcObject as MediaStream
    stream?.getTracks().forEach(t => t.stop())
    setCamActive(false)
    reset()
  }, [reset])

  const downloadFile = () => {
    const f = stats.completedFile
    if (!f) return
    const blob = new Blob([f.data], { type: f.type || 'application/octet-stream' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = f.name
    a.click()
    URL.revokeObjectURL(url)
  }

  const pct = stats.totalFrames > 0
    ? Math.round((stats.framesReceived / stats.totalFrames) * 100)
    : 0

  return (
    <motion.div
      initial={{ opacity: 0, x: -40 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -40 }}
      className="flex-1 flex flex-col lg:flex-row gap-6 p-6"
    >
      {/* Camera feed */}
      <div className="flex-1 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <button onClick={onBack} className="text-muted text-xs hover:text-white transition-colors">
            ← back
          </button>
          <span className="text-success text-xs font-mono">RECEIVER</span>
        </div>

        <div className="relative rounded-xl overflow-hidden border border-border bg-black">
          <video ref={videoRef} className="hidden" playsInline muted />
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="w-full"
          />

          {/* Signal strength overlay */}
          {camActive && (
            <div className="absolute top-2 left-2 flex items-center gap-2 bg-black/70 px-2 py-1 rounded">
              <span className="text-xs text-muted">Signal</span>
              <div className="flex gap-0.5">
                {[0.25, 0.5, 0.75, 1.0].map(t => (
                  <div
                    key={t}
                    className={`w-1 rounded-sm transition-colors ${stats.signalStrength >= t ? 'bg-success' : 'bg-border'}`}
                    style={{ height: `${t * 12 + 4}px` }}
                  />
                ))}
              </div>
            </div>
          )}

          {stats.status === 'complete' && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60">
              <div className="text-center space-y-2">
                <div className="text-4xl">✓</div>
                <div className="text-success font-display font-bold">Transfer Complete</div>
              </div>
            </div>
          )}

          {!camActive && !camError && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-muted text-sm">Camera not active</span>
            </div>
          )}

          {camError && (
            <div className="absolute inset-0 flex items-center justify-center px-6">
              <span className="text-danger text-sm text-center">{camError}</span>
            </div>
          )}
        </div>

        <p className="text-muted text-xs text-center">
          Point this camera at the sender's screen
        </p>
      </div>

      {/* Stats + controls */}
      <div className="w-full lg:w-72 flex flex-col gap-4">
        <div className="bg-surface rounded-xl border border-border p-4 space-y-3">
          <div className="text-xs text-muted uppercase tracking-widest">Reception</div>
          <StatRow label="Status" value={stats.status} highlight={stats.status === 'transferring'} />
          <StatRow label="Frames" value={`${stats.framesReceived} / ${stats.totalFrames || '?'}`} />
          <StatRow label="Throughput" value={fmtBps(stats.throughputBps)} />
          <StatRow label="Received" value={fmtBytes(stats.bytesTransferred)} />
          <StatRow label="Session" value={stats.sessionId || '—'} />

          {stats.totalFrames > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-muted">Progress</span>
                <span className="text-white">{pct}%</span>
              </div>
              <div className="h-1.5 bg-bg rounded-full overflow-hidden">
                <motion.div
                  className="h-full bg-success rounded-full"
                  animate={{ width: `${pct}%` }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          {!camActive ? (
            <button
              onClick={startCamera}
              className="w-full py-3 rounded-lg bg-success text-bg font-display font-bold text-sm hover:bg-success/90 transition-colors glow-success"
            >
              Start Camera
            </button>
          ) : (
            <button
              onClick={stopCamera}
              className="w-full py-3 rounded-lg border border-danger/50 text-danger text-sm hover:bg-danger/10 transition-colors"
            >
              Stop Camera
            </button>
          )}

          {stats.completedFile && (
            <button
              onClick={downloadFile}
              className="w-full py-3 rounded-lg bg-accent text-bg font-display font-bold text-sm hover:bg-accent/90 transition-colors glow-accent"
            >
              Download {stats.completedFile.name}
            </button>
          )}
        </div>
      </div>
    </motion.div>
  )
}

// ── Stat row ──────────────────────────────────
function StatRow({ label, value, highlight }: {
  label: string; value: string; highlight?: boolean
}) {
  return (
    <div className="flex justify-between items-center">
      <span className="text-muted text-xs">{label}</span>
      <span className={`text-xs font-mono ${highlight ? 'text-accent' : 'text-white'}`}>
        {value}
      </span>
    </div>
  )
}
