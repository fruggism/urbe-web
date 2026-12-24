/*
 * Gli altri aspetti della mappa, disegnati solo quando si scelgono: «carta» e «rilievo» (gli stessi
 * di CubeAtlas) e la vista a una quota, che mostra il mondo tagliato lì: roccia scura, vuoti chiari.
 */
import { NO_DATA, isWaterLike, quickChunk, surfaceOf } from './chunk.js';
import { category, CATS, reliefColor, waterColor } from './carta.js';
import { colorFor } from './colors.js';
import { inflateSlot } from './region.js';

const S = 512, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** carta, rilievo oppure y<quota>; null se non è un aspetto valido. */
export function viewOf(v) {
  if (v === 'carta' || v === 'rilievo') return { style: v }; const m = /^y(-?\d{1,4})$/.exec(v || ''); return m ? { maxY: Number(m[1]) } : null;
}

export async function renderView(region, mode, dim, view) {
  const { style, maxY } = view, N = S * S, rgba = new Uint8Array(N * 4), todo = [];
  const heights = new Int16Array(N).fill(NO_DATA), ground = style ? new Int16Array(N).fill(NO_DATA) : heights, depth = new Uint8Array(N), cat = new Uint8Array(N);
  for (let i = 0; i < 1024; i++) if (region.slots[i]) todo.push(i);
  for (let a = 0; a < todo.length; a += 16) {
    const part = todo.slice(a, a + 16), raws = await Promise.allSettled(part.map((i) => inflateSlot(region.slots[i])));
    part.forEach((i, k) => {
      let s; try { if (raws[k].reason) return; s = surfaceOf(quickChunk(raws[k].value).sections || [], style ? { mode, soil: true } : { maxY }); } catch { return; }
      for (let c = 0; c < 256; c++) {
        if (s.top[c] === NO_DATA) continue;
        const p = ((i >> 5) * 16 + (c >> 4)) * S + (i & 31) * 16 + (c & 15), water = isWaterLike(s.block[c]); heights[p] = s.top[c];
        if (water) depth[p] = clamp(s.top[c] - s.floor[c], 1, 255);
        if (style) { ground[p] = s.ground[c]; cat[p] = water ? CATS.id.acqua : category(s.block[c], s.biome[c]) || category(s.under[c], s.biome[c]) || CATS.id.prato; }
        else { const t = colorFor(water ? 'minecraft:water' : s.block[c], s.biome[c]); rgba[p * 4] = t[0]; rgba[p * 4 + 1] = t[1]; rgba[p * 4 + 2] = t[2]; }
      }
    });
  }
  const put = (p, c, k) => { const o = p * 4; rgba[o] = Math.min(255, c[0] * k); rgba[o + 1] = Math.min(255, c[1] * k); rgba[o + 2] = Math.min(255, c[2] * k); rgba[o + 3] = 255; }, { id, color, edge } = CATS;
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const p = z * S + x; if (heights[p] === NO_DATA) continue;
    // Pendenza verso nord-ovest; ai bordi della regione si guarda dall'altra parte.
    const h = ground, at = (q) => (h[q] === NO_DATA ? h[p] : h[q]), n = z ? h[p] - at(p - S) : at(p + S) - h[p], w = x ? h[p] - at(p - 1) : at(p + 1) - h[p], k = cat[p];
    if (!style) {
      const full = heights[p] === maxY && !depth[p]; // il taglio passa dentro un blocco pieno
      put(p, rgba.subarray(p * 4, p * 4 + 3), full ? 0.38 : depth[p] ? 1.08 - Math.min(0.5, depth[p] * 0.022) : (1 + clamp((n * 2 + w) * 0.04, -0.2, 0.2)) * Math.max(0.62, 1.12 - (maxY - heights[p]) * 0.012));
    } else if (style === 'carta') {
      if (k === id.acqua) put(p, color[k], 1 - Math.min(0.1, Math.max(0, depth[p] - 3) * 0.006));
      else if (k === id.edificio) { // bordo dove una costruzione si stacca dal terreno
        let out = false, step = false;
        for (const q of [x ? p - 1 : -1, x < S - 1 ? p + 1 : -1, z ? p - S : -1, z < S - 1 ? p + S : -1]) { if (q < 0 || heights[q] === NO_DATA) continue; if (cat[q] !== k) out = true; else if (heights[p] - heights[q] >= 3) step = true; }
        put(p, out ? edge : color[k], !out && step ? 0.92 : 1);
      } else put(p, color[k], 1 + clamp((n + w) * 0.015, -0.07, 0.05));
    } else if (k === id.acqua) put(p, waterColor(depth[p]), 1);
    else { // tinta per quota, curve ogni 16 blocchi (più scure ogni 64)
      let m = 1 + clamp((n * 2 + w) * 0.045, -0.24, 0.18), line = 0;
      for (const q of [x ? p - 1 : -1, z ? p - S : -1]) { if (q < 0 || ground[q] === NO_DATA || cat[q] === id.acqua) continue; if (ground[p] >> 6 > ground[q] >> 6) line = 2; else if (ground[p] >> 4 > ground[q] >> 4) line ||= 1; }
      if (line) m *= line === 2 ? 0.55 : 0.74; put(p, k === id.lava ? color[k] : reliefColor(ground[p], dim), m);
    }
  }
  return rgba;
}
