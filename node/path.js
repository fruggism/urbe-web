/* La parte di node:path che serve a Urbe. */
const norm = (p) => { const abs = p.startsWith('/'), out = []; for (const s of p.split('/')) { if (!s || s === '.') continue; if (s === '..') { if (out.length && out.at(-1) !== '..') out.pop(); else if (!abs) out.push(s); } else out.push(s); } return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.'); };
export const sep = '/', normalize = norm, join = (...a) => norm(a.filter(Boolean).join('/')), resolve = (...a) => { let r = ''; for (const p of a) r = p.startsWith('/') ? p : `${r}/${p}`; return norm(`/${r}`); };
export const dirname = (p) => { const i = p.lastIndexOf('/'); return i < 0 ? '.' : p.slice(0, i) || '/'; }, basename = (p) => p.slice(p.lastIndexOf('/') + 1);
export const relative = (a, b) => { const x = resolve(a), y = resolve(b); return y === x ? '' : y.startsWith(`${x}/`) ? y.slice(x.length + 1) : y; };
export default { sep, normalize, join, resolve, dirname, basename, relative };
