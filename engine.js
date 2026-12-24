/*
 * Il motore di Urbe dentro il browser: fa ciò che nella versione del Tecnonucleo fa il server.
 * I mondi stanno in un disco finto (node/fs.js) che punta ai file sul computer; nulla va in rete.
 */
import fs, { put, entry, files } from './node/fs.js';
import { World, dimMode } from './server/world.js';
import { Transaction, copyChunks, deleteChunks, pasteChunks, copyBlocks, pasteBlocks, clearBlocks, undo, undoList } from './server/edit.js';
import { readSchem, writeSchem } from './server/schem.js';
import { loadTopo, saveTopo } from './server/topo.js';
import { openZip, openTar, makeZip } from './archive.js';
import { minecraftJar } from './textures.js';

const SKIP = /(^|\/)(session\.lock|\.DS_Store|__MACOSX|gc-logs|logs|\.git)(\/|$)/;
const root = (id) => `/mondi/${id}`, undoDir = (id) => `/annulla/${id}`, say = (text) => postMessage({ say: text });
const mb = (n) => Math.round(n / 1e6).toLocaleString('it-IT');
fs.mkdirSync('/mondi');

// ------------------------------------------------------------------ lavori
const queue = [], wait = new Map(); let seq = 0;
const pool = Array.from({ length: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)) }, () => {
  const w = new Worker(new URL('./job.js', import.meta.url), { type: 'module' }); w.busy = null;
  w.onmessage = ({ data: { id, result, error } }) => { const t = wait.get(id); wait.delete(id); w.busy = null; if (error) t.no(new Error(error)); else t.yes(result); next(); };
  w.onerror = (e) => { const t = wait.get(w.busy); wait.delete(w.busy); w.busy = null; t?.no(new Error(e.message || 'Lavoro interrotto')); next(); };
  return w;
});
function give(w, t) { w.busy = ++seq; wait.set(w.busy, t); w.postMessage({ id: w.busy, job: t.job, args: t.args, files: t.files }); }
function next() { for (const w of pool) if (w.busy === null && queue.length) give(w, queue.pop()); } // prima le richieste più recenti
const run = (job, args, files, key) => new Promise((yes, no) => { queue.push({ job, args, files, key, yes, no }); next(); });

// Le texture ufficiali, una volta sola; senza rete la mappa usa un colore per blocco.
const ready = (async () => {
  let file = null; try { file = await minecraftJar(say); } catch { say('Non riesco a scaricare le texture di Minecraft: uso colori semplici'); }
  await Promise.all(pool.map((w) => new Promise((yes, no) => give(w, { job: 'jar', args: { file }, yes, no }))));
})();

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
  for (const [p, f] of list) if (p.startsWith(pre) && p.length > pre.length) put(`${root(id)}/${p.slice(pre.length)}`, f);
  if (!world(id).dimensions().length) { fs.rmSync(root(id)); throw new Error('Il salvataggio non contiene file di regione (.mca)'); }
  return id;
}

const maps = new Map(); // disegni già fatti: percorso|data -> promessa
function drawn(q) {
  const w = world(q.get('w')), d = q.get('d'), x = Number(q.get('x')) | 0, z = Number(q.get('z')) | 0, p = w.regionFile(d, x, z), f = entry(p); if (!f) return null;
  const old = maps.get(p); if (old?.at === f.mtimeMs) return old.job;
  const job = ready.then(() => run('region', { dir: w.dir(d), rx: x, rz: z, mode: dimMode(d) }, near(w.dir(d), [[x, z]])));
  maps.set(p, { at: f.mtimeMs, job }); job.catch(() => maps.delete(p)); return job;
}

let clip = null;
const clipInfo = () => clip && { name: clip.name, kind: clip.kind, w: clip.w, l: clip.l, h: clip.h ?? null, origin: clip.origin, dataVersion: clip.dataVersion, count: clip.kind === 'chunks' ? clip.chunks.length : clip.data.length };
const ints = (o, keys) => Object.fromEntries(keys.map((k) => { const v = o?.[k]; if (!Number.isInteger(v) || Math.abs(v) > 30_000_000) throw new Error(`Coordinata non valida: ${k}`); return [k, v]; }));
const area = (o, keys) => { const r = ints(o, keys); if (r.x1 < r.x0 || r.z1 < r.z0 || r.y1 < r.y0) throw new Error('Selezione non valida'); return r; };

