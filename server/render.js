import { Buffer } from '../node/buffer.js';
/* Regione -> immagine vista dall'alto (512×512, un pixel per blocco) e quote. */
import zlib from '../node/zlib.js';
import { surface, NO_DATA, isWaterLike, entryProps } from './chunk.js';
import { colorFor } from './colors.js';

// ---- PNG (RGBA, 8 bit) ----
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function pngChunk(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}
export function encodePng(rgba, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 5 })), pngChunk('IEND', Buffer.alloc(0))]);
}

export function shrink(rgba, size, factor) {
  const n = size / factor;
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let r = 0, g = 0, b = 0, c = 0;
    for (let j = 0; j < factor; j++) for (let i = 0; i < factor; i++) {
      const o = ((y * factor + j) * size + x * factor + i) * 4;
      if (rgba[o + 3]) { r += rgba[o]; g += rgba[o + 1]; b += rgba[o + 2]; c++; }
    }
    if (!c) continue;
    const o = (y * n + x) * 4;
    out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c; out[o + 3] = 255;
  }
  return out;
}

/** assets: se presente, produce anche `real`, con i colori medi delle texture (serve al 3D). */
export function renderRegion(region, mode, assets) {
  const S = 512;
  const rgba = new Uint8Array(S * S * 4), real = assets && new Uint8Array(S * S * 4);
  const heights = new Int16Array(S * S).fill(NO_DATA);
  const depth = new Uint8Array(S * S);
  let errors = 0;
  for (let i = 0; i < 1024; i++) {
    if (!region.slots[i]) continue;
    const cx = i & 31, cz = i >> 5;
    let s;
    try { s = surface(region.chunk(cx, cz), { mode }); } catch { errors++; continue; }
    for (let c = 0; c < 256; c++) {
      if (s.top[c] === NO_DATA) continue;
      const p = (cz * 16 + (c >> 4)) * S + cx * 16 + (c & 15);
      heights[p] = s.top[c];
      const water = isWaterLike(s.block[c]);
      const col = colorFor(water ? 'minecraft:water' : s.block[c], s.biome[c]);
      if (water) depth[p] = Math.min(255, Math.max(1, s.top[c] - s.floor[c]));
      rgba[p * 4] = col[0]; rgba[p * 4 + 1] = col[1]; rgba[p * 4 + 2] = col[2]; rgba[p * 4 + 3] = 255;
      if (real) { const t = assets.average(water ? 'minecraft:water' : s.block[c], s.entry[c] ? entryProps(s.entry[c]) : {}, s.biome[c]); real[p * 4] = t[0]; real[p * 4 + 1] = t[1]; real[p * 4 + 2] = t[2]; real[p * 4 + 3] = 255; }
    }
  }
  // Ombreggiatura: pendenza verso nord-ovest; nell'acqua conta la profondità.
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const p = z * S + x;
    if (!rgba[p * 4 + 3]) continue;
    let k;
    if (depth[p]) k = 1.08 - Math.min(0.5, depth[p] * 0.022);
    else {
      const at = (q) => (heights[q] === NO_DATA ? heights[p] : heights[q]);
      const n = z ? heights[p] - at(p - S) : (at(p + S) - heights[p]);
      const w = x ? heights[p] - at(p - 1) : (at(p + 1) - heights[p]);
      k = 0.95 + Math.max(-0.28, Math.min(0.22, (n * 2 + w) * 0.05));
    }
    for (let c = 0; c < 3; c++) { rgba[p * 4 + c] = Math.min(255, rgba[p * 4 + c] * k); if (real) real[p * 4 + c] = Math.min(255, real[p * 4 + c] * k); }
  }
  return { rgba, real, heights, errors };
}
