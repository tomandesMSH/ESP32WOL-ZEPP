// Generates assets/common.{r,s}/icon.png: a green power symbol on a dark circle.
// No dependencies; run with `npm run icon`.
import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const SIZE = 248
const BG = [0x16, 0x1b, 0x22]
const FG = [0x3f, 0xb9, 0x50]

const px = Buffer.alloc(SIZE * SIZE * 4)
const c = SIZE / 2
const r = SIZE / 2 - 1
const ringR = 62 // power symbol ring radius
const stroke = 11 // half stroke width
const gapAngle = Math.PI / 4.2 // half-angle of the gap at the top
const barTop = c - 82
const barBottom = c - 6

const clamp = (v) => Math.max(0, Math.min(1, v))

for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const i = (y * SIZE + x) * 4
    const dx = x + 0.5 - c
    const dy = y + 0.5 - c
    const d = Math.hypot(dx, dy)
    const alpha = clamp(r - d + 0.5) // anti-aliased edge

    // Distance to the ring (open at the top), then to the vertical bar; round caps on both.
    let dist = Infinity
    const ang = Math.atan2(dx, -dy) // 0 = straight up
    if (Math.abs(ang) > gapAngle) dist = Math.abs(d - ringR)
    else {
      for (const s of [-1, 1]) {
        const ex = Math.sin(s * gapAngle) * ringR
        const ey = -Math.cos(s * gapAngle) * ringR
        dist = Math.min(dist, Math.hypot(dx - ex, dy - ey))
      }
    }
    const by = Math.max(barTop, Math.min(barBottom, y + 0.5))
    dist = Math.min(dist, Math.hypot(x + 0.5 - c, y + 0.5 - by))
    const t = clamp(stroke - dist + 0.5)

    for (let k = 0; k < 3; k++) px[i + k] = Math.round(BG[k] + (FG[k] - BG[k]) * t)
    px[i + 3] = Math.round(alpha * 255)
  }
}

const crcTable = Array.from({ length: 256 }, (_, k) => {
  let v = k
  for (let j = 0; j < 8; j++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1
  return v >>> 0
})
const crc32 = (buf) => {
  let v = 0xffffffff
  for (const b of buf) v = crcTable[(v ^ b) & 0xff] ^ (v >>> 8)
  return (v ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE)
for (let y = 0; y < SIZE; y++) px.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4)
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(SIZE, 0)
ihdr.writeUInt32BE(SIZE, 4)
ihdr[8] = 8 // bit depth
ihdr[9] = 6 // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])

for (const dir of ['assets/common.r', 'assets/common.s']) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(dir + '/icon.png', png)
}
console.log('wrote icon.png (' + png.length + ' bytes)')
