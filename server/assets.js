import { Buffer } from '../node/buffer.js';
/*
 * Aspetto originale dei blocchi: texture, modelli e colori dei biomi letti dal
 * client di Minecraft già presente sul computer. Nulla viene copiato nel
 * progetto. Un resource pack (.zip) messo in risorse/ ha la precedenza.
 */
import fs from '../node/fs.js';
import os from '../node/os.js';
import path from '../node/path.js';
import zlib from '../node/zlib.js';
import { COLORS, colorFor } from './colors.js';

// ------------------------------------------------------------------ archivi
class Zip {
  constructor(file) {
    this.fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(this.fd).size, tail = this.at(Math.max(0, size - 65600), Math.min(size, 65600));
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (e < 0) throw new Error('zip');
    const dir = this.at(tail.readUInt32LE(e + 16), tail.readUInt32LE(e + 12)); this.map = new Map();
    for (let o = 0; o + 46 <= dir.length && dir.readUInt32LE(o) === 0x02014b50;) {
      const n = dir.readUInt16LE(o + 28), name = dir.toString('utf8', o + 46, o + 46 + n);
      if (/^(assets\/minecraft\/(blockstates|models\/block|textures\/(block|colormap))|data\/minecraft\/worldgen\/biome)\//.test(name)) this.map.set(name, [dir.readUInt16LE(o + 10), dir.readUInt32LE(o + 20), dir.readUInt32LE(o + 42)]);
      o += 46 + n + dir.readUInt16LE(o + 30) + dir.readUInt16LE(o + 32);
    }
  }
  at(pos, len) { const b = Buffer.alloc(len); fs.readSync(this.fd, b, 0, len, pos); return b; }
  read(name) {
    const m = this.map.get(name); if (!m) return null;
    const h = this.at(m[2], 30), raw = this.at(m[2] + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), m[1]);
    return m[0] === 8 ? zlib.inflateRawSync(raw) : raw;
  }
}

export function findArchives(base) {
  const ls = (d, re) => { try { return fs.readdirSync(d, { recursive: true }).filter((f) => re.test(f)).map((f) => path.join(d, f)); } catch { return []; } };
  const H = os.userInfo().homedir, packs = ls(path.join(base, 'risorse'), /\.(zip|jar)$/i);
  const jars = [...ls(path.join(H, 'minecraft/bluemap'), /^minecraft-client-[\d.]+\.jar$/), ...ls(path.join(H, 'Library/Application Support/minecraft/versions'), /^([\d.]+)[/\\]\1\.jar$/)];
  const ver = (f) => /(\d+(?:\.\d+)+)\.jar$/.exec(f)?.[1] || '';
  jars.sort((a, b) => ver(b).localeCompare(ver(a), 'en', { numeric: true }));
  return [...packs, ...jars.slice(0, 1)];
}

// ---------------------------------------------------------------------- PNG
export function decodePng(b) {
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), depth = b[24], type = b[25]; let pal = null, trns = null; const idat = [];
  if (b[28]) throw new Error('PNG interlacciato');
  for (let o = 8; o < b.length;) { const n = b.readUInt32BE(o), t = b.toString('latin1', o + 4, o + 8), d = b.subarray(o + 8, o + 8 + n); if (t === 'PLTE') pal = d; else if (t === 'tRNS') trns = d; else if (t === 'IDAT') idat.push(d); o += 12 + n; }
  const raw = zlib.inflateSync(Buffer.concat(idat)), ch = [1, 0, 3, 1, 2, 0, 4][type], bpp = Math.max(1, (ch * depth) >> 3), line = Math.ceil(w * ch * depth / 8), out = new Uint8Array(w * h * 4); let prev = new Uint8Array(line);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (line + 1)], cur = Uint8Array.from(raw.subarray(y * (line + 1) + 1, (y + 1) * (line + 1)));
    for (let i = 0; i < line; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, u = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      if (f === 1) cur[i] += a; else if (f === 2) cur[i] += u; else if (f === 3) cur[i] += (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); cur[i] += pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, s = (k) => { if (depth === 8) return cur[x * ch + k]; if (depth === 16) return cur[(x * ch + k) * 2]; const bit = x * depth; return (cur[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1); };
      if (type === 3) { const i = s(0); out[o] = pal[i * 3]; out[o + 1] = pal[i * 3 + 1]; out[o + 2] = pal[i * 3 + 2]; out[o + 3] = trns && i < trns.length ? trns[i] : 255; }
      else if (type === 0 || type === 4) { const v = s(0), g = depth < 8 ? v * 255 / ((1 << depth) - 1) : v; out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = type === 4 ? s(1) : trns && trns.readUInt16BE(0) === v ? 0 : 255; }
      else { out[o] = s(0); out[o + 1] = s(1); out[o + 2] = s(2); out[o + 3] = type === 6 ? s(3) : trns && trns[1] === out[o] && trns[3] === out[o + 1] && trns[5] === out[o + 2] ? 0 : 255; }
    }
    prev = cur;
  }
  return { w, h, data: out };
}

