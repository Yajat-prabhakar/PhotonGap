# PhotonGap

> Optical air-gap data transfer via screen-to-camera spatial block encoding.  
> No WiFi. No Bluetooth. No RF. Pure light.

## Research Paper
**"PhotonGap: Characterizing Screen-to-Camera Optical Data Exfiltration as an Air-Gap Attack Vector"**  
Covers: spatial encoding throughput (Gap 1), ambient light robustness (Gap 2), full-duplex optical ACK (Gap 3), covert browser-based exfiltration (Gap 4).

---

## Project Structure

```
photongap/
├── packages/
│   └── protocol/          # Shared protocol — CRC32, frame encode/decode, chunking
├── apps/
│   └── photongap/         # Single Next.js app, symmetric sender/receiver roles
├── attack/                # Covert JS payload (Gap 4) — coming soon
├── benchmarks/            # Data collection scripts for paper
└── paper/                 # LaTeX source
```

---

## Setup

### Prerequisites
- Node.js 18+
- pnpm (`npm install -g pnpm`)

### Install & Run

```bash
git clone https://github.com/Yajat-prabhakar/photongap
cd photongap
pnpm install
pnpm dev
```

App runs at `http://localhost:3000`

### Running on Phone (HTTPS required for camera)

```bash
# Install cloudflared
# Then:
cloudflared tunnel --url http://localhost:3000
# Opens a public HTTPS URL — open on phone, camera works
```

---

## Protocol

```
FRAME LAYOUT
┌──────────────────────────────────┐
│  SYNC STRIPE (16px)              │  alternating black/white blocks
├──────────────────────────────────┤
│  DATA BLOCKS (RGB encoded)       │  10×10px blocks, 3 bits each
│  frame header embedded in data   │  frameId, totalFrames, flags, CRC32
├──────────────────────────────────┤
│  CHECKSUM FOOTER (16px)          │  CRC32 of frame encoded in cyan blocks
└──────────────────────────────────┘
```

**Throughput estimate:**  
640×480 canvas, 10×10 blocks, 3 bits/block, 30fps:  
`(60 cols × 44 rows × 3 bits) / 8 × 30fps ≈ 29.7 KB/s theoretical`

**Real-world (accounting for decode overhead):** 5–15 KB/s  
**Target for paper:** characterize actual vs theoretical across variables.

---

## Benchmark Variables (for paper)

| Variable | Values |
|---|---|
| Block size | 5×5, 10×10, 20×20, 40×40 px |
| Ambient light | Dark / Indoor / Sunlight |
| Distance | 10cm / 30cm / 60cm / 100cm |
| Angle | 0° / 15° / 30° / 45° |

---

## Roadmap

- [x] Core spatial encoder (RGB block grid)
- [x] Sync stripe + CRC32 footer
- [x] Frame serialisation / deserialisation
- [x] Camera decoder (getUserMedia + canvas sampling)
- [x] Session manager (sender + receiver state machines)
- [x] Sliding window ACK protocol
- [ ] Full-duplex mode (both devices tx + rx simultaneously)
- [ ] Covert mode (invisible encoding — Gap 4)
- [ ] Benchmark harness
- [ ] LaTeX paper

---

## Tech Stack
- Next.js 14 / TypeScript / Tailwind / Framer Motion
- pnpm workspaces monorepo
- `@photongap/protocol` — shared package (CRC32, encode, decode, chunking)
