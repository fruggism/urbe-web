import { Buffer } from '../node/buffer.js';
/* Regione -> immagine vista dall'alto (512×512, un pixel per blocco) e quote. */
import zlib from '../node/zlib.js';
import { quickChunk, surfaceOf, NO_DATA, isWaterLike, entryProps } from './chunk.js';
import { inflateSlot } from './region.js';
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
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 2 })), pngChunk('IEND', Buffer.alloc(0))]);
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

const S = 512;

/** Il disegno di una regione, un chunk alla volta: add(posizione 0-1023, NBT decompresso), poi finish(). */
class Sheet {
  /** assets: se presente, produce anche `real`, con i colori medi delle texture (serve al 3D). */
  constructor(mode, assets) {
    this.mode = mode; this.assets = assets; this.errors = 0;
    this.rgba = new Uint8Array(S * S * 4); this.real = assets && new Uint8Array(S * S * 4);
    this.heights = new Int16Array(S * S).fill(NO_DATA); this.depth = new Uint8Array(S * S);
  }
  add(i, raw) {
    let s; try { s = surfaceOf(quickChunk(raw()).sections || [], { mode: this.mode }); } catch { this.errors++; return; }
    const { rgba, real, heights, depth, assets } = this, known = new Map(); // un colore per stato di blocco e bioma, non per colonna
    for (let c = 0; c < 256; c++) {
      const y = s.top[c]; if (y === NO_DATA) continue;
      const p = ((i >> 5) * 16 + (c >> 4)) * S + (i & 31) * 16 + (c & 15), e = s.entry[c], b = s.biome[c];
      let by = known.get(e); if (!by) known.set(e, by = new Map());
      let k = by.get(b);
      if (!k) {
        const water = isWaterLike(s.block[c]), name = water ? 'minecraft:water' : s.block[c];
        by.set(b, k = { water, col: colorFor(name, b), t: real && assets.average(name, e ? entryProps(e) : {}, b) });
      }
      heights[p] = y; if (k.water) depth[p] = Math.min(255, Math.max(1, y - s.floor[c]));
      const o = p * 4, { col, t } = k;
      rgba[o] = col[0]; rgba[o + 1] = col[1]; rgba[o + 2] = col[2]; rgba[o + 3] = 255;
      if (real) { real[o] = t[0]; real[o + 1] = t[1]; real[o + 2] = t[2]; real[o + 3] = 255; }
    }
  }
  finish() {
    const { rgba, real, heights, depth, errors } = this;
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
}

export function renderRegion(region, mode, assets) {
  const sheet = new Sheet(mode, assets);
  for (let i = 0; i < 1024; i++) if (region.slots[i]) sheet.add(i, () => region.rawChunk(i & 31, i >> 5));
  return sheet.finish();
}
/** Come renderRegion, con la decompressione nativa del browser (che è solo asincrona). */
export async function renderRegionAsync(region, mode, assets) {
  const sheet = new Sheet(mode, assets), todo = []; for (let i = 0; i < 1024; i++) if (region.slots[i]) todo.push(i);
  for (let n = 0; n < todo.length; n += 16) {
    const part = todo.slice(n, n + 16), raw = await Promise.allSettled(part.map((i) => inflateSlot(region.slots[i])));
    part.forEach((i, k) => sheet.add(i, () => { if (raw[k].reason) throw raw[k].reason; return raw[k].value; }));
  }
  return sheet.finish();
}

/**
 * Anteprima 32×32 (un pixel per chunk) da un assaggio di sampleRegion: il contorno è esatto, i
 * colori sono quelli dei pochi chunk letti. Serve a mostrare subito tutto il mondo.
 */
export async function previewRegion({ present, picks }, mode, step) {
  const col = new Map(), out = new Uint8Array(32 * 32 * 4), raw = await Promise.allSettled(picks.map((p) => inflateSlot(p.slot)));
  picks.forEach(({ i }, k) => {
    let s; try { s = surfaceOf(quickChunk(raw[k].value).sections || [], { mode }); } catch { return; }
    const sum = [0, 0, 0]; let n = 0;
    for (let c = 0; c < 256; c += 5) if (s.top[c] !== NO_DATA) {
      const water = isWaterLike(s.block[c]), q = colorFor(water ? 'minecraft:water' : s.block[c], s.biome[c]), m = water ? 1.08 - Math.min(0.5, (s.top[c] - s.floor[c]) * 0.022) : 0.95;
      for (let j = 0; j < 3; j++) sum[j] += q[j] * m; n++;
    }
    if (n) col.set(cell(i, step), sum.map((v) => Math.min(255, v / n)));
  });
  const any = col.values().next().value;
  for (let i = 0; i < 1024 && any; i++) if (present[i]) { out.set(col.get(cell(i, step)) || any, i * 4); out[i * 4 + 3] = 255; }
  return out;
}
const cell = (i, step) => Math.floor((i >> 5) / step) * 32 + Math.floor((i & 31) / step);
