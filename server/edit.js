/*
 * Copia, taglia e incolla.
 *   - per chunk: colonne intere, con entità, tick e contenuto dei contenitori;
 *   - per blocchi: un parallelepipedo, cioè uno schematic.
 * Ogni modifica passa da una Transaction: prima di scrivere salva i file
 * toccati, così si può annullare; se la scrittura fallisce, li ripristina.
 */
import fs from '../node/fs.js';
import path from '../node/path.js';
import { randomFillSync } from '../node/crypto.js';
import { Region } from './region.js';
import { TAG, get, val, num, clone, compound, int, double, list, byte } from './nbt.js';
import { sectionsOf, entryKey, makeEntry, paletteStyle, emptySection, writeSection, idx, AIR, unpack, blockBits } from './chunk.js';
import { MAX_BLOCKS } from './schem.js';

export const MAX_CHUNKS = 4096;
const KEEP_UNDO = 10;

export class Transaction {
  constructor(world, undoDir, label) { this.world = world; this.undoDir = undoDir; this.label = label; this.regions = new Map(); }
  region(dim, rx, rz, kind = 'region') {
    const file = this.world.regionFile(dim, rx, rz, kind);
    if (!this.regions.has(file)) this.regions.set(file, { region: new Region(file), dirty: false });
    return this.regions.get(file);
  }
  at(dim, cx, cz, kind) { return this.region(dim, cx >> 5, cz >> 5, kind).region; }
  touch(dim, cx, cz, kind) { const r = this.region(dim, cx >> 5, cz >> 5, kind); r.dirty = true; return r.region; }
  commit() {
    const dirty = [...this.regions.entries()].filter(([, r]) => r.dirty);
    if (!dirty.length) return null;
    const id = String(Date.now());
    const dir = path.join(this.undoDir, id);
    fs.mkdirSync(dir, { recursive: true });
    const files = dirty.map(([file, r], i) => {
      const existed = fs.existsSync(file);
      if (existed) fs.copyFileSync(file, path.join(dir, `${i}.mca`), fs.constants.COPYFILE_FICLONE);
      // I chunk oltre 1 MB stanno in file .mcc separati: vanno salvati anche loro.
      const mcc = [];
      for (let k = 0; k < 1024; k++) {
        const name = `c.${r.region.rx * 32 + (k & 31)}.${r.region.rz * 32 + (k >> 5)}.mcc`, p = path.join(path.dirname(file), name);
        if (fs.existsSync(p)) { fs.copyFileSync(p, path.join(dir, `${i}.${name}`)); mcc.push(name); }
      }
      return { file: path.relative(this.world.root, file), existed, mcc };
    });
    fs.writeFileSync(path.join(dir, 'info.json'), JSON.stringify({ id, label: this.label, at: new Date().toISOString(), files }));
    try { for (const [, r] of dirty) r.region.save(); } catch (e) { undo(this.world, this.undoDir); throw e; }
    const all = undoList(this.undoDir);
    for (const old of all.slice(KEEP_UNDO)) fs.rmSync(path.join(this.undoDir, old.id), { recursive: true, force: true });
    return id;
  }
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
    fs.copyFileSync(path.join(dir, `${i}.mca`), file);
    const now = new Date(); fs.utimesSync(file, now, now);
    for (const m of f.mcc) fs.copyFileSync(path.join(dir, `${i}.${m}`), path.join(path.dirname(file), m));
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return last;
}

// --------------------------------------------------------------- chunk interi

const rectSize = (r) => (r.x1 - r.x0 + 1) * (r.z1 - r.z0 + 1);

/** r = { x0, z0, x1, z1 } in chunk, estremi compresi. */
export function copyChunks(world, dim, r) {
  if (rectSize(r) > MAX_CHUNKS) throw new Error(`Selezione troppo grande: al massimo ${MAX_CHUNKS} chunk`);
  const tx = new Transaction(world), chunks = [];
  let dataVersion = 0;
  for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) {
    const reg = tx.at(dim, x, z), slot = reg.slot(x, z);
    if (!slot) continue;
    const root = reg.chunk(x, z);
    if (!get(root, 'sections')) throw new Error(`Chunk ${x},${z} in un formato precedente alla 1.18: apri prima il mondo con una versione recente`);
    dataVersion = Math.max(dataVersion, num(root, 'DataVersion'));
    const ent = tx.at(dim, x, z, 'entities').slot(x, z);
    chunks.push({ dx: x - r.x0, dz: z - r.z0, slot, ent });
  }
  if (!chunks.length) throw new Error('Nella selezione non ci sono chunk generati');
  return { kind: 'chunks', w: r.x1 - r.x0 + 1, l: r.z1 - r.z0 + 1, chunks, dataVersion, dim, origin: [r.x0, r.z0] };
}

