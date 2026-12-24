/*
 * Topografia: nomi di zone, vie, palazzi e luoghi. Di norma in urbe-topografia.json dentro il
 * mondo; con --topografia in una cartella a parte (TopoStore), abbinata ai mondi per scelta.
 */
import fs from '../node/fs.js';
import path from '../node/path.js';
import { randomUUID } from '../node/crypto.js';
import { writeAtomic } from './region.js';
import { DIMENSIONS } from './world.js';

const FILE = 'urbe-topografia.json';
export const KINDS = { zona: 3, via: 2, palazzo: 3, luogo: 1 }; // tipo -> punti minimi

function check(f) {
  if (!f || typeof f !== 'object' || !Object.hasOwn(KINDS, f.kind)) throw new Error('Elemento di topografia non valido');
  if (!DIMENSIONS.some((d) => d.id === f.dim)) throw new Error('Dimensione non valida');
  if (!Array.isArray(f.points) || f.points.length < KINDS[f.kind] || f.points.length > 5000
    || !f.points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) throw new Error('Forma non valida');
  return {
    id: String(f.id || randomUUID()), kind: f.kind, dim: f.dim, name: String(f.name || '').slice(0, 200), note: String(f.note || '').slice(0, 5000),
    color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : '#e8b04a', points: f.points,
    ...(f.kind === 'via' ? { width: Math.min(64, Math.max(1, Number(f.width) || 5)) } : {}),
    ...(typeof f.parent === 'string' ? { parent: f.parent } : {}),
  };
}

/** Gerarchia («fa parte di»): via i genitori inesistenti, di un'altra dimensione o che chiudono un cerchio. */
function links(list) {
  const by = new Map(list.map((f) => [f.id, f]));
  for (const f of list) if (f.parent !== undefined && by.get(f.parent)?.dim !== f.dim) delete f.parent;
  for (const f of list) {
    const seen = new Set();
    for (let p = by.get(f.parent); p && !seen.has(p); p = by.get(p.parent)) { if (p === f) { delete f.parent; break; } seen.add(p); }
  }
  return list;
}

/** Annotazioni della prima versione di Urbe (urbe-annotazioni.json). */
export function fromOldUrbe(old) {
  const out = [];
  for (const [d, v] of Object.entries(old.dimensions || {})) {
    const dim = { nether: 'the_nether', end: 'the_end' }[d] || d;
    const add = (kind, a, points) => { try { out.push(check({ ...a, kind, dim, points })); } catch { /* forma incompleta */ } };
    const xz = (p) => (p.length > 2 ? [p[0], p[2]] : [p[0], p[1]]);
    for (const a of [...(v.zones || []), ...(v.districts || [])]) add('zona', a, (a.polygon || []).map(xz));
    for (const a of [...(v.roads || []), ...(v.lines || [])]) add('via', a, (a.points || []).map(xz));
    for (const a of v.buildings || []) add('palazzo', a, (a.polygon || []).map(xz));
    for (const a of [...(v.places || []), ...(v.stations || [])]) add('luogo', a, [[a.x, a.z]]);
  }
  return out;
}

export function loadTopo(root) {
  const file = path.join(root, FILE);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file)).features;
  try { return fromOldUrbe(JSON.parse(fs.readFileSync(path.join(root, 'urbe-annotazioni.json')))); } catch { return []; }
}

export function saveTopo(root, features) {
  return write(path.join(root, FILE), features);
}

function write(file, features) {
  if (!Array.isArray(features) || features.length > 20000) throw new Error('Topografia non valida');
  const clean = links(features.map(check));
  writeAtomic(file, JSON.stringify({ format: 'urbe/topografia', version: 1, features: clean }, null, 1));
  return clean;
}

/**
 * Topografie come file <nome>.json in una cartella, separate dai mondi. abbinamenti.json dice
 * quale usa ogni mondo; più mondi possono usare la stessa. I mondi non vengono mai scritti.
 */
