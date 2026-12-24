/* La parte di Buffer che serve a Urbe, sopra Uint8Array. */
const views = new WeakMap();
const dv = (b) => { let v = views.get(b); if (!v) views.set(b, v = new DataView(b.buffer, b.byteOffset, b.byteLength)); return v; };
export class Buffer extends Uint8Array {
  static alloc(n) { return new Buffer(n); }
  static allocUnsafe(n) { return new Buffer(n); }
  static from(x, o, n) { if (typeof x === 'string') return Buffer.over(new TextEncoder().encode(x)); if (x instanceof ArrayBuffer) return new Buffer(x, o, n); const b = new Buffer(x.length); b.set(x); return b; }
  /** Stessa memoria, senza copia. */
  static over(u) { return u instanceof Buffer ? u : new Buffer(u.buffer, u.byteOffset, u.byteLength); }
  static concat(list) { const b = new Buffer(list.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of list) { b.set(x, o); o += x.length; } return b; }
  copy(to, at = 0, a = 0, z = this.length) { const s = this.subarray(a, z); to.set(s, at); return s.length; }
  toString(enc = 'utf8', a = 0, z = this.length) { return new TextDecoder(enc === 'latin1' ? 'latin1' : 'utf-8').decode(this.subarray(a, z)); }
  write(s, o = 0, enc = 'utf8') { const b = enc === 'latin1' ? Uint8Array.from(s, (c) => c.charCodeAt(0)) : new TextEncoder().encode(s); this.set(b, o); return b.length; }
  lastIndexOf(x, from) { if (typeof x === 'number') return super.lastIndexOf(x, from ?? this.length - 1); for (let i = this.length - x.length; i >= 0; i--) { let k = 0; while (k < x.length && this[i + k] === x[k]) k++; if (k === x.length) return i; } return -1; }
}
for (const [node, js, le] of [['UInt16BE', 'Uint16'], ['UInt16LE', 'Uint16', 1], ['UInt32BE', 'Uint32'], ['UInt32LE', 'Uint32', 1], ['Int16BE', 'Int16'], ['Int16LE', 'Int16', 1], ['Int32BE', 'Int32'], ['BigInt64BE', 'BigInt64'], ['FloatBE', 'Float32'], ['DoubleBE', 'Float64'], ['UInt8', 'Uint8'], ['Int8', 'Int8']]) {
  const g = `get${js}`, s = `set${js}`, size = Number(js.match(/\d+/)[0]) / 8;
  Buffer.prototype[`read${node}`] = function (o = 0) { return dv(this)[g](o, !!le); };
  Buffer.prototype[`write${node}`] = function (v, o = 0) { dv(this)[s](o, v, !!le); return o + size; };
}
