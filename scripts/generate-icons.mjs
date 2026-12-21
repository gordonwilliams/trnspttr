// Generates the PWA icons (PNG) at build time so no binary files live in git.
// Draws a simple steam loco in a signal-yellow ring on navy, pixel by pixel.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const NAVY = [10, 31, 51];
const YELLOW = [255, 210, 63];
const RED = [229, 72, 77];
const TEAL = [20, 140, 120];
const GREEN = [47, 191, 113];
const GREY = [90, 105, 120];
const WHITE = [240, 245, 250];

function draw(size) {
  const px = new Uint8Array(size * size * 4);
  const set = (x, y, [r, g, b]) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
  };
  const u = (v) => Math.round(v * size); // unit (0..1) to pixels
  const rect = (x0, y0, x1, y1, c) => {
    for (let y = u(y0); y < u(y1); y++) for (let x = u(x0); x < u(x1); x++) set(x, y, c);
  };
  const circle = (cx, cy, r, c) => {
    for (let y = u(cy - r); y < u(cy + r); y++)
      for (let x = u(cx - r); x < u(cx + r); x++) {
        const dx = x / size - cx, dy = y / size - cy;
        if (dx * dx + dy * dy <= r * r) set(x, y, c);
      }
  };

  rect(0, 0, 1, 1, NAVY);
  // Yellow ring
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = x / size - 0.5, dy = y / size - 0.5;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 0.435 && d < 0.475) set(x, y, YELLOW);
    }
  // Smoke
  circle(0.40, 0.30, 0.055, WHITE);
  circle(0.47, 0.27, 0.065, WHITE);
  circle(0.55, 0.29, 0.05, WHITE);
  // Chimney + boiler
  rect(0.30, 0.34, 0.38, 0.52, GREY);
  rect(0.28, 0.32, 0.40, 0.37, GREY);
  rect(0.30, 0.50, 0.62, 0.68, GREEN);
  rect(0.30, 0.50, 0.36, 0.68, GREY);
  circle(0.33, 0.59, 0.028, YELLOW); // headlamp
  // Cab
  rect(0.62, 0.42, 0.82, 0.68, RED);
  rect(0.60, 0.39, 0.84, 0.43, TEAL);
  rect(0.68, 0.47, 0.77, 0.58, NAVY); // cab window
  rect(0.62, 0.64, 0.82, 0.68, YELLOW);
  // Running board + cowcatcher
  rect(0.26, 0.68, 0.84, 0.72, GREY);
  for (let y = u(0.72); y < u(0.84); y++)
    for (let x = u(0.20); x < u(0.30); x++)
      if (x / size - 0.20 < (y / size - 0.72) * 0.8) set(x, y, RED);
  // Wheels
  circle(0.38, 0.79, 0.045, RED);
  circle(0.50, 0.79, 0.045, RED);
  circle(0.66, 0.77, 0.065, RED);
  circle(0.79, 0.77, 0.065, RED);
  circle(0.66, 0.77, 0.025, YELLOW);
  circle(0.79, 0.77, 0.025, YELLOW);
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size) {
  const px = draw(size);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public', { recursive: true });
writeFileSync('public/icon-192.png', png(192));
writeFileSync('public/icon-512.png', png(512));
writeFileSync('public/apple-touch-icon.png', png(180));
console.log('PWA icons generated');
