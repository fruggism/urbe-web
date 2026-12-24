import { Buffer } from '../node/buffer.js';
/*
 * Copia, taglia e incolla.
 *   - per chunk: colonne intere, con entità, tick e contenuto dei contenitori;
 *   - per blocchi: un parallelepipedo, cioè uno schematic.
 * Ogni modifica passa da una Transaction: prima di scrivere salva i file
 * toccati, così si può annullare; se la scrittura fallisce, li ripristina.
 * I chunk interi non hanno un limite di numero: si lavora una regione alla volta, in memoria ne
 * restano poche e fra l'una e l'altra Urbe continua a rispondere.
 */
import fs from '../node/fs.js';
import path from '../node/path.js';
import { randomFillSync } from '../node/crypto.js';
import { Region, inflateSlot } from './region.js';
import { TAG, readRaw, get, val, num, clone, compound, int, double, list, byte } from './nbt.js';
import { quickChunk, sectionsOf, entryKey, makeEntry, parseStateKey, paletteStyle, emptySection, writeSection, idx, AIR, unpack, blockBits } from './chunk.js';
import { MAX_BLOCKS } from './schem.js';
import { hang } from './turn.js';

const KEEP_UNDO = 10, HELD = 2, READ = 4; // modifiche annullabili; file di regione e pezzi di ritaglio tenuti in memoria
const breathe = () => new Promise((y) => { setTimeout(y); }); // lascia passare le altre richieste

export class Transaction {
  constructor(world, undoDir, label) { this.world = world; this.undoDir = undoDir; this.label = label; this.regions = new Map(); }
  region(dim, rx, rz, kind = 'region') {
    const file = this.world.regionFile(dim, rx, rz, kind);
    if (!this.regions.has(file)) this.regions.set(file, { region: new Region(file), dirty: false });
    return this.regions.get(file);
  }
  at(dim, cx, cz, kind) { return this.region(dim, cx >> 5, cz >> 5, kind).region; }
  touch(dim, cx, cz, kind) { const r = this.region(dim, cx >> 5, cz >> 5, kind); r.dirty = true; return r.region; }
  /** Scrive le regioni modificate, dopo aver salvato gli originali per l'annullamento, e svuota la memoria. */
  flush(done = true) {
    const dirty = [...this.regions.entries()].filter(([, r]) => r.dirty);
    if (dirty.length && !this.id) { this.id = String(Math.max(Date.now(), Number(undoList(this.undoDir)[0]?.id || 0) + 1)); this.files = new Map(); }
    if (!this.id) { if (!done) this.regions.clear(); return; }
    const dir = path.join(this.undoDir, this.id);
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, r] of dirty) {
      if (this.files.has(file)) continue; // già salvato com'era all'inizio
      const i = this.files.size, existed = fs.existsSync(file);
      if (existed) fs.copyFileSync(file, path.join(dir, `${i}.mca`), fs.constants.COPYFILE_FICLONE);
      // I chunk oltre 1 MB stanno in file .mcc separati: vanno salvati anche loro.
      const mcc = [];
      for (let k = 0; k < 1024; k++) {
        const n = `c.${r.region.rx * 32 + (k & 31)}.${r.region.rz * 32 + (k >> 5)}.mcc`, f = path.join(path.dirname(file), n);
        if (this.big(path.dirname(file)).has(n)) { fs.copyFileSync(f, path.join(dir, `${i}.${n}`)); mcc.push(n); }
      }
      this.files.set(file, { file: path.relative(this.world.root, file), existed, mcc });
    }
    // Prima delle regioni: se qualcosa si interrompe a metà, si può comunque annullare.
    fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify({ id: this.id, label: done ? this.label : `${this.label} (interrotto)`, at: new Date().toISOString(), files: [...this.files.values()] }));
    for (const [, r] of dirty) r.region.save();
    this.regions.clear();
  }
  /** I file .mcc di una cartella: elencati una volta sola. */
  big(dir) {
    this.mcc ??= new Map();
    if (!this.mcc.has(dir)) { let n = []; try { n = fs.readdirSync(dir).filter((f) => f.endsWith('.mcc')); } catch { /* cartella nuova */ } this.mcc.set(dir, new Set(n)); }
    return this.mcc.get(dir);
  }
  /** Da chiamare fra una regione e l'altra nei lavori lunghi. */
  async pause() { if (this.regions.size > HELD) this.flush(false); await breathe(); }
  commit() {
    try { this.flush(); } catch (e) { this.rollback(); throw e; }
    if (!this.id) return null;
    const all = undoList(this.undoDir);
    for (const old of all.slice(KEEP_UNDO)) fs.rmSync(path.join(this.undoDir, old.id), { recursive: true, force: true });
    return this.id;
  }
  /** Riporta il mondo a com'era, anche se una parte è già stata scritta. */
  rollback() { this.regions.clear(); if (this.id && undoList(this.undoDir)[0]?.id === this.id) undo(this.world, this.undoDir); this.id = null; }
  /** Esegue una modifica intera: o riesce tutta o non cambia niente. */
  async run(fn) { let v; try { v = await fn(this); } catch (e) { this.rollback(); throw e; } this.commit(); return v; }
}

