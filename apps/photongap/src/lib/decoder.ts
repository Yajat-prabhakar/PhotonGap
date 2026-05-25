// ─────────────────────────────────────────────
//  PhotonGap Spatial Decoder
//  Reads a camera frame (ImageData) and extracts
//  the encoded PhotonFrame from the block grid.
// ─────────────────────────────────────────────

import {
  BLOCK_SIZE,
  SYNC_STRIPE_HEIGHT,
  FOOTER_STRIPE_HEIGHT,
  COLOR_THRESHOLD,
  SYNC_PATTERN,
  PhotonFrame,
  decodeFrame,
} from '@photongap/protocol'

export interface DecodeResult {
  frame: PhotonFrame | null
  syncDetected: boolean
  signalStrength: number   // 0–1, for UI display
}

// ── Sample center of a block ──────────────────
function sampleBlock(
  data: Uint8ClampedArray,
  width: number,
  blockX: number,
  blockY: number
): [number, number, number] {
  // Sample 3×3 center of each block and average to reduce noise
  let r = 0, g = 0, b = 0, count = 0
  const cx = blockX * BLOCK_SIZE + Math.floor(BLOCK_SIZE / 2)
  const cy = blockY * BLOCK_SIZE + Math.floor(BLOCK_SIZE / 2)

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = (cy + dy) * width + (cx + dx)
      const i = px * 4
      r += data[i]
      g += data[i + 1]
      b += data[i + 2]
      count++
    }
  }

  return [r / count, g / count, b / count]
}

// ── Detect sync stripe ────────────────────────
function detectSync(
  data: Uint8ClampedArray,
  width: number,
  cols: number
): { detected: boolean; confidence: number } {
  let matches = 0
  const mid = Math.floor(SYNC_STRIPE_HEIGHT / 2)

  for (let c = 0; c < Math.min(cols, SYNC_PATTERN.length * 2); c++) {
    const expected = SYNC_PATTERN[c % SYNC_PATTERN.length]
    const px = mid * width + c * BLOCK_SIZE + Math.floor(BLOCK_SIZE / 2)
    const i = px * 4
    const brightness = (data[i] + data[i + 1] + data[i + 2]) / 3
    const got = brightness > COLOR_THRESHOLD ? 1 : 0
    if (got === expected) matches++
  }

  const confidence = matches / Math.min(cols, SYNC_PATTERN.length * 2)
  return { detected: confidence > 0.7, confidence }
}

// ── Main decode function ──────────────────────
export function decodeCanvasFrame(
  imageData: ImageData
): DecodeResult {
  const { data, width, height } = imageData
  const dataHeight = height - SYNC_STRIPE_HEIGHT - FOOTER_STRIPE_HEIGHT
  const cols = Math.floor(width / BLOCK_SIZE)
  const rows = Math.floor(dataHeight / BLOCK_SIZE)

  // Check sync stripe first
  const sync = detectSync(data, width, cols)
  if (!sync.detected) {
    return { frame: null, syncDetected: false, signalStrength: sync.confidence }
  }

  // Extract bits from data blocks
  const bits: number[] = []
  const dataY = SYNC_STRIPE_HEIGHT

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const blockY = Math.floor(dataY / BLOCK_SIZE) + row
      const [r, g, b] = sampleBlock(data, width, col, blockY)
      bits.push(r > COLOR_THRESHOLD ? 1 : 0)
      bits.push(g > COLOR_THRESHOLD ? 1 : 0)
      bits.push(b > COLOR_THRESHOLD ? 1 : 0)
    }
  }

  // Pack bits into bytes
  const byteCount = Math.floor(bits.length / 8)
  const bytes = new Uint8Array(byteCount)
  for (let i = 0; i < byteCount; i++) {
    let byte = 0
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | (bits[i * 8 + b] ?? 0)
    }
    bytes[i] = byte
  }

  const frame = decodeFrame(bytes)

  return {
    frame,
    syncDetected: true,
    signalStrength: sync.confidence,
  }
}
