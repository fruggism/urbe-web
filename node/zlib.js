/* Compressione sincrona nel browser: fflate (MIT) al posto di node:zlib. */
import { gunzipSync as gun, unzlibSync, inflateSync as raw, gzipSync as gz, zlibSync } from './fflate.js';
import { Buffer } from './buffer.js';
const B = (u) => Buffer.over(u);
export const gunzipSync = (b) => B(gun(b)), inflateSync = (b) => B(unzlibSync(b)), inflateRawSync = (b) => B(raw(b));
export const gzipSync = (b, o) => B(gz(b, { level: o?.level ?? 6 })), deflateSync = (b, o) => B(zlibSync(b, { level: o?.level ?? 6 }));
// Le versioni asincrone usano la compressione nativa del browser, circa tre volte più veloce.
async function pipe(stream, b) {
  const w = stream.writable.getWriter(), r = stream.readable.getReader(), parts = []; let n = 0;
  w.write(b).catch(() => {}); w.close().catch(() => {}); // gli errori arrivano anche dalla lettura
  for (;;) { const { value, done } = await r.read(); if (done) break; parts.push(value); n += value.length; }
  if (parts.length === 1) return B(parts[0]);
  const out = new Uint8Array(n); n = 0; for (const p of parts) { out.set(p, n); n += p.length; } return B(out);
}
const native = (name, sync) => (b, o, cb) => { (globalThis[name] ? pipe(new globalThis[name]('deflate'), b) : Promise.resolve().then(() => sync(b, o))).then((v) => cb(null, v), cb); };
export const inflate = native('DecompressionStream', inflateSync), deflate = native('CompressionStream', deflateSync);
export default { gunzipSync, inflateSync, inflateRawSync, gzipSync, deflateSync, inflate, deflate };