const api = {
  'GET worlds': () => ({ worlds: fs.readdirSync('/mondi').map(info), removed: null, browse: false }),
  'GET world': (q) => ({ world: info(q.get('w')) }),
  'GET regions': (q) => ({ regions: world(q.get('w')).regions(q.get('d')).map((r) => [r.rx, r.rz, r.mtime]) }),
  'GET clip': () => ({ clip: clipInfo() }),
  'GET undo': (q) => ({ list: undoList(undoDir(q.get('w'))).map(({ id, label, at }) => ({ id, label, at })) }),
  'GET topo': (q) => ({ features: loadTopo(world(q.get('w')).root) }),
  'POST topo': (q, b) => ({ features: saveTopo(world(q.get('w')).root, b.features) }),
  'POST remove': (q, b) => { world(b.w); fs.rmSync(root(b.w)); fs.rmSync(undoDir(b.w), { force: true }); for (const k of maps.keys()) if (k.startsWith(`${root(b.w)}/`)) maps.delete(k); return {}; },
  'POST copy': (q, b) => {
    const w = world(b.w), chunks = b.mode === 'chunks', r = area(b.sel, chunks ? ['x0', 'z0', 'x1', 'z1'] : ['x0', 'y0', 'z0', 'x1', 'y1', 'z1']), c = chunks ? copyChunks(w, b.d, r) : copyBlocks(w, b.d, r); let removed;
    if (b.cut) { const tx = new Transaction(w, undoDir(b.w), chunks ? 'Taglia chunk' : 'Taglia blocchi'); removed = chunks ? deleteChunks(tx, b.d, r) : clearBlocks(tx, b.d, r).blocks; tx.commit(); }
    c.name = b.w; clip = c; return { clip: clipInfo(), removed };
  },
  'POST paste': (q, b) => {
    if (!clip) throw new Error('Appunti vuoti'); const w = world(b.w);
    if (w.info.dataVersion && clip.dataVersion > w.info.dataVersion) throw new Error('Il ritaglio viene da una versione di Minecraft più nuova di questo mondo: aggiorna prima il mondo');
    const tx = new Transaction(w, undoDir(b.w), `Incolla da ${clip.name}`), p = ints(b.at, clip.kind === 'chunks' ? ['x', 'z'] : ['x', 'y', 'z']);
    const res = clip.kind === 'chunks' ? pasteChunks(tx, b.d, clip, p.x, p.z) : pasteBlocks(tx, b.d, clip, p.x, p.y, p.z, { skipAir: !!b.skipAir });
    tx.commit(); return { ...res, olderVersion: !!w.info.dataVersion && clip.dataVersion < w.info.dataVersion };
  },
  'POST undo': (q, b) => ({ undone: undo(world(b.w), undoDir(b.w)).label }),
  'POST schem': async (q, b) => { clip = { kind: 'blocks', ...readSchem(new Uint8Array(await b.arrayBuffer())) }; clip.name = (q.get('name') || 'schematic').slice(0, 100); return { clip: clipInfo() }; },
};

const calls = {
  async open({ list, archive, name }) {
    if (archive) {
      say(`Apro ${archive.name}…`); name = archive.name.replace(/\.(zip|tar\.gz|tgz|tar)$/i, '');
      list = /\.zip$/i.test(archive.name) ? await openZip(archive, (a, b) => say(`Apro ${archive.name}: ${a} di ${b} file`)) : await openTar(archive, !/\.tar$/i.test(archive.name));
    } else list = list.map(([p, f]) => [p, { blob: f, size: f.size, mtimeMs: f.lastModified || 1 }]);
    return adopt(list, name);
  },
  async zip({ w }) { world(w); return makeZip(files(root(w)).map(([p, f]) => [`${w}/${p}`, f]), (f, p) => fs.readFileSync(`/mondi/${p}`), (n) => say(`Preparo lo .zip: ${mb(n)} MB`)); },
  schem() { if (clip?.kind !== 'blocks') throw new Error('Per salvare uno schematic copia prima una selezione a blocchi'); return { name: clip.name, blob: new Blob([writeSchem(clip, clip.name)]) }; },
  async get({ path, query, method, body, key }) {
    const q = new URLSearchParams(query);
    if (path === '/textures') { await ready; return run('textures', {}); }
    if (path === '/map') return (await drawn(q))?.[q.get('s') || 512] ?? null;
    if (path === '/heights') return (await drawn(q))?.h ?? null;
    if (path === '/mesh') {
      const w = world(q.get('w')), d = q.get('d'), dir = w.dir(d), tx = Number(q.get('x')) | 0, tz = Number(q.get('z')) | 0, R = new Map();
      for (const x of [tx * 4 - 1, tx * 4 + 4]) for (const z of [tz * 4 - 1, tz * 4 + 4]) R.set(`${x >> 5},${z >> 5}`, [x >> 5, z >> 5]);
      await ready; return run('mesh', { dir, tx, tz, mode: dimMode(d) }, near(dir, [...R.values()]), key);
    }
    const fn = api[`${method} ${path.slice(5)}`]; if (!fn) throw new Error('Non trovato'); return fn(q, body);
  },
};
onmessage = async ({ data: { id, call, args, drop } }) => {
  if (drop) { const i = queue.findIndex((t) => t.key === drop); if (i >= 0) queue.splice(i, 1)[0].no(new Error('annullato')); return; }
  try { postMessage({ id, result: await calls[call]({ ...args, key: id }) }); } catch (e) { postMessage({ id, error: e.message }); }
};