// ------------------------------------------------------------------ geometria
/** Direzioni: 0 ovest, 1 est, 2 giù, 3 su, 4 nord, 5 sud. */
export const DIRS = [[-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1]];
const NAMES = { west: 0, east: 1, down: 2, up: 3, north: 4, south: 5 };
export const SHADE = [0.6, 0.6, 0.5, 1, 0.8, 0.8];
/** Angoli in ordine: alto-sx, basso-sx, basso-dx, alto-dx della texture vista da fuori. */
const corners = (d, [x, y, z], [X, Y, Z]) => [
  [[x, Y, z], [x, y, z], [x, y, Z], [x, Y, Z]], [[X, Y, Z], [X, y, Z], [X, y, z], [X, Y, z]], [[x, y, Z], [x, y, z], [X, y, z], [X, y, Z]],
  [[x, Y, z], [x, Y, Z], [X, Y, Z], [X, Y, z]], [[X, Y, z], [X, y, z], [x, y, z], [x, Y, z]], [[x, Y, Z], [x, y, Z], [X, y, Z], [X, Y, Z]]][d];
const autoUv = (d, [x, y, z]) => [[z, 16 - y], [16 - z, 16 - y], [x, 16 - z], [x, z], [16 - x, 16 - y], [x, 16 - y]][d];
const facing = (p) => {
  const u = p[1].map((v, i) => v - p[0][i]), w = p[2].map((v, i) => v - p[0][i]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
  const a = n.map(Math.abs), k = a[0] >= a[1] && a[0] >= a[2] ? 0 : a[1] >= a[2] ? 1 : 2; return k * 2 + (n[k] > 0 ? 1 : 0);
};
const turn = (p, axis, deg, o = [8, 8, 8]) => {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), [i, j] = axis === 'x' ? [1, 2] : axis === 'y' ? [2, 0] : [0, 1], q = [...p], a = p[i] - o[i], b = p[j] - o[j];
  q[i] = o[i] + a * c - b * s; q[j] = o[j] + a * s + b * c; return q;
};

/** Forme di riserva per i blocchi che il gioco disegna senza modello (casse, teschi…). */
const box = (n) => (/chest$/.test(n) ? [1, 0, 1, 15, 14, 15] : /(_head|_skull)$/.test(n) ? [4, 0, 4, 12, 8, 12] : /_bed$/.test(n) ? [0, 0, 0, 16, 9, 16] : /(_sign|_banner|portal|gateway|moving_piston|_statue)$/.test(n) ? null : [0, 0, 0, 16, 16, 16]);
const FIXED = { birch_leaves: [128, 167, 85], spruce_leaves: [97, 153, 97], lily_pad: [32, 128, 48], attached_melon_stem: [224, 199, 28], attached_pumpkin_stem: [224, 199, 28], melon_stem: [120, 200, 40], pumpkin_stem: [120, 200, 40] };
const HIDDEN = /^(air|cave_air|void_air|barrier|light|structure_void)$/;
const clean = (s) => s.replace(/^minecraft:/, '');
const hex = (v) => { const n = typeof v === 'string' ? parseInt(v.replace('#', ''), 16) : Number(v); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };

