/* I ritagli messi da parte restano in questo browser (IndexedDB): all'avvio tornano nel disco finto. */
import { put as place, files } from './node/fs.js';

const wait = (r) => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
let opened; const db = () => (opened ??= (() => { const r = indexedDB.open('urbe-ritagli', 1); r.onupgradeneeded = () => r.result.createObjectStore('ritagli', { keyPath: 'id' }); return wait(r); })());
const done = (tx) => new Promise((yes, no) => { tx.oncomplete = yes; tx.onabort = tx.onerror = () => no(tx.error); });
/** Senza IndexedDB (alcune navigazioni private) la raccolta è vuota. */
export async function restore(dir) {
  try { for (const { id, list } of await wait((await db()).transaction('ritagli').objectStore('ritagli').getAll())) for (const [name, blob] of list) place(`${dir}/${id}/${name}`, { blob, size: blob.size, mtimeMs: 1 }); } catch { /* niente da riprendere */ }
}
export async function put(id, dir) { const tx = (await db()).transaction('ritagli', 'readwrite'); tx.objectStore('ritagli').put({ id, list: files(`${dir}/${id}`).map(([n, f]) => [n, f.blob]) }); await done(tx); }
export async function remove(id) { try { const tx = (await db()).transaction('ritagli', 'readwrite'); tx.objectStore('ritagli').delete(id); await done(tx); } catch { /* non c'era */ } }
