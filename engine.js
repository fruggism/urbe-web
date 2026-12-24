/*
 * Il motore di Urbe dentro il browser: fa ciò che nella versione del Tecnonucleo fa il server.
 * I mondi stanno in un disco finto (node/fs.js) che punta ai file sul computer; nulla va in rete.
 */
import fs, { put, entry, files } from './node/fs.js';
import { World, dimMode } from './server/world.js';
import { Transaction, copyChunks, deleteChunks, pasteChunks, copyBlocks, pasteBlocks, clearBlocks, countBlocks, replaceBlocks, pruneChunks, undo, undoList } from './server/edit.js';
import { readSchem, writeSchem } from './server/schem.js';
import { Shelf, dropClip } from './server/shelf.js';
import { TURNS, turnClip } from './server/turn.js';
import { viewOf } from './server/styles.js';
import * as shelfdb from './shelfdb.js';
import { loadTopo, saveTopo } from './server/topo.js';
import { openZip, openTar, makeZip } from './archive.js';
import { minecraftJar } from './textures.js';
import { keyOf, known, load, save, forget } from './maps.js';

const SKIP = /(^|\/)(session\.lock|\.DS_Store|__MACOSX|gc-logs|logs|\.git)(\/|$)/;
const root = (id) => `/mondi/${id}`, undoDir = (id) => `/annulla/${id}`, say = (text) => postMessage({ say: text });
const mb = (n) => Math.round(n / 1e6).toLocaleString('it-IT');
fs.mkdirSync('/mondi');

// ------------------------------------------------------------------ lavori
const queue = [], wait = new Map(); let seq = 0;
const pool = Array.from({ length: Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) }, () => {
  const w = new Worker(new URL('./job.js', import.meta.url), { type: 'module' }); w.busy = null;
  w.onmessage = ({ data: { id, result, error } }) => { const t = wait.get(id); wait.delete(id); w.busy = null; if (error) t.no(new Error(error)); else t.yes(result); next(); };
  w.onerror = (e) => { const t = wait.get(w.busy); wait.delete(w.busy); w.busy = null; t?.no(new Error(e.message || 'Lavoro interrotto')); next(); };
  return w;
});
function give(w, t) { w.busy = ++seq; wait.set(w.busy, t); w.postMessage({ id: w.busy, job: t.job, args: t.args, files: t.files }); }
/** Prima le anteprime, poi le richieste più recenti, per ultime le ricerche. */
function next() { for (const w of pool) if (w.busy === null && queue.length) { let i = queue.findIndex((t) => t.job === 'preview'); if (i < 0) i = queue.findLastIndex((t) => t.job !== 'scan'); give(w, queue.splice(i < 0 ? 0 : i, 1)[0]); } }
const run = (job, args, files, key) => new Promise((yes, no) => { queue.push({ job, args, files, key, yes, no }); next(); });

// Le texture ufficiali servono solo al 3D: si scaricano intanto, e la mappa in 2D non le aspetta.
// Senza rete il 3D usa un colore per blocco.
const ready = (async () => {
  let file = null; try { file = await minecraftJar(say); } catch { say('Non riesco a scaricare le texture di Minecraft: uso colori semplici'); }
  return file;
})();
const heavy = async (job, args, files = [], key) => { const jar = await ready; return run(job, { ...args, jar }, files, key); };

/** I file di regione che servono a un lavoro, con gli eventuali chunk giganti (.mcc). */
function near(dir, list) {
  const out = []; const extra = fs.readdirSync(dir).filter((n) => n.endsWith('.mcc'));
  for (const [x, z] of list) {
    const p = `${dir}/r.${x}.${z}.mca`, f = entry(p); if (!f) continue; out.push([p, f]);
    for (const n of extra) { const [, cx, cz] = n.split('.').map(Number); if (cx >> 5 === x && cz >> 5 === z) out.push([`${dir}/${n}`, entry(`${dir}/${n}`)]); }
  }
  return out;
}