export class Assets {
  constructor(files) {
    this.zips = files.flatMap((f) => { try { return [new Zip(f)]; } catch { return []; } });
    this.models = new Map(); this.blocks = new Map(); this.biomes = new Map(); this.averages = new Map(); this.loadTextures();
    const cm = (n) => { const b = this.read(`assets/minecraft/textures/colormap/${n}.png`); return b && decodePng(b); };
    this.maps = { grass: cm('grass'), foliage: cm('foliage'), dry: cm('dry_foliage') };
  }
  read(n) { for (const z of this.zips) { const b = z.read(n); if (b) return b; } return null; }
  json(n) { const b = this.read(n); try { return b && JSON.parse(b); } catch { return null; } }

  loadTextures() {
    const pre = 'assets/minecraft/textures/block/', names = [...new Set(this.zips.flatMap((z) => [...z.map.keys()]))].filter((n) => n.startsWith(pre) && n.endsWith('.png')).sort();
    this.layer = new Map(); const imgs = [];
    for (const n of names) { try { imgs.push([n.slice(pre.length, -4), decodePng(this.read(n))]); } catch { /* illeggibile: resta quella bianca */ } }
    const T = this.tile = Math.min(64, Math.max(16, imgs.find(([n]) => n === 'stone')?.[1].w || 16)), N = imgs.length + 1;
    this.pixels = new Uint8Array(N * T * T * 4).fill(255, 0, T * T * 4); this.soft = new Uint8Array(N); this.holes = new Uint8Array(N); this.mean = [[255, 255, 255]];
    imgs.forEach(([name, im], k) => {
      const L = k + 1, base = L * T * T * 4; this.layer.set(name, L); let r = 0, g = 0, b = 0, c = 0, half = 0, holes = 0;
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { // solo il primo fotogramma delle texture animate
        const s = (Math.floor(y * im.w / T) * im.w + Math.floor(x * im.w / T)) * 4, o = base + (y * T + x) * 4;
        for (let i = 0; i < 4; i++) this.pixels[o + i] = im.data[s + i];
        const a = im.data[s + 3]; if (a > 8) { r += im.data[s]; g += im.data[s + 1]; b += im.data[s + 2]; c++; if (a < 247) half++; } else holes++;
      }
      const m = c ? [r / c, g / c, b / c] : [0, 0, 0]; this.mean.push(m); this.soft[L] = half > T * T * 0.1 ? 1 : 0; this.holes[L] = holes ? 1 : 0;
      for (let o = base; o < base + T * T * 4; o += 4) if (this.pixels[o + 3] <= 8) { this.pixels[o] = m[0]; this.pixels[o + 1] = m[1]; this.pixels[o + 2] = m[2]; }
    });
  }

