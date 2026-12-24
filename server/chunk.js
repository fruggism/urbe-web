/*
 * Dentro un chunk (formato 1.18+, compreso il 26.x):
 *   sections[] con Y, block_states {palette, data} e biomes {palette, data}.
 *
 * Gli indici di palette sono impacchettati in long da 64 bit, senza mai
 * scavalcare due long (formato ≥1.16). Si decodificano in un Uint16Array da
 * 4096 voci leggendo i long come coppie di interi a 32 bit: niente BigInt
 * per blocco, che è ciò che rende veloce il disegno della mappa.
 *
 * Una voce di palette è { Name, Properties } fino al 26.2; dal 26.3 una
 * stringa semplice, oppure { id, properties } se lo stato ha proprietà.
 */

import { TAG, Reader, get, val, num, compound, string, list, longArray } from './nbt.js';

export const AIR = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);
export const INVISIBLE = new Set([...AIR, 'minecraft:barrier', 'minecraft:light', 'minecraft:structure_void']);
export const WATER = new Set(['minecraft:water', 'minecraft:bubble_column']);
const WATERLOGGED_PLANTS = new Set(['minecraft:seagrass', 'minecraft:tall_seagrass', 'minecraft:kelp', 'minecraft:kelp_plant']);

export const isWaterLike = (name) => WATER.has(name) || WATERLOGGED_PLANTS.has(name);

// ---------------------------------------------------------------------------
// Voci di palette
// ---------------------------------------------------------------------------

/** Lista eterogenea (1.21.5+): gli elementi non-compound sono avvolti in { "": x }. */
export const unwrap = (e) => (e && e.t === TAG.Compound && e.v[''] && Object.keys(e.v).length === 1 ? e.v[''] : e);

/** Lista NBT di voci (stringhe e/o compound), avvolgendo dove serve. */
export function entryList(entries) {
  const plain = entries.map(unwrap);
  if (plain.every((e) => e.t === TAG.String)) return list(TAG.String, plain);
  return list(TAG.Compound, plain.map((e) => (e.t === TAG.Compound ? e : compound({ '': e }))));
}

/** Nome del blocco di una voce di palette. */
export function entryName(e) {
  e = unwrap(e);
  if (!e) return 'minecraft:air';
  if (e.t === TAG.String) return e.v;
  return val(e, 'Name') ?? val(e, 'id') ?? 'minecraft:air';
}

/** Proprietà di una voce di palette come oggetto { chiave: valore }. */
export function entryProps(e) {
  e = unwrap(e);
  if (!e || e.t !== TAG.Compound) return {};
  const p = get(e, 'Properties') || get(e, 'properties');
  const out = {};
  if (p && p.t === TAG.Compound) for (const [k, c] of Object.entries(p.v)) out[k] = String(c.v);
  return out;
}

/** Stato completo come stringa: minecraft:oak_stairs[facing=north,half=bottom]. */
export function entryKey(e) {
  const name = entryName(e);
  const props = entryProps(e);
  const keys = Object.keys(props).sort();
  return keys.length ? `${name}[${keys.map((k) => `${k}=${props[k]}`).join(',')}]` : name;
}