/** Toglie i chunk: il gioco li rigenera dal seme alla prossima visita. */
export function deleteChunks(tx, dim, r) {
  if (rectSize(r) > MAX_CHUNKS) throw new Error(`Selezione troppo grande: al massimo ${MAX_CHUNKS} chunk`);
  let n = 0;
  for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) for (const kind of ['region', 'entities', 'poi']) {
    if (!tx.at(dim, x, z, kind).has(x, z)) continue;
    tx.touch(dim, x, z, kind).remove(x, z);
    if (kind === 'region') n++;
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
function moveEntity(e, dx, dz) {
  const p = get(e, 'Pos');
  if (p) e.v.Pos = list(TAG.Double, [double(p.v[0].v + dx), p.v[1], double(p.v[2].v + dz)]);
  const uuid = new Int32Array(4); randomFillSync(uuid);
  uuid[1] = (uuid[1] & ~0xf000) | 0x4000; uuid[2] = (uuid[2] & 0x3fffffff) | 0x80000000;
  if (get(e, 'UUID')) e.v.UUID = { t: TAG.IntArray, v: uuid };
  for (const [k, t] of Object.entries(e.v)) if (POS_KEYS.has(k) && t.t === TAG.IntArray && t.v.length === 3) { t.v[0] += dx; t.v[2] += dz; }
  for (const [k, d] of [['TileX', dx], ['TileZ', dz]]) if (get(e, k)) e.v[k] = int(num(e, k) + d);
  delete e.v.Brain; // ricordi con posizioni assolute (letto, lavoro): il gioco li ricrea
  for (const q of val(e, 'Passengers', [])) moveEntity(q, dx, dz);
}

export function pasteChunks(tx, dim, clip, cx, cz) {
  const helper = (slot) => { const r = new Region(''); r.setSlot(0, 0, slot); return r.chunk(0, 0); };
  for (const c of clip.chunks) {
    const x = cx + c.dx, z = cz + c.dz;
    const root = helper(c.slot);
    moveChunk(root, x, z);
    tx.touch(dim, x, z).setChunk(x, z, root);
    if (tx.at(dim, x, z, 'poi').has(x, z)) tx.touch(dim, x, z, 'poi').remove(x, z); // ricostruiti dal gioco
    if (c.ent) {
      const e = helper(c.ent), pos = val(e, 'Position');
      for (const t of val(e, 'Entities', [])) moveEntity(t, (x - pos[0]) * 16, (z - pos[1]) * 16);
      e.v.Position = { t: TAG.IntArray, v: Int32Array.from([x, z]) };
      tx.touch(dim, x, z, 'entities').setChunk(x, z, e);
    } else if (tx.at(dim, x, z, 'entities').has(x, z)) tx.touch(dim, x, z, 'entities').remove(x, z);
  }
  return { chunks: clip.chunks.length };
}

// ------------------------------------------------------------------- blocchi

/** b = { x0, y0, z0, x1, y1, z1 }, estremi compresi. */
export function copyBlocks(world, dim, b) {
  const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, l = b.z1 - b.z0 + 1;
  if (w * h * l > MAX_BLOCKS || w > 32767 || l > 32767) throw new Error('Selezione troppo grande: riduci l’area o l’intervallo di quota');
  const palette = ['minecraft:air'], index = new Map([['minecraft:air', 0]]);
  const data = new Uint16Array(w * h * l), entities = [];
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
  }
  if (!found) throw new Error('Nella selezione non ci sono chunk generati');
  return { kind: 'blocks', w, h, l, palette, data, entities, origin: [b.x0, b.y0, b.z0], dataVersion };
}

const Y_LIMITS = { overworld: [-64, 319], the_nether: [0, 255], the_end: [0, 255] };

export function pasteBlocks(tx, dim, clip, ox, oy, oz, { skipAir = false } = {}) {
  const [minY, maxY] = Y_LIMITS[dim];
  if (oy > maxY || oy + clip.h - 1 < minY) throw new Error(`Quota fuori dal mondo (da ${minY} a ${maxY})`);
  const air = clip.palette.map((k) => AIR.has(k));
  let missing = 0, chunks = 0, blocks = 0;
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
  return { chunks, blocks, missing };
}

/** Svuota un parallelepipedo (il «taglia» per blocchi). */
export function clearBlocks(tx, dim, b) {
  const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, l = b.z1 - b.z0 + 1;
  return pasteBlocks(tx, dim, { w, h, l, palette: ['minecraft:air'], data: new Uint16Array(w * h * l), entities: [] }, b.x0, b.y0, b.z0);
}
