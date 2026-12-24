/* Archivi senza server: .zip (anche oltre 4 GB) e .tar.gz in entrata, .zip in uscita. */
const dec = new TextDecoder(), enc = new TextEncoder();
const view = async (b) => new DataView(await b.arrayBuffer());
const str = (v, o, n) => dec.decode(new Uint8Array(v.buffer, v.byteOffset + o, n));
const big = (v, o) => Number(v.getBigUint64(o, true));

/** [percorso, { blob, size, mtimeMs, z, tag }]: tag distingue due versioni dello stesso file (CRC o data); i dati restano nell'archivio finché non servono. */
export async function openZip(file, tick) {
  const base = Math.max(0, file.size - 65600), t = await view(file.slice(base)); let e = t.byteLength - 22;
  while (e >= 0 && t.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Archivio non leggibile: servono .zip o .tar.gz');
  let n = t.getUint16(e + 10, true), size = t.getUint32(e + 12, true), at = t.getUint32(e + 16, true);
  if ((n === 0xffff || size === 0xffffffff || at === 0xffffffff) && e >= 20 && t.getUint32(e - 20, true) === 0x07064b50) {
    const q = big(t, e - 12), z = await view(file.slice(q, q + 56)); n = big(z, 32); size = big(z, 40); at = big(z, 48);
  }
  const d = await view(file.slice(at, at + size)), out = [];
  for (let o = 0, i = 0; i < n && o + 46 <= d.byteLength; i++) {
    if (d.getUint32(o, true) !== 0x02014b50) throw new Error('Archivio danneggiato');
    const tag = `c${d.getUint32(o + 16, true)}`, flags = d.getUint16(o + 8, true), method = d.getUint16(o + 10, true), ln = d.getUint16(o + 28, true), lx = d.getUint16(o + 30, true), lc = d.getUint16(o + 32, true);
    let cs = d.getUint32(o + 20, true), us = d.getUint32(o + 24, true), lh = d.getUint32(o + 42, true); const name = str(d, o + 46, ln).replace(/\\/g, '/');
    for (let x = o + 46 + ln, end = x + lx; x + 4 <= end;) { const id = d.getUint16(x, true), len = d.getUint16(x + 2, true); if (id === 1) { let k = x + 4; if (us === 0xffffffff) { us = big(d, k); k += 8; } if (cs === 0xffffffff) { cs = big(d, k); k += 8; } if (lh === 0xffffffff) lh = big(d, k); } x += 4 + len; }
    o += 46 + ln + lx + lc;
    if (name.endsWith('/')) continue;
    if (flags & 1) throw new Error('Archivio protetto da password: aprilo prima sul computer');
    if (method !== 0 && method !== 8) throw new Error('Archivio compresso in un modo non supportato: usa uno .zip normale');
    out.push([name, { lh, cs, size: us, z: method === 8, mtimeMs: 1, tag }]);
  }
  let i = 0; const next = async () => { while (i < out.length) { const f = out[i++][1], h = await view(file.slice(f.lh, f.lh + 30)), a = f.lh + 30 + h.getUint16(26, true) + h.getUint16(28, true); f.blob = file.slice(a, a + f.cs); if (i % 200 === 0) tick?.(i, out.length); } };
  await Promise.all(Array.from({ length: 32 }, next));
  return out;
}

export async function openTar(file, gz) {
  if (gz) { try { file = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).blob(); } catch { throw new Error('Archivio non leggibile: servono .zip o .tar.gz'); } }
  const out = []; let long = null;
  for (let o = 0; o + 512 <= file.size;) {
    const v = await view(file.slice(o, o + 512)), s = (a, n) => str(v, a, n).replace(/\0.*$/s, ''); if (!v.getUint8(0)) break;
    if (s(257, 5) !== 'ustar') throw new Error('Archivio non leggibile: servono .zip o .tar.gz');
    const size = v.getUint8(124) & 128 ? Number(v.getBigUint64(128)) : parseInt(s(124, 12).trim() || '0', 8), type = String.fromCharCode(v.getUint8(156)), body = file.slice(o + 512, o + 512 + size);
    if (type === 'L') long = (await body.text()).replace(/\0.*$/s, '');
    else if (type === 'x') { const t = await body.text(); long = /\d+ path=(.*)\n/.exec(t)?.[1] ?? long; }
    else { if (type === '0' || type === '\0') { const pre = s(345, 155); out.push([(long ?? (pre ? `${pre}/` : '') + s(0, 100)).replace(/^\.\//, ''), { blob: body, size, mtimeMs: 1, tag: `t${s(136, 12).trim()}` }]); } long = null; }
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const CRC = new Uint32Array(1024); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[i] = c; }
for (let i = 0; i < 256; i++) for (let k = 1; k < 4; k++) { const p = CRC[(k - 1) * 256 + i]; CRC[k * 256 + i] = CRC[p & 255] ^ (p >>> 8); }
export function crc32(b) {
  let c = ~0, i = 0; const n = b.length & ~3;
  for (; i < n; i += 4) { c ^= b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24); c = CRC[768 + (c & 255)] ^ CRC[512 + ((c >>> 8) & 255)] ^ CRC[256 + ((c >>> 16) & 255)] ^ CRC[c >>> 24]; }
  for (; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
/** list: [percorso, file]; read(file, percorso) -> byte. I file non toccati restano riferimenti all'originale: niente doppioni in memoria. */
export async function makeZip(list, read, tick) {
  const parts = [], dir = []; let o = 0, done = 0;
  for (const [path, f] of list) {
    const b = read(f, path), name = enc.encode(path), crc = crc32(b), n = b.length; if (n > 0xfffffffe) throw new Error(`File troppo grande per lo .zip: ${path}`);
    const h = new DataView(new ArrayBuffer(30)); [[0, 0x04034b50, 4], [4, 20], [6, 0x0800], [12, 0x21], [14, crc, 4], [18, n, 4], [22, n, 4], [26, name.length]].forEach(([a, v, s]) => (s ? h.setUint32(a, v, true) : h.setUint16(a, v, true)));
    parts.push(h, name, f.z ? new Blob([b]) : f.blob);
    const far = o >= 0xffffffff, c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 45], [6, 20], [8, 0x0800], [14, 0x21], [16, crc, 4], [20, n, 4], [24, n, 4], [28, name.length], [30, far ? 12 : 0], [42, far ? 0xffffffff : o, 4]].forEach(([a, v, s]) => (s ? c.setUint32(a, v, true) : c.setUint16(a, v, true)));
    dir.push(c, name); if (far) { const x = new DataView(new ArrayBuffer(12)); x.setUint16(0, 1, true); x.setUint16(2, 8, true); x.setBigUint64(4, BigInt(o), true); dir.push(x); }
    o += 30 + name.length + n; if (++done % 10 === 0) { tick?.(o); await new Promise((y) => setTimeout(y)); }
  }
  const at = o, size = dir.reduce((n, x) => n + x.byteLength, 0), z = new DataView(new ArrayBuffer(98)), N = BigInt(list.length);
  z.setUint32(0, 0x06064b50, true); z.setBigUint64(4, 44n, true); z.setUint16(12, 45, true); z.setUint16(14, 45, true); z.setBigUint64(24, N, true); z.setBigUint64(32, N, true); z.setBigUint64(40, BigInt(size), true); z.setBigUint64(48, BigInt(at), true);
  z.setUint32(56, 0x07064b50, true); z.setBigUint64(64, BigInt(at + size), true); z.setUint32(72, 1, true);
  z.setUint32(76, 0x06054b50, true); const few = Math.min(list.length, 0xffff); z.setUint16(84, few, true); z.setUint16(86, few, true); z.setUint32(88, size, true); z.setUint32(92, Math.min(at, 0xffffffff), true);
  const big64 = at >= 0xffffffff || list.length >= 0xffff;
  return new Blob([...parts, ...dir, big64 ? z : new DataView(z.buffer, 76)], { type: 'application/zip' });
}
