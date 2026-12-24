/*
 * Un disco finto, in memoria, con le funzioni sincrone di node:fs che usa Urbe.
 * I file sono Blob: quelli del mondo puntano all'originale sul computer (non si
 * copiano e non si scrivono mai), quelli modificati sono Blob nuovi.
 * File = { blob, mtimeMs, size, z? }  con z = compresso (deflate) dentro uno .zip.
 */
import { Buffer } from './buffer.js';
import { inflateSync } from './fflate.js';
import path from './path.js';

const root = new Map(); let last = 0;
const now = () => (last = Math.max(Date.now(), last + 1));
const fail = (p) => Object.assign(new Error(`File non trovato: ${p}`), { code: 'ENOENT' });
const node = (p) => { let n = root; for (const s of path.resolve(String(p)).split('/')) { if (!s) continue; n = n instanceof Map ? n.get(s) : undefined; if (!n) return; } return n; };
const need = (p) => { const n = node(p); if (!n) throw fail(p); return n; };
const make = (p) => { let n = root; for (const s of path.resolve(p).split('/')) { if (!s) continue; let c = n.get(s); if (!c) n.set(s, c = new Map()); if (!(c instanceof Map)) throw new Error(`Non è una cartella: ${p}`); n = c; } return n; };
const bytesOf = (blob) => { try { return new FileReaderSync().readAsArrayBuffer(blob); } catch { throw new Error('Non riesco più a leggere un file del mondo: è cambiato o è stato spostato. Riaprilo.'); } };
const stat = (n) => ({ isDirectory: () => n instanceof Map, isFile: () => !(n instanceof Map), size: n.size, mtimeMs: n.mtimeMs, dev: 0 });

/** Mette un file così com'è (creando le cartelle). */
export function put(p, f) { make(path.dirname(p)).set(path.basename(p), f); }
export const entry = (p) => { const n = node(p); return n && !(n instanceof Map) ? n : null; };
/** Tutti i file sotto una cartella: [percorso relativo, file]. */
export function files(p, base = '', out = []) { for (const [k, n] of need(p)) if (n instanceof Map) files(`${p}/${k}`, `${base}${k}/`, out); else out.push([base + k, n]); return out; }

export const existsSync = (p) => !!node(p), statSync = (p) => stat(need(p)), lstatSync = statSync;
export function readFileSync(p) { const n = need(p); if (n instanceof Map) throw new Error(`È una cartella: ${p}`); return readFile(n); }
function readFile(n) { const b = new Uint8Array(bytesOf(n.blob)); return Buffer.over(n.z ? inflateSync(b, { out: new Uint8Array(n.size) }) : b); }
export function writeFileSync(p, data) { const b = new Blob([data]); put(path.resolve(p), { blob: b, size: b.size, mtimeMs: now() }); }
export const mkdirSync = (p) => { make(p); };
export function readdirSync(p, o) { const n = need(p); if (!(n instanceof Map)) throw new Error(`Non è una cartella: ${p}`); if (o?.recursive) return files(p).map(([f]) => f); return o?.withFileTypes ? [...n].map(([name, c]) => ({ name, ...stat(c), isSymbolicLink: () => false })) : [...n.keys()]; }
export function rmSync(p, o) { if (!node(p)) { if (o?.force) return; throw fail(p); } node(path.dirname(path.resolve(p))).delete(path.basename(path.resolve(p))); }
export const unlinkSync = (p) => rmSync(p);
export function renameSync(a, b) { const n = need(a); rmSync(a); put(path.resolve(b), n); }
export function copyFileSync(a, b) { put(path.resolve(b), { ...need(a), mtimeMs: now() }); }
export function utimesSync(p) { need(p).mtimeMs = now(); }
export const openSync = (p) => need(p), fstatSync = (n) => stat(n), closeSync = () => {};
export function readSync(n, b, o, len, pos) { const u = n.z ? readFile(n).subarray(pos, pos + len) : new Uint8Array(bytesOf(n.blob.slice(pos, pos + len))); b.set(u, o); return u.length; }
export const constants = { COPYFILE_FICLONE: 0 };
export default { existsSync, statSync, lstatSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, unlinkSync, renameSync, copyFileSync, utimesSync, openSync, fstatSync, closeSync, readSync, constants };
