import { Buffer } from '../node/buffer.js';
/*
 * Mesh di un quadrato di 4×4 chunk con i modelli veri del gioco.
 * Si disegnano solo le facce che toccano una cella raggiunta dal cielo:
 * grotte e interni sigillati restano fuori, balconi e portici no.
 *
 * Uscita: Uint32 [quad opachi, quad trasparenti, 0, 0], poi 16 byte per vertice:
 *   Int16 x, y, z (1/128 di blocco, y spostata di 128 blocchi) e strato della texture;
 *   Uint8 r, g, b, a; Uint8 u, v (1/8 di pixel) e due di riempimento.
 */
import { val } from './nbt.js';
import { sectionsOf, surface, entryProps, biomeAt, idx, NO_DATA } from './chunk.js';
import { colorFor } from './colors.js';
import { DIRS, SHADE } from './assets.js';

export const TILE_CHUNKS = 4;

function prepare(root, mode, A) {
  if (!root) return null;
  const secs = sectionsOf(root, { biomes: true });
  if (!secs.length) return null;
  const byY = new Map();
  for (const s of secs) {
    s.props = s.palette.map(entryProps); s.kinds = s.palette.map((e, i) => A.block(s.names[i], s.props[i]));
    s.light = val(s.tag, 'SkyLight'); s.tints = new Map(); byY.set(s.y, s);
  }
  const { top, floor } = surface(root, { mode });
  return { secs, byY, top, floor };
}

class Quads {
  constructor() { this.n = 0; this.b = Buffer.allocUnsafe(64 * 4096); }
  add(p, uv, layer, rgb, k, X, Y, Z, flip, back) {
    if ((this.n + 1) * 64 > this.b.length) { const n = Buffer.allocUnsafe(this.b.length * 2); this.b.copy(n); this.b = n; }
    let o = this.n++ * 64; const b = this.b, by = (v) => Math.max(0, Math.min(255, v | 0));
    for (let j = 0; j < 4; j++) {
      const i = back ? 3 - j : (j + flip) & 3, v = p[i], s = k[i];
      b.writeInt16LE(Math.round((X * 16 + v[0]) * 8), o); b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(((Y - 128) * 16 + v[1]) * 8))), o + 2); b.writeInt16LE(Math.round((Z * 16 + v[2]) * 8), o + 4); b.writeInt16LE(layer, o + 6);
      b[o + 8] = by(rgb[0] * s); b[o + 9] = by(rgb[1] * s); b[o + 10] = by(rgb[2] * s); b[o + 11] = 255; b[o + 12] = by(uv[i][0] * 8); b[o + 13] = by(uv[i][1] * 8); b[o + 14] = b[o + 15] = 0; o += 16;
    }
  }
}