export function parseStateKey(key) {
  const m = /^([^[]+)(?:\[(.*)\])?$/.exec(key.trim());
  const name = m ? m[1] : key;
  const props = {};
  if (m && m[2]) for (const kv of m[2].split(',')) { const [k, v] = kv.split('='); if (k) props[k.trim()] = (v ?? '').trim(); }
  return { name: name.includes(':') ? name : `minecraft:${name}`, props };
}

/**
 * Crea una voce di palette nello stile del mondo che la riceve.
 * style: 'modern' (26.3+: stringa o {id, properties}) o 'legacy' ({Name, Properties}).
 */
export function makeEntry(key, style) {
  const { name, props } = parseStateKey(key);
  const pk = Object.keys(props);
  const ptag = () => compound(Object.fromEntries(pk.map((k) => [k, string(props[k])])));
  if (style === 'modern') {
    if (!pk.length) return string(name);
    return compound({ id: string(name), properties: ptag() });
  }
  const o = { Name: string(name) };
  if (pk.length) o.Properties = ptag();
  return compound(o);
}

/** Stile delle voci di palette usato da un chunk. */
export function paletteStyle(root) {
  for (const s of val(root, 'sections', [])) {
    for (let e of val(get(s, 'block_states'), 'palette', [])) {
      e = unwrap(e);
      if (e.t === TAG.String) return 'modern';
      if (get(e, 'id')) return 'modern';
      if (get(e, 'Name')) return 'legacy';
    }
  }
  return num(root, 'DataVersion') >= 4900 ? 'modern' : 'legacy';
}

// ---------------------------------------------------------------------------
// Impacchettamento
// ---------------------------------------------------------------------------

export const blockBits = (n) => (n <= 1 ? 0 : Math.max(4, Math.ceil(Math.log2(n))));
export const biomeBits = (n) => (n <= 1 ? 0 : Math.max(1, Math.ceil(Math.log2(n))));

/** Long impacchettati -> indici (count voci). */
export function unpack(longs, bits, count) {
  const out = new Uint16Array(count);
  if (!bits || !longs || !longs.length) return out;
  const u = new Uint32Array(longs.buffer, longs.byteOffset, longs.length * 2);
  const per = Math.floor(64 / bits);
  const mask = (1 << bits) - 1;
  let i = 0;
  for (let l = 0; l < longs.length && i < count; l++) {
    const lo = u[l * 2], hi = u[l * 2 + 1];
    for (let k = 0; k < per && i < count; k++, i++) {
      const o = k * bits;
      let v;
      if (o + bits <= 32) v = lo >>> o;
      else if (o >= 32) v = hi >>> (o - 32);
      else v = (lo >>> o) | (hi << (32 - o));
      out[i] = v & mask;
    }
  }
  return out;
}

/** Indici -> long impacchettati. */
export function pack(indices, bits) {
  const per = Math.floor(64 / bits);
  const n = Math.ceil(indices.length / per);
  const longs = new BigInt64Array(n);
  const u = new Uint32Array(longs.buffer);
  let i = 0;
  for (let l = 0; l < n; l++) {
    let lo = 0, hi = 0;
    for (let k = 0; k < per && i < indices.length; k++, i++) {
      const v = indices[i];
      const o = k * bits;
      if (o + bits <= 32) lo |= v << o;
      else if (o >= 32) hi |= v << (o - 32);
      else { lo |= v << o; hi |= v >>> (32 - o); }
    }
    u[l * 2] = lo >>> 0; u[l * 2 + 1] = hi >>> 0;
  }
  return longs;
}

// ---------------------------------------------------------------------------
// Sezioni
// ---------------------------------------------------------------------------

/** Indice dentro la sezione: y*256 + z*16 + x. */
export const idx = (x, y, z) => (y << 8) | (z << 4) | x;

/**
 * Sezioni di un chunk decodificate, dall'alto verso il basso.
 * { y, tag, palette: tag[], names: string[], blocks: Uint16Array|null (null = una sola voce) }
 */
export function sectionsOf(root, { biomes = false } = {}) {
  const out = [];
  for (const s of val(root, 'sections', [])) {
    const bs = get(s, 'block_states');
    const palette = val(bs, 'palette', []);
    if (!palette.length) continue;
    const names = palette.map(entryName);
    const data = val(bs, 'data');
    const blocks = palette.length > 1 && data ? unpack(data, blockBits(palette.length), 4096) : null;
    const sec = { y: num(s, 'Y'), tag: s, palette, names, blocks };
    if (biomes) {
      const b = get(s, 'biomes');
      const bp = val(b, 'palette', []);
      sec.biomeNames = bp.map((e) => unwrap(e).v);
      const bd = val(b, 'data');
      sec.biomes = bp.length > 1 && bd ? unpack(bd, biomeBits(bp.length), 64) : null;
    }
    out.push(sec);
  }
  out.sort((a, b) => b.y - a.y);
  return out;
}

export const blockAt = (sec, x, ly, z) => (sec.blocks ? sec.blocks[idx(x, ly, z)] : 0);
export const biomeAt = (sec, x, ly, z) => {
  if (!sec.biomeNames || !sec.biomeNames.length) return null;
  return sec.biomeNames[sec.biomes ? sec.biomes[((ly >> 2) << 4) | ((z >> 2) << 2) | (x >> 2)] : 0];
};

/** Rimette dentro il tag di sezione palette e indici (compattando la palette). */
export function writeSection(sec) {
  const used = new Map();
  const palette = [];
  const blocks = new Uint16Array(4096);
  const src = sec.blocks;
  for (let i = 0; i < 4096; i++) {
    const p = src ? src[i] : 0;
    let n = used.get(p);
    if (n === undefined) { n = palette.length; used.set(p, n); palette.push(sec.palette[p]); }
    blocks[i] = n;
  }
  const bs = { palette: entryList(palette) };
  if (palette.length > 1) bs.data = longArray(pack(blocks, blockBits(palette.length)));
  sec.tag.v.block_states = compound(bs);
  sec.palette = palette;
  sec.names = palette.map(entryName);
  sec.blocks = palette.length > 1 ? blocks : null;
}

/** Sezione vuota (solo aria) per la Y data, nello stile del chunk. */
export function emptySection(y, style, biome = 'minecraft:plains') {
  const tag = compound({
    Y: { t: TAG.Byte, v: y },
    block_states: compound({ palette: entryList([makeEntry('minecraft:air', style)]) }),
    biomes: compound({ palette: list(TAG.String, [string(biome)]) }),
  });
  return tag;
}

// ---------------------------------------------------------------------------
// Superficie (per la mappa)
// ---------------------------------------------------------------------------

export const NO_DATA = -32768;

/** Come unpack, ma direttamente dai byte del file (long in ordine inverso rispetto alla memoria). */
function unpackRaw(r, at, longs, bits, count) {
  const out = new Uint16Array(count), dv = r.dv, per = Math.floor(64 / bits), mask = (1 << bits) - 1;
  for (let l = 0, i = 0; l < longs && i < count; l++) {
    const hi = dv.getInt32(at + l * 8), lo = dv.getInt32(at + l * 8 + 4);
    for (let k = 0, o = 0; k < per && i < count; k++, i++, o += bits) {
      out[i] = (o >= 32 ? hi >>> (o - 32) : o + bits <= 32 ? lo >>> o : (lo >>> o) | (hi << (32 - o))) & mask;
    }
  }
  return out;
}

/** Una sezione di cui si conosce solo la posizione nel file: palette e blocchi si leggono se servono. */
class LazySection {
  constructor(r) { this.r = r; this.y = 0; this.pal = null; this.data = null; this.bpal = null; this.bdata = null; }
  list(p) { this.r.o = p.at; return this.r.payload(TAG.List).v; }
  get palette() { return (this._p ??= this.list(this.pal)); }
  get names() { return (this._n ??= this.palette.map(entryName)); }
  get blocks() { return (this._b ??= this.pal.n > 1 && this.data ? unpackRaw(this.r, this.data.at, this.data.n, blockBits(this.pal.n), 4096) : false) || null; }
  get biomeNames() { return (this._m ??= this.bpal ? this.list(this.bpal).map((e) => unwrap(e).v) : []); }
  get biomes() { return (this._i ??= this.bpal?.n > 1 && this.bdata ? unpackRaw(this.r, this.bdata.at, this.bdata.n, biomeBits(this.bpal.n), 64) : false) || null; }
}

/**
 * Lettura veloce di un chunk per la mappa e per i controlli: scorre l'NBT decompresso senza
 * costruirlo. sections è null nei formati precedenti alla 1.18, altrimenti va dall'alto in basso.
 */
export function quickChunk(raw) {
  const r = new Reader(raw), out = { dataVersion: 0, sections: null };
  if (r.u8() !== TAG.Compound) return out;
  r.str();
  const spot = (t) => { // posizione e lunghezza di una lista o di un array di long
    const at = r.o, n = r.dv.getInt32(at + (t === TAG.List ? 1 : 0)); r.skip(t); return t === TAG.List ? { at, n } : { at: at + 4, n };
  };
  const box = (s, pal, data) => () => r.each((k, t) => { if (k === 'palette' && t === TAG.List) s[pal] = spot(t); else if (k === 'data' && t === TAG.LongArray) s[data] = spot(t); else return false; return true; });
  r.each((k, t) => {
    if (k === 'DataVersion' && t === TAG.Int) { out.dataVersion = r.payload(t).v; return true; }
    if (k !== 'sections' || t !== TAG.List) return false;
    out.sections = []; const et = r.u8(), n = r.dv.getInt32(r.o); r.o += 4;
    if (et !== TAG.Compound) { for (let i = 0; i < n; i++) r.skip(et); return true; }
    for (let i = 0; i < n; i++) {
      const s = new LazySection(r), blocks = box(s, 'pal', 'data'), biomes = box(s, 'bpal', 'bdata');
      r.each((q, u) => { if (q === 'Y') s.y = Number(r.payload(u).v); else if (q === 'block_states' && u === TAG.Compound) blocks(); else if (q === 'biomes' && u === TAG.Compound) biomes(); else return false; return true; });
      if (s.pal?.n > 0) out.sections.push(s);
    }
    return true;
  });
  out.sections?.sort((a, b) => b.y - a.y);
  return out;
}

/** Solo alcuni campi alla radice di un chunk decompresso, senza costruire il resto. */
export function pickTags(raw, keys) {
  const r = new Reader(raw), out = compound(); if (r.u8() !== TAG.Compound) return out;
  r.str(); r.each((k, t) => { if (!keys.includes(k)) return false; out.v[k] = r.payload(t); return true; }); return out;
}

// Ciò che cresce sul terreno: per il rilievo conta il suolo sotto.
const VEGETATION = /(_leaves|_log|_wood|vine|vines|_vines_plant|bamboo|_sapling|mushroom_block|mushroom_stem|_wart_block|chorus_plant|chorus_flower|fern|bush|short_grass|tall_grass|:grass|_tulip|dandelion|poppy|orchid|allium|bluet|daisy|cornflower|lily_of_the_valley|sunflower|lilac|peony|azalea|petals|sugar_cane|torch|lantern)$/;

/**
 * Per ognuna delle 256 colonne: blocco in superficie, sua Y, Y del fondo
 * (sotto l'acqua) e bioma. mode 'ceiling' guarda sotto un tetto (Nether).
 */
export const surface = (root, opts) => surfaceOf(sectionsOf(root, { biomes: true }), opts);

/**
 * Lo stesso, da sezioni già pronte (sectionsOf o quickChunk). Scende una sezione alla volta e si
 * ferma quando tutte le colonne sono risolte: del sottosuolo non si legge niente (come MinedMap).
 * maxY guarda solo da quella quota in giù; soil dà anche il suolo sotto la vegetazione (ground, under).
 */
export function surfaceOf(secs, { mode = 'sky', maxY = Infinity, soil = false } = {}) {
  const top = new Int16Array(256).fill(NO_DATA), floor = new Int16Array(256).fill(NO_DATA);
  const block = new Array(256), biome = new Array(256), entry = new Array(256), ground = soil && new Int16Array(256).fill(NO_DATA), under = soil && new Array(256);
  const phase = new Uint8Array(256).fill(mode === 'ceiling' ? 0 : 2); // 0 sopra il tetto, 1 dentro, 2 sotto, 3 finita
  let left = 256;
  for (const sec of secs) {
    if (!left) break;
    const base = sec.y * 16; if (base > maxY) continue;
    const names = sec.names, blocks = sec.blocks, from = Math.min(15, maxY - base);
    if (!blocks && INVISIBLE.has(names[0])) { for (let c = 0; c < 256; c++) if (phase[c] === 1) phase[c] = 2; continue; }
    const kind = names.map((n) => (INVISIBLE.has(n) ? 0 : isWaterLike(n) ? 1 : soil && VEGETATION.test(n) ? 3 : 2));
    for (let c = 0; c < 256; c++) {
      let ph = phase[c]; if (ph === 3) continue;
      for (let ly = from; ly >= 0; ly--) {
        const p = blocks ? blocks[(ly << 8) | c] : 0, k = kind[p];
        if (ph < 2) { if (ph === 0 ? k : !k) ph++; continue; }
        if (!k) continue;
        if (top[c] === NO_DATA) { top[c] = base + ly; block[c] = names[p]; entry[c] = sec.palette[p]; biome[c] = biomeAt(sec, c & 15, ly, c >> 4); }
        if (k === 3) { if (floor[c] === NO_DATA) floor[c] = base + ly; continue; }
        if (k === 2) { if (floor[c] === NO_DATA) floor[c] = base + ly; if (soil) { ground[c] = base + ly; under[c] = names[p]; } ph = 3; left--; break; }
      }
      phase[c] = ph;
    }
  }
  for (let c = 0; c < 256; c++) if (floor[c] === NO_DATA) floor[c] = top[c];
  if (soil) for (let c = 0; c < 256; c++) if (ground[c] === NO_DATA) { ground[c] = floor[c]; under[c] = block[c]; }
  return { top, floor, block, biome, entry, ground, under };
}

/** Y minima/massima del mondo ricavata da un chunk (yPos e numero di sezioni). */
export function chunkYRange(root) {
  const ys = val(root, 'sections', []).map((s) => num(s, 'Y'));
  return ys.length ? { min: Math.min(...ys) * 16, max: Math.max(...ys) * 16 + 15 } : { min: -64, max: 319 };
}