export function undoList(undoDir) {
  let names = []; try { names = fs.readdirSync(undoDir); } catch { return []; }
  return names.filter((n) => /^\d+$/.test(n)).sort((a, b) => b - a).flatMap((n) => {
    try { return [JSON.parse(fs.readFileSync(path.join(undoDir, n, 'info.json')))]; } catch { return []; }
  });
}

/** Annulla l'ultima modifica. */
export function undo(world, undoDir) {
  const last = undoList(undoDir)[0];
  if (!last) throw new Error('Niente da annullare');
  const dir = path.join(undoDir, last.id);
  last.files.forEach((f, i) => {
    const file = path.join(world.root, f.file);
    if (!f.existed) { fs.rmSync(file, { force: true }); return; }
    fs.copyFileSync(path.join(dir, `${i}.mca`), file, fs.constants.COPYFILE_FICLONE);
    const now = new Date(); fs.utimesSync(file, now, now);
    for (const m of f.mcc) fs.copyFileSync(path.join(dir, `${i}.${m}`), path.join(path.dirname(file), m));
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return last;
}

// --------------------------------------------------------------- chunk interi

const key = (a) => a.rz * 1e7 + a.rx;
/** Regioni che toccano il rettangolo: si parte dai file esistenti, così una selezione vastissima e quasi vuota non costa nulla. */
const regionsIn = (world, dim, r, kind) => world.regions(dim, kind).filter((g) => g.rx >= r.x0 >> 5 && g.rx <= r.x1 >> 5 && g.rz >= r.z0 >> 5 && g.rz <= r.z1 >> 5).sort((a, b) => key(a) - key(b));
/** Chunk di una regione dentro il rettangolo. */
function* chunksIn(g, r) {
  for (let z = Math.max(r.z0, g.rz * 32); z <= Math.min(r.z1, g.rz * 32 + 31); z++) for (let x = Math.max(r.x0, g.rx * 32); x <= Math.min(r.x1, g.rx * 32 + 31); x++) yield [x, z];
}
/** Byte dei file da leggere per copiare il rettangolo (al massimo): per controllare lo spazio prima di partire. */
export const chunksSize = (world, dim, r) => regionsIn(world, dim, r).reduce((n, g) => n + g.size, 0);

/** I dati compressi dei chunk copiati: un blocco di byte per regione di origine, su file se c'è una cartella. */
export class Store {
  constructor(dir) { this.dir = dir; this.n = 0; this.size = 0; this.parts = new Map(); if (dir) fs.mkdirSync(dir, { recursive: true }); }
  add(list) {
    const b = Buffer.concat(list); this.size += b.length;
    if (this.dir) fs.writeFileSync(path.join(this.dir, `${this.n}.bin`), b); else this.parts.set(this.n, b);
    return this.n++;
  }
  /** { part, at, len, compression, time } -> chunk come lo tiene Region. */
  slot(s) {
    let b = this.parts.get(s.part);
    if (!b) { b = fs.readFileSync(path.join(this.dir, `${s.part}.bin`)); this.parts.set(s.part, b); if (this.parts.size > READ) this.parts.delete(this.parts.keys().next().value); }
    return { compression: s.compression, time: s.time, data: b.subarray(s.at, s.at + s.len) };
  }
}

/**
 * r = { x0, z0, x1, z1 } in chunk, estremi compresi: quanti se ne vuole. dir: cartella dove tenere
 * il ritaglio (senza, resta in memoria). tick(fatti, totale) in regioni.
 */
export async function copyChunks(world, dim, r, { dir = null, tick } = {}) {
  const store = new Store(dir), chunks = [], regs = regionsIn(world, dim, r); let dataVersion = 0, done = 0;
  for (const g of regs) {
    const reg = new Region(world.regionFile(dim, g.rx, g.rz)), ents = new Region(world.regionFile(dim, g.rx, g.rz, 'entities')), data = []; let at = 0;
    const keep = (s) => { if (!s) return null; data.push(s.data); at += s.data.length; return { part: store.n, at: at - s.data.length, len: s.data.length, compression: s.compression, time: s.time }; };
    const here = [...chunksIn(g, r)].filter(([x, z]) => reg.has(x, z));
    for (let i = 0; i < here.length; i += 64) {
      const part = here.slice(i, i + 64), raw = await Promise.all(part.map(([x, z]) => inflateSlot(reg.slot(x, z))));
      part.forEach(([x, z], k) => {
        const q = quickChunk(raw[k]);
        if (!q.sections) throw new Error(`Chunk ${x},${z} in un formato precedente alla 1.18: apri prima il mondo con una versione recente`);
        dataVersion = Math.max(dataVersion, q.dataVersion);
        chunks.push({ dx: x - r.x0, dz: z - r.z0, slot: keep(reg.slot(x, z)), ent: keep(ents.slot(x, z)) });
      });
    }
    if (data.length) store.add(data);
    tick?.(++done, regs.length); await breathe();
  }
  if (!chunks.length) throw new Error('Nella selezione non ci sono chunk generati');
  return { kind: 'chunks', w: r.x1 - r.x0 + 1, l: r.z1 - r.z0 + 1, chunks, store, dataVersion, dim, origin: [r.x0, r.z0] };
}

/** Toglie i chunk: il gioco li rigenera dal seme alla prossima visita. */
export async function deleteChunks(tx, dim, r, tick) {
  let n = 0;
  for (const kind of ['region', 'entities', 'poi']) {
    const regs = regionsIn(tx.world, dim, r, kind); let done = 0;
    for (const g of regs) {
      for (const [x, z] of chunksIn(g, r)) {
        if (!tx.at(dim, x, z, kind).has(x, z)) continue;
        tx.touch(dim, x, z, kind).remove(x, z);
        if (kind === 'region') n++;
      }
      if (kind === 'region') tick?.(++done, regs.length);
      await tx.pause();
    }
  }
  return n;
}

function moveChunk(root, cx, cz) {
  const dx = (cx - num(root, 'xPos')) * 16, dz = (cz - num(root, 'zPos')) * 16;
  root.v.xPos = int(cx); root.v.zPos = int(cz);
  for (const key of ['block_entities', 'block_ticks', 'fluid_ticks']) {
    for (const t of val(root, key, [])) { if (t.t === TAG.Compound) { t.v.x = int(num(t, 'x') + dx); t.v.z = int(num(t, 'z') + dz); } }
  }
  // Riferimenti a strutture della vecchia posizione: non valgono più.
  root.v.structures = compound({ References: compound(), starts: compound() });
  root.v.isLightOn = byte(0); // il gioco ricalcola la luce, bordi compresi
  delete root.v['starlight.light_version']; // stesso avviso per Paper
}

const POS_KEYS = new Set(['block_pos', 'home_pos', 'sleeping_pos', 'hive_pos', 'flower_pos', 'anchor_pos']);
function moveEntity(e, dx, dz, dy = 0) {
  const p = get(e, 'Pos');
  if (p) e.v.Pos = list(TAG.Double, [double(p.v[0].v + dx), double(p.v[1].v + dy), double(p.v[2].v + dz)]);
  const uuid = new Int32Array(4); randomFillSync(uuid);
  uuid[1] = (uuid[1] & ~0xf000) | 0x4000; uuid[2] = (uuid[2] & 0x3fffffff) | 0x80000000;
  if (get(e, 'UUID')) e.v.UUID = { t: TAG.IntArray, v: uuid };
  for (const [k, t] of Object.entries(e.v)) if (POS_KEYS.has(k) && t.t === TAG.IntArray && t.v.length === 3) { t.v[0] += dx; t.v[1] += dy; t.v[2] += dz; }
  for (const [k, d] of [['TileX', dx], ['TileY', dy], ['TileZ', dz]]) if (get(e, k)) e.v[k] = int(num(e, k) + d);
  delete e.v.Brain; // ricordi con posizioni assolute (letto, lavoro): il gioco li ricrea
  for (const q of val(e, 'Passengers', [])) moveEntity(q, dx, dz, dy);
}

export async function pasteChunks(tx, dim, clip, cx, cz, tick) {
  // Per regione di destinazione: ogni file si legge e si riscrive una volta sola.
  const by = new Map(); let done = 0;
  for (const c of clip.chunks) { const g = { rx: (cx + c.dx) >> 5, rz: (cz + c.dz) >> 5 }, k = key(g); if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
  for (const k of [...by.keys()].sort((a, b) => a - b)) {
    const list = by.get(k);
    for (let i = 0; i < list.length; i += 64) await Promise.all(list.slice(i, i + 64).map(async (c) => {
      const x = cx + c.dx, z = cz + c.dz, root = readRaw(await inflateSlot(clip.store.slot(c.slot))).tag;
      moveChunk(root, x, z);
      await tx.touch(dim, x, z).setChunkAsync(x, z, root);
      if (tx.at(dim, x, z, 'poi').has(x, z)) tx.touch(dim, x, z, 'poi').remove(x, z); // ricostruiti dal gioco
      if (c.ent) {
        const e = readRaw(await inflateSlot(clip.store.slot(c.ent))).tag, pos = val(e, 'Position');
        for (const t of val(e, 'Entities', [])) moveEntity(t, (x - pos[0]) * 16, (z - pos[1]) * 16);
        e.v.Position = { t: TAG.IntArray, v: Int32Array.from([x, z]) };
        await tx.touch(dim, x, z, 'entities').setChunkAsync(x, z, e);
      } else if (tx.at(dim, x, z, 'entities').has(x, z)) tx.touch(dim, x, z, 'entities').remove(x, z);
    }));
    tick?.(++done, by.size); await tx.pause();
  }
  return { chunks: clip.chunks.length };
}

// ------------------------------------------------------------------- blocchi

/** b = { x0, y0, z0, x1, y1, z1 }, estremi compresi. */
export function copyBlocks(world, dim, b) {
  const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, l = b.z1 - b.z0 + 1;
  if (w * h * l > MAX_BLOCKS || w > 32767 || l > 32767) throw new Error('Selezione troppo grande: riduci l’area o l’intervallo di quota');
  const palette = ['minecraft:air'], index = new Map([['minecraft:air', 0]]);
  const data = new Uint16Array(w * h * l), entities = [], mobs = [];
  let dataVersion = 0, found = 0;
  const tx = new Transaction(world);
  for (let cz = b.z0 >> 4; cz <= b.z1 >> 4; cz++) for (let cx = b.x0 >> 4; cx <= b.x1 >> 4; cx++) {
    const root = tx.at(dim, cx, cz).chunk(cx, cz);
    if (!root) continue;
    if (!get(root, 'sections')) throw new Error(`Chunk ${cx},${cz} in un formato precedente alla 1.18`);
    found++;
    dataVersion = Math.max(dataVersion, num(root, 'DataVersion'));
    for (const s of sectionsOf(root)) {
      const base = s.y * 16;
      if (base > b.y1 || base + 15 < b.y0) continue;
      const map = s.palette.map((e) => { const k = entryKey(e); if (!index.has(k)) { index.set(k, palette.length); palette.push(k); } return index.get(k); });
      for (let y = Math.max(b.y0, base); y <= Math.min(b.y1, base + 15); y++)
        for (let z = Math.max(b.z0, cz * 16); z <= Math.min(b.z1, cz * 16 + 15); z++)
          for (let x = Math.max(b.x0, cx * 16); x <= Math.min(b.x1, cx * 16 + 15); x++)
            data[((y - b.y0) * l + z - b.z0) * w + x - b.x0] = map[s.blocks ? s.blocks[idx(x & 15, y & 15, z & 15)] : 0];
    }
    for (const t of val(root, 'block_entities', [])) {
      const x = num(t, 'x'), y = num(t, 'y'), z = num(t, 'z');
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1) entities.push({ x: x - b.x0, y: y - b.y0, z: z - b.z0, tag: clone(t) });
    }
    for (const e of val(tx.at(dim, cx, cz, 'entities').chunk(cx, cz), 'Entities', [])) if (inBox(e, b)) { const c = clone(e); moveEntity(c, -b.x0, -b.z0, -b.y0); hang(c); mobs.push(c); }
    for (const k of tx.regions.keys()) { if (tx.regions.size <= 8) break; tx.regions.delete(k); }
  }
  if (!found) throw new Error('Nella selezione non ci sono chunk generati');
  return { kind: 'blocks', w, h, l, palette, data, entities, mobs, origin: [b.x0, b.y0, b.z0], dataVersion };
}
const inBox = (e, b) => { const p = val(e, 'Pos'); return p?.length === 3 && p[0].v >= b.x0 && p[0].v < b.x1 + 1 && p[1].v >= b.y0 && p[1].v < b.y1 + 1 && p[2].v >= b.z0 && p[2].v < b.z1 + 1; };

const Y_LIMITS = { overworld: [-64, 319], the_nether: [0, 255], the_end: [0, 255] };

export function pasteBlocks(tx, dim, clip, ox, oy, oz, { skipAir = false, mobs = true } = {}) {
  const [minY, maxY] = Y_LIMITS[dim];
  if (oy > maxY || oy + clip.h - 1 < minY) throw new Error(`Quota fuori dal mondo (da ${minY} a ${maxY})`);
  const air = clip.palette.map((k) => AIR.has(k));
  let missing = 0, chunks = 0, blocks = 0, moved = 0; const mobsBy = new Map();
  if (mobs) for (const m of clip.mobs || []) { const p = val(m, 'Pos'), k = `${Math.floor(ox + p[0].v) >> 4},${Math.floor(oz + p[2].v) >> 4}`; if (!mobsBy.has(k)) mobsBy.set(k, []); mobsBy.get(k).push(m); }
  const beBy = new Map();
  for (const e of clip.entities) { const k = `${(ox + e.x) >> 4},${(oz + e.z) >> 4}`; if (!beBy.has(k)) beBy.set(k, []); beBy.get(k).push(e); }
  for (let cz = oz >> 4; cz <= (oz + clip.l - 1) >> 4; cz++) for (let cx = ox >> 4; cx <= (ox + clip.w - 1) >> 4; cx++) {
    const root = tx.at(dim, cx, cz).chunk(cx, cz);
    if (!root || !get(root, 'sections') || val(root, 'Status') !== 'minecraft:full') { missing++; continue; }
    const style = paletteStyle(root), tags = val(root, 'sections');
    const y0 = Math.max(oy, minY), y1 = Math.min(oy + clip.h - 1, maxY);
    const x0 = Math.max(ox, cx * 16), x1 = Math.min(ox + clip.w - 1, cx * 16 + 15), z0 = Math.max(oz, cz * 16), z1 = Math.min(oz + clip.l - 1, cz * 16 + 15);
    const replaced = new Set();
    const at = (x, y, z) => clip.data[((y - oy) * clip.l + z - oz) * clip.w + x - ox];
    for (let sy = y0 >> 4; sy <= y1 >> 4; sy++) {
      let tag = tags.find((t) => num(t, 'Y') === sy);
      if (!tag || !get(tag, 'block_states')) {
        const donor = tags.find((t) => get(t, 'biomes')), fresh = emptySection(sy, style);
        if (donor) fresh.v.biomes = clone(get(donor, 'biomes'));
        if (tag) { tag.v.block_states = fresh.v.block_states; tag.v.biomes ??= fresh.v.biomes; } else { tag = fresh; tags.push(tag); }
      }
      const bs = get(tag, 'block_states'), pal = [...val(bs, 'palette')];
      const sec = { tag, palette: pal, blocks: val(bs, 'data') ? unpack(val(bs, 'data'), blockBits(pal.length), 4096) : new Uint16Array(4096) };
      const index = new Map(pal.map((e, i) => [entryKey(e), i])), map = new Map();
      let changed = false;
      for (let y = Math.max(y0, sy * 16); y <= Math.min(y1, sy * 16 + 15); y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const v = at(x, y, z);
        if (skipAir && air[v]) continue;
        let p = map.get(v);
        if (p === undefined) {
          const e = makeEntry(clip.palette[v], style), k = entryKey(e);
          p = index.get(k);
          if (p === undefined) { p = pal.length; pal.push(e); index.set(k, p); }
          map.set(v, p);
        }
        sec.blocks[idx(x & 15, y & 15, z & 15)] = p;
        replaced.add((y + 2048) * 256 + (z & 15) * 16 + (x & 15));
        blocks++; changed = true;
      }
      if (!changed) continue;
      writeSection(sec);
      for (const k of Object.keys(tag.v)) if (/Light$|^starlight\./.test(k)) delete tag.v[k];
    }
    if (mobsBy.has(`${cx},${cz}`)) { moved += addMobs(tx, dim, cx, cz, num(root, 'DataVersion'), mobsBy.get(`${cx},${cz}`), [ox, oy, oz], [minY, maxY]); if (!replaced.size) chunks++; }
    if (!replaced.size) continue;
    const key = (x, y, z) => (y + 2048) * 256 + (z & 15) * 16 + (x & 15);
    const hit = (t) => replaced.has(key(num(t, 'x'), num(t, 'y'), num(t, 'z')));
    const be = val(root, 'block_entities', []).filter((t) => !hit(t));
    for (const e of beBy.get(`${cx},${cz}`) || []) {
      const x = ox + e.x, y = oy + e.y, z = oz + e.z;
      if (y < minY || y > maxY) continue;
      const t = clone(e.tag); t.v.x = int(x); t.v.y = int(y); t.v.z = int(z); t.v.keepPacked = byte(0);
      be.push(t);
    }
    root.v.block_entities = list(TAG.Compound, be);
    for (const k of ['block_ticks', 'fluid_ticks']) if (get(root, k)) root.v[k] = list(TAG.Compound, val(root, k).filter((t) => !hit(t)));
    // Quote e luce non valgono più: senza questi dati il gioco li ricalcola.
    delete root.v.Heightmaps; delete root.v['starlight.light_version'];
    root.v.isLightOn = byte(0);
    tx.touch(dim, cx, cz).setChunk(cx, cz, root);
    if (tx.at(dim, cx, cz, 'poi').has(cx, cz)) tx.touch(dim, cx, cz, 'poi').remove(cx, cz);
    chunks++;
  }
  if (!chunks) throw new Error(missing ? 'Lì il mondo non è ancora generato: incolla su un’area già esplorata, oppure usa la copia per chunk' : 'Niente da incollare: il ritaglio contiene solo aria');
  return { chunks, blocks, missing, mobs: moved };
}
function addMobs(tx, dim, cx, cz, dataVersion, mobs, [ox, oy, oz], [minY, maxY]) {
  const root = tx.at(dim, cx, cz, 'entities').chunk(cx, cz) || compound({ DataVersion: int(dataVersion), Position: { t: TAG.IntArray, v: Int32Array.from([cx, cz]) } });
  const add = mobs.map(clone).filter((e) => { moveEntity(e, ox, oz, oy); const y = val(e, 'Pos')[1].v; return y >= minY && y <= maxY + 1; });
  root.v.Entities = list(TAG.Compound, [...val(root, 'Entities', []), ...add]); tx.touch(dim, cx, cz, 'entities').setChunk(cx, cz, root); return add.length;
}

/** Svuota un parallelepipedo, entità comprese (il «taglia» per blocchi). */
export function clearBlocks(tx, dim, b) {
  const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, l = b.z1 - b.z0 + 1;
  for (let cz = b.z0 >> 4; cz <= b.z1 >> 4; cz++) for (let cx = b.x0 >> 4; cx <= b.x1 >> 4; cx++) {
    const root = tx.at(dim, cx, cz, 'entities').chunk(cx, cz), all = val(root, 'Entities', []), rest = all.filter((e) => !inBox(e, b)); if (rest.length === all.length) continue;
    root.v.Entities = list(TAG.Compound, rest); tx.touch(dim, cx, cz, 'entities').setChunk(cx, cz, root);
  }
  return pasteBlocks(tx, dim, { w, h, l, palette: ['minecraft:air'], data: new Uint16Array(w * h * l), entities: [] }, b.x0, b.y0, b.z0);
}

// ------------------------------------------------------- contare e sostituire

const chunksOf = (b) => ({ x0: b.x0 >> 4, z0: b.z0 >> 4, x1: b.x1 >> 4, z1: b.z1 >> 4 });
/** I blocchi di una sezione che stanno nel volume: fn(indice). */
function inside(b, cx, cz, sy, fn) {
  const x0 = Math.max(b.x0 - cx * 16, 0), x1 = Math.min(b.x1 - cx * 16, 15), z0 = Math.max(b.z0 - cz * 16, 0), z1 = Math.min(b.z1 - cz * 16, 15), y0 = Math.max(b.y0 - sy * 16, 0), y1 = Math.min(b.y1 - sy * 16, 15);
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) fn(idx(x, y, z));
}

/** Che blocchi ci sono nel volume: [[nome, quanti]], dal più frequente. Non ha un limite di grandezza. */
export async function countBlocks(world, dim, b, tick) {
  const r = chunksOf(b), regs = regionsIn(world, dim, r), all = new Map(); let done = 0;
  for (const g of regs) {
    const reg = new Region(world.regionFile(dim, g.rx, g.rz)), here = [...chunksIn(g, r)].filter(([x, z]) => reg.has(x, z));
    for (let i = 0; i < here.length; i += 64) {
      const part = here.slice(i, i + 64), raws = await Promise.all(part.map(([x, z]) => inflateSlot(reg.slot(x, z))));
      part.forEach(([cx, cz], k) => { for (const s of quickChunk(raws[k]).sections || []) {
        if (s.y * 16 > b.y1 || s.y * 16 + 15 < b.y0) continue; const n = new Uint32Array(s.names.length), d = s.blocks; inside(b, cx, cz, s.y, (j) => { n[d ? d[j] : 0]++; });
        n.forEach((v, p) => { if (v) all.set(s.names[p], (all.get(s.names[p]) || 0) + v); });
      } });
    }
    tick?.(++done, regs.length); await breathe();
  }
  return [...all].sort((p, q) => q[1] - p[1]);
}

const KIN = /(?:^|_)(stairs|slab|wall|fence|fence_gate|door|trapdoor|log|stem|wood|hyphae|button|pressure_plate|hanging_sign|sign|leaves|pane|bars|chain|lantern|bed|banner|carpet|candle|ender_chest|chest|shulker_box|skull|head|rail|torch|campfire|shelf)$/;
const family = (name) => { const k = KIN.exec(name.replace(/^.*:/, ''))?.[1]; return { stem: 'log', hyphae: 'wood' }[k] || k || name; };
/** Stato del blocco nuovo: fra blocchi della stessa famiglia (scale con scale) resta l'orientamento. */
export function swapState(key, to) {
  const a = parseStateKey(key), b = parseStateKey(to); if (Object.keys(b.props).length || family(a.name) !== family(b.name)) return to;
  const i = key.indexOf('['); return i < 0 ? b.name : b.name + key.slice(i);
}
/** Sostituisce un blocco con un altro nel volume, sul posto. from è un nome senza stato. */
export async function replaceBlocks(tx, dim, b, from, to, tick) {
  from = parseStateKey(from).name; const target = parseStateKey(to), same = family(from) === family(target.name);
  if (![from, target.name].every((n) => /^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(n))) throw new Error('Nome di blocco non valido: usa quello di Minecraft, per esempio deepslate');
  if (from === target.name && !Object.keys(target.props).length) throw new Error('Scegli due blocchi diversi');
  to = `${target.name}${Object.keys(target.props).length ? to.slice(to.indexOf('[')) : ''}`;
  const r = chunksOf(b), regs = regionsIn(tx.world, dim, r); let blocks = 0, chunks = 0, done = 0;
  for (const g of regs) {
    const here = [...chunksIn(g, r)].filter(([x, z]) => tx.at(dim, x, z).has(x, z));
    for (let i = 0; i < here.length; i += 64) await Promise.all(here.slice(i, i + 64).map(async ([cx, cz]) => {
      const raw = await inflateSlot(tx.at(dim, cx, cz).slot(cx, cz)); if (!quickChunk(raw).sections?.some((s) => s.names.includes(from))) return;
      const root = readRaw(raw).tag, style = paletteStyle(root), hit = new Set(); if (val(root, 'Status') !== 'minecraft:full') return;
      for (const s of sectionsOf(root)) {
        if (s.y * 16 > b.y1 || s.y * 16 + 15 < b.y0 || !s.names.includes(from)) continue;
        const pal = [...s.palette], map = pal.map((e, p) => { if (s.names[p] !== from) return p; pal.push(makeEntry(swapState(entryKey(e), to), style)); return pal.length - 1; }), d = s.blocks || new Uint16Array(4096); let any = false;
        inside(b, cx, cz, s.y, (j) => { const p = d[j]; if (map[p] === p) return; d[j] = map[p]; any = true; blocks++; hit.add((s.y * 16 + (j >> 8) + 2048) * 256 + (j & 255)); });
        if (!any) continue; writeSection({ tag: s.tag, palette: pal, blocks: d }); for (const k of Object.keys(s.tag.v)) if (/Light$|^starlight\./.test(k)) delete s.tag.v[k];
      }
      if (!hit.size) return; const on = (t) => hit.has((num(t, 'y') + 2048) * 256 + (num(t, 'z') & 15) * 16 + (num(t, 'x') & 15));
      if (get(root, 'block_entities')) root.v.block_entities = list(TAG.Compound, val(root, 'block_entities').filter((t) => { // il contenuto resta solo fra blocchi dello stesso genere
        if (!on(t)) return true; if (!same) return false; if (family(from) === 'chest') t.v.id = { t: TAG.String, v: target.name === 'minecraft:trapped_chest' ? target.name : 'minecraft:chest' }; return true;
      }));
      for (const k of ['block_ticks', 'fluid_ticks']) if (get(root, k)) root.v[k] = list(TAG.Compound, val(root, k).filter((t) => !on(t)));
      delete root.v.Heightmaps; delete root.v['starlight.light_version']; root.v.isLightOn = byte(0);
      await tx.touch(dim, cx, cz).setChunkAsync(cx, cz, root); if (tx.at(dim, cx, cz, 'poi').has(cx, cz)) tx.touch(dim, cx, cz, 'poi').remove(cx, cz); chunks++;
    }));
    tick?.(++done, regs.length); await tx.pause();
  }
  if (!blocks) throw new Error('In questa selezione quel blocco non c’è');
  return { blocks, chunks };
}

// ------------------------------------------------------------------- potatura

/**
 * Toglie chunk scelti uno per uno. list: [{ x, z, m, bits }] per regione: m è la data del file quando
 * lo si è esaminato, bits 256 cifre esadecimali (4 chunk per cifra, dal primo).
 */
export async function pruneChunks(tx, dim, list, tick) {
  if (!Array.isArray(list) || !list.length || list.some((g) => !Number.isInteger(g?.x) || !Number.isInteger(g?.z) || !/^[0-9a-f]{256}$/.test(g.bits))) throw new Error('Scelta dei chunk non valida');
  const now = new Map(tx.world.regions(dim).map((g) => [`${g.rx},${g.rz}`, Math.round(g.mtime)])); let n = 0, done = 0;
  if (list.some((g) => now.get(`${g.x},${g.z}`) !== Math.round(g.m))) throw new Error('Il mondo è cambiato dopo l’analisi: analizzalo di nuovo');
  for (const g of list) {
    for (let i = 0; i < 1024; i++) {
      if (!(parseInt(g.bits[i >> 2], 16) >> (i & 3) & 1)) continue; const x = g.x * 32 + (i & 31), z = g.z * 32 + (i >> 5);
      for (const kind of ['region', 'entities', 'poi']) if (tx.at(dim, x, z, kind).has(x, z)) { tx.touch(dim, x, z, kind).remove(x, z); if (kind === 'region') n++; }
    }
    tick?.(++done, list.length); await tx.pause();
  }
  return { chunks: n };
}
