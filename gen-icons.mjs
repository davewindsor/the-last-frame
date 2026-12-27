// Generates the PWA icons: baize-green rounded square, black 8-ball with a
// bitmap "8". Pure Node (zlib) — no image libraries needed.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 5x7 bitmap for the digit 8.
const EIGHT = [
  '01110',
  '10001',
  '10001',
  '01110',
  '10001',
  '10001',
  '01110',
];

function drawIcon(size) {
  const px = Buffer.alloc(size * size * 4);
  const cx = size / 2, cy = size / 2;
  const ballR = size * 0.335;
  const whiteR = size * 0.165;
  const whiteCy = cy - size * 0.055;
  const digitScale = size / 512 * 11;
  const digitW = 5 * digitScale, digitH = 7 * digitScale;
  const digitX = cx - digitW / 2, digitY = whiteCy - digitH / 2;
  const corner = size * 0.16;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // rounded-corner mask
      const qx = Math.max(Math.abs(x - cx) - (cx - corner), 0);
      const qy = Math.max(Math.abs(y - cy) - (cy - corner), 0);
      if (Math.hypot(qx, qy) > corner) { px[i + 3] = 0; continue; }
      // baize background with a soft radial light
      const dl = Math.hypot(x - cx, y - cy) / (size * 0.72);
      let r = 10 + 26 * Math.max(0, 1 - dl), g = 74 + 42 * Math.max(0, 1 - dl), b = 38 + 20 * Math.max(0, 1 - dl);
      const dBall = Math.hypot(x - cx, y - cy);
      if (dBall < ballR) {
        // black ball with a specular highlight
        const hl = Math.hypot(x - (cx - ballR * 0.38), y - (cy - ballR * 0.42));
        const spec = Math.max(0, 1 - hl / (ballR * 0.55));
        r = 18 + 120 * spec * spec; g = 19 + 118 * spec * spec; b = 22 + 115 * spec * spec;
        const dWhite = Math.hypot(x - cx, y - whiteCy);
        if (dWhite < whiteR) { r = 240; g = 238; b = 228; }
        // the 8
        const gx = Math.floor((x - digitX) / digitScale);
        const gy = Math.floor((y - digitY) / digitScale);
        if (gx >= 0 && gx < 5 && gy >= 0 && gy < 7 && EIGHT[gy][gx] === '1') {
          r = 22; g = 22; b = 25;
        }
      }
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
    }
  }
  return encodePNG(size, size, px);
}

mkdirSync(new URL('./icons/', import.meta.url), { recursive: true });
for (const size of [192, 512]) {
  const path = new URL(`./icons/icon-${size}.png`, import.meta.url);
  writeFileSync(path, drawIcon(size));
  console.log('wrote', path.pathname);
}
