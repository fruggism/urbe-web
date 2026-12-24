/*
 * I disegni già fatti, tenuti nella cache di questo browser: riaprendo lo stesso mondo la mappa è
 * subito pronta. Solo immagini e quote dei file originali, mai i mondi. Senza cache (navigazione
 * privata) Urbe funziona lo stesso.
 */
const NAME = 'urbe-mappe-1', MOST = 2000; // regioni: poi si scartano le più vecchie
const open = () => (globalThis.caches ? caches.open(NAME).catch(() => null) : Promise.resolve(null));
const store = open().then(async (c) => { const k = (await c?.keys()) || []; await Promise.all(k.slice(0, Math.max(0, k.length - MOST)).map((q) => c.delete(q))); return c; }).catch(() => null);
const base = (world) => `/_mappe/${encodeURIComponent(world)}/`, PARTS = [32, 128, 512, 'h'];
const through = (blob, S) => new Response(blob.stream().pipeThrough(new S('gzip'))).blob();

/** Chiave di un file di regione, o null se è stato modificato qui (quelli non si tengono). */
export const keyOf = (world, dim, x, z, f, view) => (f?.origin ? `${base(world)}${dim}/${x}.${z}.${f.size}.${f.origin}${view ? `.${view}` : ''}` : null);
/** Le chiavi pronte di un mondo. */
export async function known(world) { try { const c = await store, b = base(world); return new Set(((await c?.keys()) || []).map((q) => new URL(q.url).pathname).filter((p) => p.startsWith(b))); } catch { return new Set(); } }
export async function load(key) {
  try {
    const r = key && await (await store)?.match(key); if (!r) return null;
    const b = await r.blob(), n = new Uint32Array(await b.slice(0, 16).arrayBuffer()), out = {}; let o = 16;
    PARTS.forEach((p, i) => { out[p] = b.slice(o, o + n[i], p === 'h' ? '' : 'image/png'); o += n[i]; });
    out.h = await through(out.h, DecompressionStream); return out;
  } catch { return null; }
}
export async function save(key, maps) {
  try {
    const c = key && await store; if (!c) return;
    const parts = [maps[32], maps[128], maps[512], await through(maps.h, CompressionStream)];
    await c.put(key, new Response(new Blob([Uint32Array.from(parts, (p) => p.size), ...parts])));
  } catch { /* spazio finito: si ridisegna */ }
}
export async function forget(world) { try { const c = await store; await Promise.all([...await known(world)].map((k) => c.delete(k))); } catch { /* niente da togliere */ } }
