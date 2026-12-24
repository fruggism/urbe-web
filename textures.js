/*
 * Le texture vengono dal client ufficiale di Minecraft, scaricato dal server di Mojang dal browser
 * di chi usa la pagina: qui non ne è pubblicata nessuna. Servono 2 MB su 40, quindi si chiedono solo
 * quei pezzi e si tengono nella cache del browser.
 */
const LIST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', WANT = /^(assets\/minecraft\/(blockstates|models\/block|textures\/(block|colormap))|data\/minecraft\/worldgen\/biome)\//;
const CACHE = 'urbe-texture-1', json = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };

export async function minecraftJar(say) {
  const file = (blob) => ({ blob, size: blob.size, mtimeMs: 1 }), store = await globalThis.caches?.open(CACHE).catch(() => null);
  let url;
  try { const l = await json(LIST), v = l.versions.find((x) => x.id === l.latest.release); url = (await json(v.url)).downloads.client.url; }
  catch (e) { const k = (await store?.keys())?.[0]; if (!k) throw e; return file(await (await store.match(k)).blob()); } // senza rete: quelle dell'ultima volta
  const hit = await store?.match(url); if (hit) return file(await hit.blob());
  say('Scarico le texture ufficiali di Minecraft, solo la prima volta…');
  const blob = await slim(url);
  try { for (const k of await store.keys()) await store.delete(k); await store.put(url, new Response(blob)); } catch { /* navigazione privata: si riscaricano */ }
  return file(blob);
}

/** Uno .zip con le sole voci utili, preso a pezzi da quello grande. */
async function slim(url) {
  let whole = null;
  const part = async (a, z) => {
    if (whole) return whole.slice(a, z);
    const r = await fetch(url, { headers: { Range: `bytes=${a}-${z - 1}` } }).catch(() => null);
    if (r?.status === 206) return new Uint8Array(await r.arrayBuffer());
    const f = r?.ok ? r : await fetch(url); if (!f.ok) throw new Error('texture'); whole = new Uint8Array(await f.arrayBuffer()); return whole.slice(a, z);
  };
  const size = Number((await fetch(url, { method: 'HEAD' })).headers.get('content-length')) || 0; if (!size) await part(0, 1);
  const total = whole?.length || size, from = Math.max(0, total - 3e6), end = await part(from, total), v = new DataView(end.buffer, end.byteOffset, end.length);
  let e = end.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('zip');
  const at = v.getUint32(e + 16, true), len = v.getUint32(e + 12, true), dir = at >= from ? end.subarray(at - from, at - from + len) : await part(at, at + len), d = new DataView(dir.buffer, dir.byteOffset, dir.length), L = [], dec = new TextDecoder();
  for (let o = 0; o + 46 <= dir.length && d.getUint32(o, true) === 0x02014b50;) {
    const n = d.getUint16(o + 28, true), full = 46 + n + d.getUint16(o + 30, true) + d.getUint16(o + 32, true);
    if (WANT.test(dec.decode(dir.subarray(o + 46, o + 46 + n)))) L.push({ row: dir.slice(o, o + full), at: d.getUint32(o + 42, true), n: 30 + n + 1024 + d.getUint32(o + 20, true) }); // 1024: margine per i campi extra
    o += full;
  }
  L.sort((a, b) => a.at - b.at);
  const spans = []; for (const f of L) { const s = spans.at(-1); if (s && f.at - s.z < 3e5) { s.z = Math.max(s.z, f.at + f.n); s.L.push(f); } else spans.push({ a: f.at, z: f.at + f.n, L: [f] }); }
  const parts = []; let o = 0;
  for (const s of spans) { parts.push(await part(s.a, Math.min(s.z, total))); for (const f of s.L) new DataView(f.row.buffer).setUint32(42, f.at - s.a + o, true); o += parts.at(-1).length; }
  const t = new DataView(new ArrayBuffer(22)), k = L.reduce((n, f) => n + f.row.length, 0);
  t.setUint32(0, 0x06054b50, true); t.setUint16(8, L.length, true); t.setUint16(10, L.length, true); t.setUint32(12, k, true); t.setUint32(16, o, true);
  return new Blob([...parts, ...L.map((f) => f.row), t]);
}
