/* Lavori pesanti: mappe di regione e blocchi 3D. Ce n'è uno per processore, ognuno con il suo disco finto. */
import { put, rmSync } from './node/fs.js';
import { Region } from './server/region.js';
import { renderRegion, encodePng, shrink } from './server/render.js';
import { meshTile } from './server/mesh.js';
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
  cache.set(key, r); if (cache.size > 4) cache.delete(cache.keys().next().value);
  return r;
}
const png = (px, n) => new Blob([encodePng(px, n, n)], { type: 'image/png' });
const jobs = {
  jar({ file }) { if (file) put(`${BASE}/risorse/minecraft.jar`, file); return true; },
  textures() { const a = assets(BASE), h = new Uint32Array(4); h[0] = a.tile; h[1] = a.mean.length; return new Blob([h, a.pixels]); },
  region({ dir, rx, rz, mode }) {
    const { rgba, real, heights } = renderRegion(region(dir, rx, rz), mode, assets(BASE));
    return { 512: png(rgba, 512), 128: png(shrink(rgba, 512, 4), 128), 32: png(shrink(rgba, 512, 16), 32), t512: png(real, 512), t128: png(shrink(real, 512, 4), 128), h: new Blob([heights]) };
  },
  mesh({ dir, tx, tz, mode }) {
    const get = (cx, cz) => region(dir, cx >> 5, cz >> 5)?.chunk(cx, cz) ?? null;
    return new Blob([meshTile(get, tx, tz, mode, assets(BASE))]);
  },
};
onmessage = ({ data: { id, job, args, files } }) => {
  try { if (files) mount(files); postMessage({ id, result: jobs[job](args) }); } catch (e) { postMessage({ id, error: e.message }); }
};
