// 產生暫代用 PWA 圖示（正式圖示由美術交付後取代）。只用 Node 內建模組。
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex('#7FA88B'); // 鼠尾草綠
const COIN = hex('#F2C46D');
const RING = hex('#C98A3A');
const ROOF = hex('#F7F1E8');

function draw(size, { maskable }) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = size / 2;
  const scale = maskable ? 0.62 : 0.8; // maskable 內容縮在安全區內
  const radiusCorner = maskable ? 0 : size * 0.22;
  const coinR = size * 0.3 * scale;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let px = [0, 0, 0, 0];
      // 圓角方形背景
      const dx = Math.max(Math.abs(x + 0.5 - c) - (c - radiusCorner), 0);
      const dy = Math.max(Math.abs(y + 0.5 - c) - (c - radiusCorner), 0);
      if (radiusCorner === 0 || dx * dx + dy * dy <= radiusCorner * radiusCorner) px = [...BG, 255];
      // 屋頂三角形
      const roofTop = c - size * 0.34 * scale;
      const roofBase = c - size * 0.08 * scale;
      const half = ((y - roofTop) / (roofBase - roofTop)) * size * 0.36 * scale;
      if (y >= roofTop && y <= roofBase && Math.abs(x + 0.5 - c) <= half) px = [...ROOF, 255];
      // 硬幣
      const cy = c + size * 0.12 * scale;
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - cy);
      if (d <= coinR) px = [...RING, 255];
      if (d <= coinR * 0.8) px = [...COIN, 255];
      if (Math.abs(x + 0.5 - c) <= coinR * 0.09 && Math.abs(y + 0.5 - cy) <= coinR * 0.45) px = [...RING, 255];
      raw.set(px, y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const files = {
  'pwa-192.png': draw(192, { maskable: false }),
  'pwa-512.png': draw(512, { maskable: false }),
  'pwa-maskable-512.png': draw(512, { maskable: true }),
  'apple-touch-icon.png': draw(180, { maskable: true }),
};
for (const [name, buf] of Object.entries(files)) writeFileSync(join(outDir, name), buf);
console.log('icons written to', outDir);
