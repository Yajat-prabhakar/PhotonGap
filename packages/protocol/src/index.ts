// ─────────────────────────────────────────────
//  PhotonGap Protocol v1
//  Single source of truth — imported by both
//  sender and receiver sides of the session.
// ─────────────────────────────────────────────

// ── Frame dimensions ──────────────────────────
export const BLOCK_SIZE = 10          // px per block (square)
export const SYNC_STRIPE_HEIGHT = 16  // px — top sync header stripe
export const FOOTER_STRIPE_HEIGHT = 16 // px — bottom checksum stripe

// ── Encoding ──────────────────────────────────
export const BITS_PER_BLOCK = 3       // 1 bit each: R, G, B channel
export const COLOR_HIGH = 255         // bit = 1
export const COLOR_LOW = 0            // bit = 0
export const COLOR_THRESHOLD = 128    // decode threshold

// ── Session / frame ───────────────────────────
export const FRAME_RATE_TARGET = 30   // fps target for sender display
export const SLIDING_WINDOW_SIZE = 4  // frames sender buffers ahead of ACK
export const MAX_RETRIES = 5          // per frame before giving up
export const ACK_TIMEOUT_MS = 500     // ms before sender assumes missed ACK

// ── Frame flags (1 byte) ──────────────────────
export const FLAG_DATA     = 0x01
export const FLAG_ACK      = 0x02
export const FLAG_NACK     = 0x04
export const FLAG_INIT     = 0x08
export const FLAG_INIT_ACK = 0x10
export const FLAG_EOF      = 0x20

// ── Sync header pattern ───────────────────────
// Top stripe alternates black/white blocks so receiver
// can lock frame boundaries and detect orientation.
export const SYNC_PATTERN = [1, 0, 1, 0, 1, 0, 1, 0]

// ── Frame type ────────────────────────────────
export interface PhotonFrame {
  frameId: number        // sequential frame index
  totalFrames: number    // total frames in transfer (0 if unknown)
  flags: number          // FLAG_* bitmask
  sessionId: string      // 8-char hex — ties ACKs to the right session
  checksum: number       // CRC32 of payload
  payload: Uint8Array    // raw data bytes for this frame
}

// ── Session state ─────────────────────────────
export type SessionRole = 'idle' | 'sender' | 'receiver'

export interface SessionState {
  role: SessionRole
  sessionId: string
  totalFrames: number
  receivedFrames: Set<number>
  missingFrames: Set<number>
  assembledChunks: Map<number, Uint8Array>
  fileName: string
  fileType: string
  fileSizeBytes: number
  startTime: number
  bytesTransferred: number
}

// ── CRC32 ─────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c
  }
  return table
})()

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

// ── Frame serialisation ───────────────────────
// Header layout (fixed 20 bytes):
// [0-3]   frameId       uint32
// [4-7]   totalFrames   uint32
// [8]     flags         uint8
// [9-16]  sessionId     8 ascii chars
// [17-20] checksum      uint32
// [21+]   payload
export function encodeFrame(frame: PhotonFrame): Uint8Array {
  const header = new Uint8Array(21)
  const view = new DataView(header.buffer)
  view.setUint32(0, frame.frameId, false)
  view.setUint32(4, frame.totalFrames, false)
  view.setUint8(8, frame.flags)
  for (let i = 0; i < 8; i++) {
    header[9 + i] = frame.sessionId.charCodeAt(i)
  }
  view.setUint32(17, frame.checksum, false)
  const out = new Uint8Array(21 + frame.payload.length)
  out.set(header, 0)
  out.set(frame.payload, 21)
  return out
}

export function decodeFrame(raw: Uint8Array): PhotonFrame | null {
  if (raw.length < 21) return null
  const view = new DataView(raw.buffer, raw.byteOffset)
  const frameId = view.getUint32(0, false)
  const totalFrames = view.getUint32(4, false)
  const flags = view.getUint8(8)
  let sessionId = ''
  for (let i = 0; i < 8; i++) sessionId += String.fromCharCode(raw[9 + i])
  const checksum = view.getUint32(17, false)
  const payload = raw.slice(21)
  const computed = crc32(payload)
  if (computed !== checksum) return null  // corrupt frame
  return { frameId, totalFrames, flags, sessionId, checksum, payload }
}

// ── Payload → frames chunker ──────────────────
export function chunkFile(
  data: Uint8Array,
  bytesPerFrame: number
): Uint8Array[] {
  const chunks: Uint8Array[] = []
  for (let i = 0; i < data.length; i += bytesPerFrame) {
    chunks.push(data.slice(i, i + bytesPerFrame))
  }
  return chunks
}

// ── File reassembly ───────────────────────────
export function assembleFile(
  chunks: Map<number, Uint8Array>,
  totalFrames: number
): Uint8Array | null {
  const parts: Uint8Array[] = []
  for (let i = 0; i < totalFrames; i++) {
    const chunk = chunks.get(i)
    if (!chunk) return null   // still missing frames
    parts.push(chunk)
  }
  const total = parts.reduce((s, p) => s + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

// ── Session ID generator ──────────────────────
export function generateSessionId(): string {
  return Math.random().toString(16).slice(2, 10).padEnd(8, '0')
}

// ── Throughput calculator ─────────────────────
export function calcThroughput(
  bytesTransferred: number,
  startTime: number
): number {
  const elapsed = (Date.now() - startTime) / 1000
  return elapsed > 0 ? bytesTransferred / elapsed : 0
}
