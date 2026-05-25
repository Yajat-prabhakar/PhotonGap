// ─────────────────────────────────────────────
//  PhotonGap Spatial Encoder
//  Converts a PhotonFrame's raw bytes into a
//  canvas full of colored 10×10 blocks.
//
//  Layout:
//  ┌──────────────────────┐
//  │   SYNC STRIPE        │  16px — alternating black/white blocks
//  │   frame metadata     │  encoded in first data row
//  ├──────────────────────┤
//  │                      │
//  │   DATA BLOCKS        │  RGB, 3 bits per block
//  │                      │
//  ├──────────────────────┤
//  │   CHECKSUM FOOTER    │  16px — CRC32 encoded
//  └──────────────────────┘
// ─────────────────────────────────────────────

import {
  BLOCK_SIZE,
  SYNC_STRIPE_HEIGHT,
  FOOTER_STRIPE_HEIGHT,
  COLOR_HIGH,
  COLOR_LOW,
  SYNC_PATTERN,
  PhotonFrame,
  encodeFrame,
} from '@photongap/protocol'

export function renderFrameToCanvas(
  frame: PhotonFrame,
  canvas: HTMLCanvasElement
): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const W = canvas.width
  const H = canvas.height

  const dataHeight = H - SYNC_STRIPE_HEIGHT - FOOTER_STRIPE_HEIGHT
  const cols = Math.floor(W / BLOCK_SIZE)
  const rows = Math.floor(dataHeight / BLOCK_SIZE)
  const bitsPerFrame = cols * rows * 3  // 3 bits per block (RGB)
  const bytesPerFrame = Math.floor(bitsPerFrame / 8)

  // ── Clear ────────────────────────────────────
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)

  // ── Sync stripe (top) ─────────────────────────
  const syncCols = Math.floor(W / BLOCK_SIZE)
  for (let c = 0; c < syncCols; c++) {
    const bit = SYNC_PATTERN[c % SYNC_PATTERN.length]
    ctx.fillStyle = bit ? '#ffffff' : '#000000'
    ctx.fillRect(c * BLOCK_SIZE, 0, BLOCK_SIZE, SYNC_STRIPE_HEIGHT)
  }

  // ── Serialise the frame to bytes ─────────────
  const raw = encodeFrame(frame)

  // ── Convert bytes → bit array ─────────────────
  const bits: number[] = []
  for (let i = 0; i < raw.length; i++) {
    for (let b = 7; b >= 0; b--) {
      bits.push((raw[i] >> b) & 1)
    }
  }

  // ── Paint data blocks ─────────────────────────
  let bitIdx = 0
  const dataY = SYNC_STRIPE_HEIGHT

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const r = bits[bitIdx++] ?? 0
      const g = bits[bitIdx++] ?? 0
      const b = bits[bitIdx++] ?? 0

      const rv = r ? COLOR_HIGH : COLOR_LOW
      const gv = g ? COLOR_HIGH : COLOR_LOW
      const bv = b ? COLOR_HIGH : COLOR_LOW

      ctx.fillStyle = `rgb(${rv},${gv},${bv})`
      ctx.fillRect(
        col * BLOCK_SIZE,
        dataY + row * BLOCK_SIZE,
        BLOCK_SIZE,
        BLOCK_SIZE
      )
    }
  }

  // ── Checksum footer ───────────────────────────
  // Encode CRC32 as 32 alternating blocks for visual confirmation
  const crc = frame.checksum
  const footerY = H - FOOTER_STRIPE_HEIGHT
  for (let i = 0; i < 32 && i < syncCols; i++) {
    const bit = (crc >> (31 - i)) & 1
    ctx.fillStyle = bit ? '#00d9ff' : '#000000'
    ctx.fillRect(i * BLOCK_SIZE, footerY, BLOCK_SIZE, FOOTER_STRIPE_HEIGHT)
  }
}

// ── Calculate bytes per frame for a given canvas size ──
export function calcBytesPerFrame(canvasW: number, canvasH: number): number {
  const dataHeight = canvasH - SYNC_STRIPE_HEIGHT - FOOTER_STRIPE_HEIGHT
  const cols = Math.floor(canvasW / BLOCK_SIZE)
  const rows = Math.floor(dataHeight / BLOCK_SIZE)
  return Math.floor((cols * rows * 3) / 8)
}
