/* Compressione sincrona nel browser: fflate (MIT) al posto di node:zlib. */
import { gunzipSync as gun, unzlibSync, inflateSync as raw, gzipSync as gz, zlibSync } from './fflate.js';
import { Buffer } from './buffer.js';
const B = (u) => Buffer.over(u);
export const gunzipSync = (b) => B(gun(b)), inflateSync = (b) => B(unzlibSync(b)), inflateRawSync = (b) => B(raw(b));
export const gzipSync = (b, o) => B(gz(b, { level: o?.level ?? 6 })), deflateSync = (b, o) => B(zlibSync(b, { level: o?.level ?? 6 }));
export default { gunzipSync, inflateSync, inflateRawSync, gzipSync, deflateSync };
