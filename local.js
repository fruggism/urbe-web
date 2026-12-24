/*
 * Urbe senza server: le richieste che la pagina farebbe al server vanno al motore (engine.js),
 * nello stesso browser. Si carica prima di app.js.
 */
const engine = new Worker(new URL('./engine.js', import.meta.url), { type: 'module' }), wait = new Map(), net = globalThis.fetch.bind(globalThis);
let seq = 0, dirty = false; const keys = new Map();
engine.onmessage = ({ data: { id, result, error, say } }) => { if (say !== undefined) { local.say?.(say); return; } const p = wait.get(id); wait.delete(id); if (error) p?.no(new Error(error)); else p?.yes(result); };
engine.onerror = () => { for (const p of wait.values()) p.no(new Error('Urbe non funziona in questo browser: aggiornalo e ricarica la pagina')); wait.clear(); };
const ask = (call, args, signal) => new Promise((yes, no) => {
  const id = ++seq; wait.set(id, { yes, no }); engine.postMessage({ id, call, args });
  signal?.addEventListener('abort', () => { engine.postMessage({ drop: id }); no(new DOMException('annullato', 'AbortError')); });
});

const MINE = /^\/(api\/|map$|heights$|mesh$|scan$|textures$)/;
globalThis.fetch = async (what, o = {}) => {
  const u = new URL(typeof what === 'string' ? what : what.url, location.origin); if (u.origin !== location.origin || !MINE.test(u.pathname)) return net(what, o);
  const method = o.method || 'GET', body = o.body instanceof Blob ? o.body : o.body ? JSON.parse(o.body) : null;
  try {
    const r = await ask('get', { path: u.pathname, query: u.search, method, body }, o.signal);
    if (r === null) return new Response(null, { status: 404 });
    if (r instanceof Blob) return new Response(r);
    if (u.pathname === '/api/worlds') for (const w of r.worlds) keys.set(w.id, `urbe-nomi:${w.levelName}@${w.spawn.x},${w.spawn.z}`);
    if (method === 'POST' && /\/(paste|undo|replace|prune)$/.test(u.pathname) || body?.cut) dirty = true;
    if (method === 'POST' && u.pathname === '/api/topo') remember(u.searchParams.get('w'), r.features);
    return Response.json(r);
  } catch (e) { if (e.name === 'AbortError') throw e; return Response.json({ error: e.message }, { status: 400 }); }
};
// I nomi dati sulla mappa restano in questo browser anche chiudendo la pagina.
function remember(w, f) { try { localStorage[keys.get(w)] = JSON.stringify(f); } catch { local.say?.('Il browser non ha spazio per ricordare i nomi: scarica il mondo per non perderli'); } }

export const local = globalThis.urbeLocal = {
  say: null,
  open: (files, archive) => ask('open', archive ? { archive } : { list: files.map((f) => [f.path, f.file]), name: files[0].path.split('/')[0] }),
  /** Nomi ricordati per questo mondo, se diversi da quelli che contiene. */
  async names(w) { await fetch('/api/worlds'); const saved = localStorage[keys.get(w)], now = JSON.stringify((await (await fetch(`/api/topo?w=${encodeURIComponent(w)}`)).json()).features); return saved && saved !== now ? { saved: JSON.parse(saved), now: JSON.parse(now) } : null; },
  async zip(w) { const b = await ask('zip', { w }); dirty = false; return b; },
  async schem() { const { name, blob } = await ask('schem'); local.save(blob, `${name}.schem`); },
  save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 600e3); },
};
addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); }); // modifiche non ancora scaricate
