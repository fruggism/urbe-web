/* Lavori pesanti: mappe di regione e blocchi 3D. Ce n'è uno per processore, ognuno con il suo disco finto. */
import { put, rmSync } from './node/fs.js';
import { Region, sampleRegion } from './server/region.js';
import { renderRegionAsync, previewRegion, encodePng, shrink } from './server/render.js';
import { meshTile } from './server/mesh.js';
import { renderView, viewOf } from './server/styles.js';
import { scanRegion } from './server/scan.js';
import { assets } from './server/assets.js';

const BASE = '/urbe';
const cache = new Map(); // percorso|data -> Region
let here = new Map();
/** Solo i file che servono a questo lavoro. */
function mount(files) { rmSync('/mondi', { force: true }); here = new Map(files); for (const [p, f] of files) put(p, f); }
function region(dir, rx, rz) {
  const file = `${dir}/r.${rx}.${rz}.mca`, f = here.get(file); if (!f) return null;
  const key = `${file}|${f.mtimeMs}|${f.size}`; let r = cache.get(key);
  if (r) cache.delete(key); else r = new Region(file);
  cache.set(key, r); if (cache.size > 3) cache.delete(cache.keys().next().value);
  return r;
}
/** PNG con il codificatore del browser, molto più rapido di quello in JavaScript (che resta di riserva). */
async function png(px, n) {
  try { const c = new OffscreenCanvas(n, n); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), n, n), 0, 0); return await c.convertToBlob({ type: 'image/png' }); }
  catch { return new Blob([encodePng(px, n, n)], { type: 'image/png' }); }
}
/** I file compressi dentro uno .zip si aprono con la decompressione nativa, quando c'è. */
async function unzip([p, f]) {
  if (!f.z || !globalThis.DecompressionStream || cache.has(`${p}|${f.mtimeMs}|${f.size}`)) return [p, f];
  try { return [p, { ...f, z: false, blob: await new Response(f.blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() }]; } catch { return [p, f]; }
}
const jobs = {
  textures() { const a = assets(BASE), h = new Uint32Array(4); h[0] = a.tile; h[1] = a.mean.length; return new Blob([h, a.pixels]); },
  /** Solo ciò che serve al 2D: non aspetta le texture. */
  async region({ dir, rx, rz, mode }) {
    const { rgba, heights } = await renderRegionAsync(region(dir, rx, rz), mode);
    return { 512: await png(rgba, 512), 128: await png(shrink(rgba, 512, 4), 128), 32: await png(shrink(rgba, 512, 16), 32), h: new Blob([heights]) };
  },
  async view({ dir, rx, rz, mode, dim, view }) { const px = await renderView(region(dir, rx, rz), mode, dim, viewOf(view)); return { 512: await png(px, 512), 128: await png(shrink(px, 512, 4), 128), 32: await png(shrink(px, 512, 16), 32), h: new Blob([]) }; },
  scan({ dir, rx, rz, kind, q }) { return scanRegion(new Region(`${dir}/r.${rx}.${rz}.mca`), kind, q); },
  /** I colori delle texture, per il rilievo in 3D. */
  async relief({ dir, rx, rz, mode }) { const { real } = await renderRegionAsync(region(dir, rx, rz), mode, assets(BASE)); return { t512: await png(real, 512), t128: await png(shrink(real, 512, 4), 128) }; },
  async preview({ dir, rx, rz, mode }) { return png(await previewRegion(sampleRegion(`${dir}/r.${rx}.${rz}.mca`, 4), mode, 4), 32); },
  mesh({ dir, tx, tz, mode }) {
    const get = (cx, cz) => region(dir, cx >> 5, cz >> 5)?.chunk(cx, cz) ?? null;
    return new Blob([meshTile(get, tx, tz, mode, assets(BASE))]);
  },
};
// Il motore dà un lavoro alla volta: il disco finto non cambia mentre se ne aspetta uno.
onmessage = async ({ data: { id, job, args, files } }) => {
  try { if (files) mount(await Promise.all(files.map(unzip))); if (args.jar) put(`${BASE}/risorse/minecraft.jar`, args.jar); postMessage({ id, result: await jobs[job](args) }); } catch (e) { postMessage({ id, error: e.message }); }
};