// ------------------------------------------------------------------- mondi
const world = (id) => { if (typeof id !== 'string' || !id || !fs.existsSync(`${root(id)}/level.dat`)) throw new Error('Mondo non trovato'); return new World(root(id)); };
const info = (id) => { const w = world(id); return { id, name: id, linked: false, active: false, ...w.info, dimensions: w.dimensions() }; };
function adopt(list, name) {
  list = list.filter(([p]) => !SKIP.test(p) && !p.split('/').includes('..'));
  const dat = list.map(([p]) => p).filter((p) => /(^|\/)level\.dat$/.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (!dat) throw new Error('Non trovo level.dat: scegli la cartella di un salvataggio di Minecraft Java');
  const pre = dat.slice(0, -'level.dat'.length), clean = String(name || 'mondo').replace(/[/\\\0:]/g, '-').replace(/^\.+/, '').trim().slice(0, 80) || 'mondo';
  let id = clean; for (let i = 2; fs.existsSync(root(id)); i++) id = `${clean} ${i}`;
  for (const [p, f] of list) if (p.startsWith(pre) && p.length > pre.length) put(`${root(id)}/${p.slice(pre.length)}`, { ...f, origin: f.tag ?? `d${f.mtimeMs}` });
  if (!world(id).dimensions().length) { fs.rmSync(root(id)); throw new Error('Il salvataggio non contiene file di regione (.mca)'); }
  return id;
}

const maps = new Map(), reliefs = new Map(); // disegni già fatti: percorso|data -> promessa
function drawn(q, all = maps) {
  const w = world(q.get('w')), d = q.get('d'), x = Number(q.get('x')) | 0, z = Number(q.get('z')) | 0, p = w.regionFile(d, x, z), f = entry(p); if (!f) return null;
  const old = all.get(p); if (old?.at === f.mtimeMs) return old.job;
  const args = { dir: w.dir(d), rx: x, rz: z, mode: dimMode(d) }, from = () => near(args.dir, [[x, z]]);
  const flat = async () => { const k = keyOf(q.get('w'), d, x, z, f), hit = await load(k); if (hit) return hit; const m = await run('region', args, from()); save(k, m); return m; };
  const job = all === maps ? flat() : heavy('relief', args, from());
  all.set(p, { at: f.mtimeMs, job }); job.catch(() => all.delete(p)); return job;
}
/** Carta, rilievo (tenuti anche nella cache del browser) o quota (solo le ultime, in memoria). */
const views = new Map();
function drawnView(q, view) {
  const w = world(q.get('w')), d = q.get('d'), v = q.get('v'), x = Number(q.get('x')) | 0, z = Number(q.get('z')) | 0, p = w.regionFile(d, x, z), f = entry(p); if (!f) return null;
  const k = `${p}|${f.mtimeMs}|${v}`; let job = views.get(k); views.delete(k);
  if (!job) {
    job = (async () => {
      const key = view.style && keyOf(q.get('w'), d, x, z, f, v), hit = key && await load(key); if (hit) return hit;
      const m = await run('view', { dir: w.dir(d), rx: x, rz: z, mode: dimMode(d), dim: d, view: v }, near(w.dir(d), [[x, z]])); if (key) save(key, m); return m;
    })();
    job.catch(() => views.delete(k));
  }
  views.set(k, job); if (views.size > 400) views.delete(views.keys().next().value); return job;
}
function preview(q) {
  const w = world(q.get('w')), d = q.get('d'), x = Number(q.get('x')) | 0, z = Number(q.get('z')) | 0, f = entry(w.regionFile(d, x, z));
  return f ? run('preview', { dir: w.dir(d), rx: x, rz: z, mode: dimMode(d) }, [[w.regionFile(d, x, z), f]]) : null;
}

// Una modifica alla volta: durante un incolla lungo la mappa risponde, ma il mondo non va toccato da altri.
let editing = false;
const free = () => { if (editing) throw new Error('È in corso un’altra copia o modifica: aspetta che finisca'); };
const change = async (fn) => { free(); editing = true; try { return await fn((what) => (a, b) => b > 1 && say(`${what}: ${Math.round(a / b * 100)}%`)); } finally { editing = false; } };

let clip = null, clips = 0;
const take = (c) => { if (clip !== c && clip?.store !== c.store) dropClip(clip); clip = c; return { clip: clipInfo() }; }; // libera il ritaglio di prima
const shelf = new Shelf('/ritagli'), shelved = shelfdb.restore('/ritagli');
const clipInfo = () => clip && { name: clip.name, kind: clip.kind, w: clip.w, l: clip.l, h: clip.h ?? null, origin: clip.origin, dataVersion: clip.dataVersion, count: clip.kind === 'chunks' ? clip.chunks.length : clip.data.length, mobs: clip.mobs?.length || 0 };
const ints = (o, keys) => Object.fromEntries(keys.map((k) => { const v = o?.[k]; if (!Number.isInteger(v) || Math.abs(v) > 30_000_000) throw new Error(`Coordinata non valida: ${k}`); return [k, v]; }));
const area = (o, keys) => { const r = ints(o, keys); if (r.x1 < r.x0 || r.z1 < r.z0 || r.y1 < r.y0) throw new Error('Selezione non valida'); return r; };

const BOX = ['x0', 'y0', 'z0', 'x1', 'y1', 'z1'];
const api = {
  'GET worlds': () => ({ worlds: fs.readdirSync('/mondi').map(info), removed: null, browse: false }),
  'GET world': (q) => ({ world: info(q.get('w')) }),
  /** [x, z, data, già disegnata]: per le altre la pagina chiede prima un'anteprima. */
  'GET regions': async (q) => {
    const id = q.get('w'), w = world(id), d = q.get('d'), have = await known(id);
    return { regions: w.regions(d).map((r) => { const p = w.regionFile(d, r.rx, r.rz); return [r.rx, r.rz, r.mtime, maps.get(p)?.at === r.mtime || have.has(keyOf(id, d, r.rx, r.rz, entry(p))) ? 1 : 0]; }) };
  },
  'GET points': (q) => world(q.get('w')).points(),
  'GET clips': async () => { await shelved; return { clips: shelf.list() }; },
  'POST clip-save': async (q, b) => { if (!clip) throw new Error('Appunti vuoti'); free(); await shelved; const s = shelf.save(clip, b.name, b.thumb); try { await shelfdb.put(s.id, '/ritagli'); } catch { shelf.remove(s.id); throw new Error('Il browser non ha spazio, o non permette di conservare dati: salva il ritaglio come .schem'); } return { saved: s }; },
  'POST clip-load': async (q, b) => { free(); await shelved; return take(shelf.load(b.id)); },
  'POST clip-remove': async (q, b) => { free(); await shelved; const d = shelf.at(b.id); await shelfdb.remove(b.id); if (clip?.store?.dir === d) clip = null; shelf.remove(b.id); return { clip: clipInfo() }; },
  'POST clip-turn': (q, b) => { if (!clip) throw new Error('Appunti vuoti'); if (!Object.hasOwn(TURNS, b.how)) throw new Error('Rotazione sconosciuta'); free(); return take(turnClip(clip, TURNS[b.how])); },
  'POST blocks': async (q, b) => ({ blocks: await countBlocks(world(b.w), b.d, area(b.sel, BOX), (n, of) => say(`Conto i blocchi: ${Math.round(n / of * 100)}%`)) }),
  'POST replace': (q, b) => change((tick) => new Transaction(world(b.w), undoDir(b.w), 'Sostituisci blocchi').run((tx) => replaceBlocks(tx, b.d, area(b.sel, BOX), String(b.from), String(b.to), tick('Sostituisco')))),
  'POST prune': (q, b) => change((tick) => new Transaction(world(b.w), undoDir(b.w), 'Alleggerisci il mondo').run((tx) => pruneChunks(tx, b.d, b.list, tick('Tolgo')))),
  'GET clip': () => ({ clip: clipInfo() }),
  'GET undo': (q) => ({ list: undoList(undoDir(q.get('w'))).map(({ id, label, at }) => ({ id, label, at })) }),
  'GET topo': (q) => ({ features: loadTopo(world(q.get('w')).root) }),
  'POST topo': (q, b) => ({ features: saveTopo(world(q.get('w')).root, b.features) }),
  'POST remove': (q, b) => { world(b.w); free(); forget(b.w); fs.rmSync(root(b.w)); fs.rmSync(undoDir(b.w), { force: true }); for (const m of [maps, reliefs, views]) for (const k of m.keys()) if (k.startsWith(`${root(b.w)}/`)) m.delete(k); return {}; },
  'POST copy': (q, b) => change(async (tick) => {
    const w = world(b.w), chunks = b.mode === 'chunks', r = area(b.sel, chunks ? ['x0', 'z0', 'x1', 'z1'] : ['x0', 'y0', 'z0', 'x1', 'y1', 'z1']); let removed;
    const dir = `/appunti/${++clips}`, c = chunks ? await copyChunks(w, b.d, r, { dir, tick: tick('Copio') }) : copyBlocks(w, b.d, r);
    if (b.cut) removed = await new Transaction(w, undoDir(b.w), chunks ? 'Taglia chunk' : 'Taglia blocchi').run(async (tx) => (chunks ? deleteChunks(tx, b.d, r, tick('Tolgo')) : clearBlocks(tx, b.d, r).blocks));
    c.name = b.w; return { ...take(c), removed };
  }),
  'POST paste': (q, b) => change(async (tick) => {
    if (!clip) throw new Error('Appunti vuoti'); const w = world(b.w);
    if (w.info.dataVersion && clip.dataVersion > w.info.dataVersion) throw new Error('Il ritaglio viene da una versione di Minecraft più nuova di questo mondo: aggiorna prima il mondo');
    const p = ints(b.at, clip.kind === 'chunks' ? ['x', 'z'] : ['x', 'y', 'z']);
    const res = await new Transaction(w, undoDir(b.w), `Incolla da ${clip.name}`).run(async (tx) => (clip.kind === 'chunks' ? pasteChunks(tx, b.d, clip, p.x, p.z, tick('Incollo')) : pasteBlocks(tx, b.d, clip, p.x, p.y, p.z, { skipAir: !!b.skipAir, mobs: b.mobs !== false })));
    return { ...res, olderVersion: !!w.info.dataVersion && clip.dataVersion < w.info.dataVersion };
  }),
  'POST undo': (q, b) => change(async () => ({ undone: undo(world(b.w), undoDir(b.w)).label })),
  'POST schem': async (q, b) => { const s = readSchem(new Uint8Array(await b.arrayBuffer())); free(); return take({ kind: 'blocks', ...s, name: (q.get('name') || 'schematic').slice(0, 100) }); },
};

const calls = {
  async open({ list, archive, name }) {
    if (archive) {
      say(`Apro ${archive.name}…`); name = archive.name.replace(/\.(zip|tar\.gz|tgz|tar)$/i, '');
      list = /\.zip$/i.test(archive.name) ? await openZip(archive, (a, b) => say(`Apro ${archive.name}: ${a} di ${b} file`)) : await openTar(archive, !/\.tar$/i.test(archive.name));
    } else list = list.map(([p, f]) => [p, { blob: f, size: f.size, mtimeMs: f.lastModified || 1 }]);
    return adopt(list, name);
  },
  async zip({ w }) { world(w); free(); return makeZip(files(root(w)).map(([p, f]) => [`${w}/${p}`, f]), (f, p) => fs.readFileSync(`/mondi/${p}`), (n) => say(`Preparo lo .zip: ${mb(n)} MB`)); },
  schem() { if (clip?.kind !== 'blocks') throw new Error('Per salvare uno schematic copia prima una selezione a blocchi'); return { name: clip.name, blob: new Blob([writeSchem(clip, clip.name)]) }; },
  async get({ path, query, method, body, key }) {
    const q = new URLSearchParams(query);
    if (path === '/textures') return heavy('textures', {});
    if (path === '/map') { const s = q.get('s') || '512', v = viewOf(q.get('v')); return s === 'p' ? preview(q) : v ? (await drawnView(q, v))?.[s] ?? null : (await drawn(q, s[0] === 't' ? reliefs : maps))?.[s] ?? null; }
    if (path === '/scan') { const w = world(q.get('w')), dir = w.dir(q.get('d')), x = Number(q.get('x')) | 0, z = Number(q.get('z')) | 0; return run('scan', { dir, rx: x, rz: z, kind: q.get('k'), q: q.get('q') || '' }, near(dir, [[x, z]]), key); }
    if (path === '/heights') return (await drawn(q))?.h ?? null;
    if (path === '/mesh') {
      const w = world(q.get('w')), d = q.get('d'), dir = w.dir(d), tx = Number(q.get('x')) | 0, tz = Number(q.get('z')) | 0, R = new Map();
      for (const x of [tx * 4 - 1, tx * 4 + 4]) for (const z of [tz * 4 - 1, tz * 4 + 4]) R.set(`${x >> 5},${z >> 5}`, [x >> 5, z >> 5]);
      return heavy('mesh', { dir, tx, tz, mode: dimMode(d) }, near(dir, [...R.values()]), key);
    }
    const fn = api[`${method} ${path.slice(5)}`]; if (!fn) throw new Error('Non trovato'); return fn(q, body);
  },
};
onmessage = async ({ data: { id, call, args, drop } }) => {
  if (drop) { const i = queue.findIndex((t) => t.key === drop); if (i >= 0) queue.splice(i, 1)[0].no(new Error('annullato')); return; }
  try { postMessage({ id, result: await calls[call]({ ...args, key: id }) }); } catch (e) { postMessage({ id, error: e.message }); }
};