  model(id) {
    id = clean(id); let m = this.models.get(id);
    if (!m) { const j = this.json(`assets/minecraft/models/${id}.json`) || {}, p = j.parent && !j.parent.includes('builtin') ? this.model(j.parent) : { textures: {} }; m = { textures: { ...p.textures, ...j.textures }, elements: j.elements || p.elements }; this.models.set(id, m); }
    return m;
  }
  tex(m, ref) { for (let i = 0; i < 12 && ref; i++) { if (typeof ref === 'object') ref = ref.sprite; if (typeof ref !== 'string') return 0; if (ref[0] !== '#') return this.layer.get(clean(ref).replace(/^block\//, '')) || 0; ref = m.textures[ref.slice(1)]; } return 0; }

  /** Modello con la rotazione dello stato -> quad { p, uv, layer, tint, cull, shade }. */
  bake(v, name) {
    const m = this.model(v.model), out = []; let els = m.elements;
    if (!els) { const b = box(name); if (!b) return out; els = [{ from: b.slice(0, 3), to: b.slice(3), faces: Object.fromEntries(Object.keys(NAMES).map((d) => [d, { texture: '#particle' }])) }]; }
    for (const e of els) for (const [dn, f] of Object.entries(e.faces || {})) {
      const d = NAMES[dn]; let p = corners(d, e.from, e.to);
      const [a, b] = f.uv ? [[f.uv[0], f.uv[1]], [f.uv[2], f.uv[3]]] : [autoUv(d, p[0]), autoUv(d, p[2])];
      const c = [[a[0], a[1]], [a[0], b[1]], [b[0], b[1]], [b[0], a[1]]], r = ((f.rotation || 0) / 90) & 3; let uv = p.map((_, i) => c[(i + r) & 3]);
      const R = e.rotation;
      if (R) for (const [ax, deg] of R.axis ? [[R.axis, R.angle]] : ['x', 'y', 'z'].filter((k) => R[k]).map((k) => [k, R[k]])) {
        const o = R.origin || [8, 8, 8], k = R.rescale ? 1 / Math.max(Math.abs(Math.cos(deg * Math.PI / 180)), Math.abs(Math.sin(deg * Math.PI / 180))) : 1;
        p = p.map((q) => turn(q, ax, deg, o).map((n, i) => ('xyz'[i] === ax ? n : o[i] + (n - o[i]) * k)));
      }
      let cull = f.cullface ? NAMES[f.cullface === 'bottom' ? 'down' : f.cullface] : -1; const spin = (g) => { p = p.map(g); if (cull >= 0) { const q = g(DIRS[cull].map((n) => 8 + n)); cull = DIRS.findIndex((D) => D.every((n, i) => Math.abs(q[i] - 8 - n) < 0.01)); } };
      for (const [ax, key] of [['x', 'x'], ['y', 'y'], ['z', 'z']]) if (v[key]) spin((q) => turn(q, ax, -v[key]));
      const dir = facing(p); if (v.uvlock && (v.x || v.y) && !R) uv = p.map((q) => autoUv(dir, q));
      const over = e.shade_direction_override; out.push({ p, uv, layer: this.tex(m, f.texture), tint: f.tintindex !== undefined && f.tintindex >= 0, cull, dir, shade: e.shade === false ? 1 : SHADE[over ? NAMES[over] : dir] });
    }
    return out;
  }

  /** Tutto ciò che serve per disegnare uno stato di blocco. */
  block(full, props) {
    const key = full + JSON.stringify(props); let B = this.blocks.get(key); if (B) return B;
    const name = clean(full), fluid = name === 'water' || name === 'bubble_column' ? 'water' : name === 'lava' ? 'lava' : /^(kelp|kelp_plant|seagrass|tall_seagrass)$/.test(name) || props.waterlogged === 'true' ? 'water' : null;
    B = { name, parts: [], solid: false, empty: false, leaves: name.endsWith('_leaves'), fluid, level: name === 'water' || name === 'lava' ? Number(props.level || 0) : 0 }; this.blocks.set(key, B);
    if (HIDDEN.test(name)) { B.empty = true; return B; }
    if (name === 'water' || name === 'lava' || name === 'bubble_column') return B;
    const js = this.json(`assets/minecraft/blockstates/${name}.json`), pick = (a) => { const L = [].concat(a); return { w: L.map((x) => x.weight || 1), alts: L.map((x) => this.bake(x, name)) }; };
    const ok = (w) => (w.OR ? w.OR.some(ok) : w.AND ? w.AND.every(ok) : Object.entries(w).every(([k, v]) => { const s = String(v), no = s[0] === '!', hit = s.slice(no ? 1 : 0).split('|').includes(props[k]); return no ? !hit : hit; }));
    if (js?.variants) { const k = Object.keys(js.variants).find((q) => q.split(',').every((kv) => { const [a, b] = kv.split('='); return !a || props[a] === b; })) ?? Object.keys(js.variants)[0]; B.parts.push(pick(js.variants[k])); }
    else if (js?.multipart) { for (const m of js.multipart) if (!m.when || ok(m.when)) B.parts.push(pick(m.apply)); }
    if (!js) { // senza client: cubo (o forma di riserva) in tinta unita
      const b = box(name); if (!b || /(_button|lever|string|tripwire|vine)$/.test(name)) { B.empty = true; return B; }
      B.plain = true; B.parts.push({ w: [1], alts: [Object.values(NAMES).map((d) => ({ p: corners(d, b.slice(0, 3), b.slice(3)), uv: [[0, 0], [0, 1], [1, 1], [1, 0]], layer: 0, tint: false, cull: b[0] ? -1 : d, dir: d, shade: SHADE[d] }))] });
    }
    const q0 = B.parts[0]?.alts[0] || [], whole = (d) => q0.some((q) => q.cull === d && q.dir === d && q.p.every((v) => v.every((n) => n < 0.01 || n > 15.99)) && !this.holes[q.layer] && !this.soft[q.layer]);
    B.solid = !B.leaves && !/glass|^ice$|slime_block|honey_block/.test(name) && [0, 1, 2, 3, 4, 5].every(whole);
    return B;
  }

  biome(id) {
    let c = this.biomes.get(id); if (c) return c;
    const j = this.json(`data/minecraft/worldgen/biome/${clean(id || 'plains')}.json`), e = j?.effects || {}, A = j?.attributes || {}, clamp = (v) => Math.min(1, Math.max(0, v)), t = clamp(j?.temperature ?? 0.8), r = clamp(j?.downfall ?? 0.4) * t;
    const from = (m, def) => { if (!m) return def; const o = (Math.floor((1 - r) * 255) * m.w + Math.floor((1 - t) * 255)) * 4; return [m.data[o], m.data[o + 1], m.data[o + 2]]; }, attr = (k) => e[k] ?? A[`minecraft:visual/${k}`];
    c = { grass: attr('grass_color') !== undefined ? hex(attr('grass_color')) : from(this.maps.grass, [145, 189, 89]), foliage: attr('foliage_color') !== undefined ? hex(attr('foliage_color')) : from(this.maps.foliage, [119, 171, 47]), dry: attr('dry_foliage_color') !== undefined ? hex(attr('dry_foliage_color')) : from(this.maps.dry, [163, 117, 70]), water: attr('water_color') !== undefined ? hex(attr('water_color')) : [63, 118, 228] };
    if (e.grass_color_modifier === 'dark_forest') c.grass = c.grass.map((v, i) => ((v & 254) + [40, 52, 10][i]) >> 1); else if (e.grass_color_modifier === 'swamp') c.grass = [106, 112, 57];
    this.biomes.set(id, c); return c;
  }
  tint(name, props, biome) {
    if (FIXED[name]) return FIXED[name]; const b = this.biome(biome);
    if (name === 'redstone_wire') { const p = Number(props.power || 0) / 15; return [255 * (p * 0.6 + (p ? 0.4 : 0.3)), 255 * Math.max(0, p * p * 0.7 - 0.5), 255 * Math.max(0, p * p * 0.6 - 0.7)]; }
    if (name === 'leaf_litter') return b.dry; if (name === 'water_cauldron') return b.water;
    return /leaves$|vine$/.test(name) ? b.foliage : b.grass;
  }
  /** Colore medio visto dall'alto: fa combaciare il rilievo lontano con i blocchi vicini. */
  average(full, props, biome) {
    if (!this.zips.length) return colorFor(full, biome);
    const key = full + JSON.stringify(props); let a = this.averages.get(key);
    if (!a) {
      const B = this.block(full, props), Q = B.parts.flatMap((p) => p.alts[0]), up = Q.filter((q) => q.dir === 3), q = (up.length ? up : Q).sort((x, y) => Math.max(...y.p.map((v) => v[1])) - Math.max(...x.p.map((v) => v[1])))[0];
      a = { water: B.name === 'water' || B.name === 'bubble_column', m: q ? this.mean[q.layer] : COLORS[full] || this.mean[this.layer.get(B.name === 'lava' ? 'lava_still' : B.name)] || [120, 120, 120], tint: q?.tint, name: B.name, props }; this.averages.set(key, a);
    }
    if (a.water) return this.biome(biome).water.map((v) => v * 0.68);
    if (!a.tint) return a.m; const t = this.tint(a.name, a.props, biome); return a.m.map((v, i) => v * t[i] / 255);
  }
}
let shared; export const assets = (base) => (shared ??= new Assets(findArchives(base)));