export class TopoStore {
  constructor(dir) { this.dir = dir; this.links = path.join(dir, 'abbinamenti.json'); fs.mkdirSync(dir, { recursive: true }); }
  names() { return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json') && !f.startsWith('.') && f !== 'abbinamenti.json').map((f) => f.slice(0, -5).normalize('NFC')).sort((a, b) => a.localeCompare(b, 'it', { numeric: true })); }
  /** Un file illeggibile è un errore da dire: ripartire da vuoto cancellerebbe gli abbinamenti. */
  pairs() {
    if (!fs.existsSync(this.links)) return {};
    try { return JSON.parse(fs.readFileSync(this.links)); } catch { throw new Error('abbinamenti.json non è leggibile: correggilo o spostalo'); }
  }
  pair(key, name) { const p = this.pairs(); if (name === undefined) delete p[key]; else p[key] = name; writeAtomic(this.links, JSON.stringify(p, null, 1)); }
  file(name) { return path.join(this.dir, `${name}.json`); }
  /** Il nome esatto di una topografia esistente. */
  known(name) { const n = String(name).normalize('NFC'); if (!this.names().includes(n)) throw new Error('Topografia non trovata'); return n; }
  same(a, b) { return a.toLowerCase() === b.toLowerCase(); } // il disco del Mac non distingue le maiuscole
  clean(name) {
    const n = String(name ?? '').normalize('NFC').trim();
    if (!n || n.length > 80 || /[/\\:\0]/.test(n) || n.startsWith('.') || this.same(n, 'abbinamenti')) throw new Error('Nome non valido: evita / \\ : e il punto iniziale');
    return n;
  }
  create(name, features = []) {
    const n = this.clean(name); if (this.names().some((x) => this.same(x, n))) throw new Error(`Esiste già una topografia «${n}»`);
    write(this.file(n), features); return n;
  }
  /** Come create, ma se il nome è occupato aggiunge un numero. */
  fresh(name, features) {
    const b = String(name).replace(/[/\\:\0]/g, '-').replace(/^\.+/, '').trim().slice(0, 70) || 'Topografia'; let n = b;
    for (let i = 2; this.same(n, 'abbinamenti') || this.names().some((x) => this.same(x, n)); i++) n = `${b} ${i}`;
    return this.create(n, features);
  }
  rename(from, to) {
    const a = this.known(from), b = this.clean(to); if (a === b) return b;
    if (this.names().some((x) => x !== a && this.same(x, b))) throw new Error(`Esiste già una topografia «${b}»`);
    fs.renameSync(this.file(a), this.file(b));
    const p = this.pairs(); for (const k of Object.keys(p)) if (p[k] === a) p[k] = b;
    writeAtomic(this.links, JSON.stringify(p, null, 1)); return b;
  }
  /** Topografia abbinata al mondo. La prima volta riprende i nomi eventualmente salvati nel mondo. */
  load(key, name, root) {
    const p = this.pairs(), sets = this.names(); let set = p[key] ?? null;
    if (!Object.hasOwn(p, key)) { const old = loadTopo(root); if (old.length) { set = this.fresh(name, old); this.pair(key, set); sets.push(set); } }
    if (set && !sets.includes(set)) set = null; // file tolto a mano dalla cartella
    return { set, sets, features: set ? this.read(set) : [] };
  }
  read(name) {
    let f; try { f = JSON.parse(fs.readFileSync(this.file(name))).features; } catch { /* sotto */ }
    if (!Array.isArray(f)) throw new Error(`La topografia «${name}» non è leggibile`); return f;
  }
  /** set: la topografia che si stava modificando; senza, ne nasce una col nome del mondo. */
  save(key, name, set, features) {
    if (set) return { set, features: write(this.file(this.known(set)), features) };
    set = this.fresh(name, features); this.pair(key, set); return { set, features: this.read(set) };
  }
}