/** getChunk(cx, cz) -> tag radice o null; (tx, tz) in unità di TILE_CHUNKS chunk. */
export function meshTile(getChunk, tx, tz, mode, A) {
  const T = TILE_CHUNKS, bx = tx * T, bz = tz * T, grid = [];
  for (let z = -1; z <= T; z++) for (let x = -1; x <= T; x++) { let c = null; try { c = prepare(getChunk(bx + x, bz + z), mode, A); } catch { /* chunk illeggibile */ } grid.push(c); }
  const chunk = (x, z) => grid[((z >> 4) + 1) * (T + 2) + (x >> 4) + 1], nether = mode === 'ceiling', AIR = { empty: true };
  // Griglia piatta con un blocco di bordo: i vicini si leggono con un salto di indice.
  const ys = grid.flatMap((c) => (c ? c.secs.map((s) => s.y) : [])), W = T * 16 + 2;
  if (!ys.length) return Buffer.alloc(16);
  const y0 = Math.min(...ys) * 16 - 1, H = Math.max(...ys) * 16 + 17 - y0, WW = W * W, ids = new Uint16Array(WW * H), hard = new Uint8Array(WW * H), kinds = [null, AIR], known = new Map();
  const cell = (x, y, z) => (y - y0) * WW + (z + 1) * W + x + 1, STEP = [-1, 1, -WW, WW, -W, W];
  for (let cz = -1; cz <= T; cz++) for (let cx = -1; cx <= T; cx++) {
    const c = grid[(cz + 1) * (T + 2) + cx + 1]; if (!c) continue;
    const xa = cx < 0 ? 15 : 0, xb = cx === T ? 0 : 15, za = cz < 0 ? 15 : 0, zb = cz === T ? 0 : 15;
    for (let y = y0; y < y0 + H; y++) for (let z = za; z <= zb; z++) ids.fill(1, cell(cx * 16 + xa, y, cz * 16 + z), cell(cx * 16 + xb, y, cz * 16 + z) + 1);
    for (const s of c.secs) {
      const map = s.kinds.map((k) => { let i = known.get(k); if (!i) { i = kinds.push(k) - 1; known.set(k, i); } return i; });
      for (let y = 0; y < 16; y++) for (let z = za; z <= zb; z++) for (let x = xa; x <= xb; x++) { const i = map[s.blocks ? s.blocks[idx(x, y, z)] : 0], q = cell(cx * 16 + x, s.y * 16 + y, cz * 16 + z); ids[q] = i; if (kinds[i].solid) hard[q] = 1; }
    }
  }
  const at = (x, y, z) => (y < y0 || y >= y0 + H ? (chunk(x, z) ? AIR : null) : kinds[ids[cell(x, y, z)]]);
  const open = (x, y, z) => { const c = chunk(x, z); return !!c && y > c.top[(z & 15) * 16 + (x & 15)]; };
  const lit = (x, y, z) => {
    const c = chunk(x, z); if (!c) return false;
    if (nether) return y <= 100;
    const col = (z & 15) * 16 + (x & 15); if (c.top[col] === NO_DATA || y > c.floor[col]) return true; // sopra il fondale
    const s = c.byY.get(y >> 4);
    if (!s || !s.light) { for (let d = 1; d <= 4; d++) if (open(x - d, y, z) || open(x + d, y, z) || open(x, y, z - d) || open(x, y, z + d)) return true; return false; } // luce non salvata: blocchi appena incollati
    const i = idx(x & 15, y & 15, z & 15); return ((s.light[i >> 1] >> ((i & 1) * 4)) & 15) > 0;
  };
  const block = (x, y, z) => (y < y0 || y >= y0 + H ? 0 : hard[cell(x, y, z)]), solid = new Quads(), clear = new Quads(), AO = [0.5, 0.68, 0.84, 1], ONE = [1, 1, 1];
  const tall = (f, x, y, z) => { const u = at(x, y + 1, z); return u?.fluid === f; };

  for (let cz = 0; cz < T; cz++) for (let cx = 0; cx < T; cx++) {
    const c = grid[(cz + 1) * (T + 2) + cx + 1]; if (!c) continue;
    // Le grotte buie non si disegnano: un fondo scuro evita di vedere il cielo attraverso i pozzi.
    const low = Math.min(...c.secs.filter((s) => s.kinds.some((k) => k.solid)).map((s) => s.y)) * 16;
    if (!nether && Number.isFinite(low) && at(cx * 16 + 8, low, cz * 16 + 8)?.solid) solid.add([[0, 0, 0], [0, 0, 256], [256, 0, 256], [256, 0, 0]], [[0, 0], [0, 1], [1, 1], [1, 0]], 0, [22, 22, 26], [1, 1, 1, 1], cx * 16, low + 1, cz * 16, 0);
    for (const s of c.secs) {
      if (!s.blocks && s.kinds[0].empty) continue;
      if (nether && s.y * 16 > 100) continue;
      for (let ly = 0; ly < 16; ly++) for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
        const pi = s.blocks ? s.blocks[idx(lx, ly, lz)] : 0, B = s.kinds[pi]; if (B.empty) continue;
        const x = cx * 16 + lx, y = s.y * 16 + ly, z = cz * 16 + lz, q0 = cell(x, y, z); let see = 0, same = 0;
        if (hard[q0 - 1] & hard[q0 + 1] & hard[q0 - W] & hard[q0 + W] & hard[q0 - WW] & hard[q0 + WW]) continue;
        for (let f = 0; f < 6; f++) { const D = DIRS[f], n = kinds[ids[q0 + STEP[f]]]; if (!n || n.solid) continue; if (lit(x + D[0], y + D[1], z + D[2])) { see |= 1 << f; if (n.name === B.name) same |= 1 << f; } }
        if (!see) continue;
        const biome = biomeAt(s, lx, ly, lz);
        if (B.fluid) {
          const up = tall(B.fluid, x, y, z), h = up ? 16 : B.level === 0 ? 14.2 : B.level < 8 ? (8 - B.level) / 9 * 16 : 14.2, water = B.fluid === 'water', L = A.layer.get(water ? 'water_still' : 'lava_still') || 0, rgb = L ? (water ? A.biome(biome).water : [255, 255, 255]) : colorFor(`minecraft:${B.fluid}`, biome);
          for (let f = 0; f < 6; f++) {
            if (!(see & (1 << f)) && !(f === 3 && !up)) continue; const D = DIRS[f]; if (at(x + D[0], y + D[1], z + D[2])?.fluid === B.fluid) continue;
            if (water && f === 2) continue; const t = 16 - h, P = [[[0, h, 0], [0, 0, 0], [0, 0, 16], [0, h, 16]], [[16, h, 16], [16, 0, 16], [16, 0, 0], [16, h, 0]], [[0, 0, 16], [0, 0, 0], [16, 0, 0], [16, 0, 16]], [[0, h, 0], [0, h, 16], [16, h, 16], [16, h, 0]], [[16, h, 0], [16, 0, 0], [0, 0, 0], [0, h, 0]], [[0, h, 16], [0, 0, 16], [16, 0, 16], [16, h, 16]]][f];
            const k = SHADE[f]; (water ? clear : solid).add(P, f === 2 || f === 3 ? [[0, 0], [0, 16], [16, 16], [16, 0]] : [[0, t], [0, 16], [16, 16], [16, t]], L, rgb, [k, k, k, k], x, y, z, 0);
          }
        }
        let tint = null;
        for (const part of B.parts) {
          let q = part.alts[0];
          if (part.alts.length > 1) { let h = Math.imul(x + bx * 16, 3129871) ^ Math.imul(z + bz * 16, 116129781) ^ y; h = Math.imul(Math.imul(h, h), 42317861) + Math.imul(h, 11); let r = (h >>> 16) % part.w.reduce((a, b) => a + b, 0), i = 0; while (r >= part.w[i]) r -= part.w[i++]; q = part.alts[i]; }
          for (const f of q) {
            if (f.cull >= 0 && (!(see & (1 << f.cull)) || (!B.solid && (same & (1 << f.cull)) && (B.leaves || A.soft[f.layer] || A.holes[f.layer])))) continue;
            let rgb = ONE; if (B.plain) rgb = tint ??= colorFor(`minecraft:${B.name}`, biome); else if (f.tint) { const ck = `${pi}|${biome}`; tint ??= s.tints.get(ck); if (!tint) { tint = A.tint(B.name, s.props[pi], biome); s.tints.set(ck, tint); } rgb = tint; } else rgb = WHITE;
            let k = [f.shade, f.shade, f.shade, f.shade], flip = 0;
            if (f.cull >= 0 && f.cull === f.dir) { // occlusione ambientale sugli angoli, come nel gioco
              const D = DIRS[f.dir], ax = f.dir >> 1, a = (ax + 1) % 3, b = (ax + 2) % 3, o = f.p.map((v) => { const n = [x + D[0], y + D[1], z + D[2]], e = [...n], g = [...n], h = [...n], sa = v[a] > 8 ? 1 : -1, sb = v[b] > 8 ? 1 : -1; e[a] += sa; g[b] += sb; h[a] += sa; h[b] += sb; const p = block(...e), r = block(...g); return p && r ? 0 : 3 - p - r - block(...h); });
              k = o.map((n) => f.shade * AO[n]); if (o[0] + o[2] < o[1] + o[3]) flip = 1;
            }
            (A.soft[f.layer] ? clear : solid).add(f.p, f.uv, f.layer, rgb, k, x, y, z, flip);
            if (B.leaves) solid.add(f.p, f.uv, f.layer, rgb, k.map((n) => n * 0.8), x, y, z, 0, true);
          }
        }
      }
    }
  }
  const head = Buffer.alloc(16); head.writeUInt32LE(solid.n, 0); head.writeUInt32LE(clear.n, 4);
  return Buffer.concat([head, solid.b.subarray(0, solid.n * 64), clear.b.subarray(0, clear.n * 64)]);
}
const WHITE = [255, 255, 255];
