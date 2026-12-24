import { Buffer } from '../node/buffer.js';
/*
 * NBT di Minecraft Java: lettura e scrittura senza perdite.
 *
 * Ogni valore è un tag { t, v }:
 *   Byte/Short/Int/Float/Double -> v: number
 *   Long                        -> v: bigint
 *   String                      -> v: string
 *   ByteArray                   -> v: Int8Array
 *   IntArray                    -> v: Int32Array
 *   LongArray                   -> v: BigInt64Array (ordine nativo, letto senza BigInt per elemento)
 *   List                        -> v: tag[], et: tipo degli elementi
 *   Compound                    -> v: { nome: tag } (ordine delle chiavi conservato)
 *
 * Così un chunk letto e riscritto resta identico byte per byte, e chi lo
 * modifica sa sempre di che tipo è ciò che scrive.
 */

import zlib from '../node/zlib.js';

export const TAG = {
  End: 0, Byte: 1, Short: 2, Int: 3, Long: 4, Float: 5, Double: 6,
  ByteArray: 7, String: 8, List: 9, Compound: 10, IntArray: 11, LongArray: 12,
};

const LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const dec = new TextDecoder('utf-8');
const enc = new TextEncoder();

// ---------------------------------------------------------------------------
// Costruttori e accesso
// ---------------------------------------------------------------------------

export const byte = (v) => ({ t: TAG.Byte, v });
export const short = (v) => ({ t: TAG.Short, v });
export const int = (v) => ({ t: TAG.Int, v });
export const long = (v) => ({ t: TAG.Long, v: BigInt(v) });
export const float = (v) => ({ t: TAG.Float, v });
export const double = (v) => ({ t: TAG.Double, v });
export const string = (v) => ({ t: TAG.String, v });
export const intArray = (v) => ({ t: TAG.IntArray, v: Int32Array.from(v) });
export const longArray = (v) => ({ t: TAG.LongArray, v: v instanceof BigInt64Array ? v : BigInt64Array.from(v) });
export const byteArray = (v) => ({ t: TAG.ByteArray, v: Int8Array.from(v) });
export const list = (et, items) => ({ t: TAG.List, et: items.length ? et : (et ?? TAG.End), v: items });
export const compound = (obj = {}) => ({ t: TAG.Compound, v: obj });

/** Figlio di un compound (o undefined). */
export const get = (tag, key) => (tag && tag.t === TAG.Compound ? tag.v[key] : undefined);
/** Valore grezzo di un figlio (o il default). */
export const val = (tag, key, def = undefined) => {
  const c = get(tag, key);
  return c === undefined ? def : c.v;
};
export const num = (tag, key, def = 0) => {
  const c = get(tag, key);
  return c === undefined ? def : Number(c.v);
};

/** Da NBT a JSON leggibile (per debug e per le risposte HTTP). */
export function toPlain(tag) {
  switch (tag.t) {
    case TAG.Compound: {
      const o = {};
      for (const [k, c] of Object.entries(tag.v)) o[k] = toPlain(c);
      return o;
    }
    case TAG.List: return tag.v.map(toPlain);
    case TAG.Long: return tag.v.toString();
    case TAG.ByteArray: case TAG.IntArray: return Array.from(tag.v);
    case TAG.LongArray: return Array.from(tag.v, (x) => x.toString());
    default: return tag.v;
  }
}

/** Copia profonda di un tag. */
export function clone(tag) {
  switch (tag.t) {
    case TAG.Compound: {
      const o = {};
      for (const [k, c] of Object.entries(tag.v)) o[k] = clone(c);
      return { t: tag.t, v: o };
    }
    case TAG.List: return { t: tag.t, et: tag.et, v: tag.v.map(clone) };
    case TAG.ByteArray: return { t: tag.t, v: tag.v.slice() };
    case TAG.IntArray: return { t: tag.t, v: tag.v.slice() };
    case TAG.LongArray: return { t: tag.t, v: tag.v.slice() };
    default: return { t: tag.t, v: tag.v };
  }
}

// ---------------------------------------------------------------------------
// Lettura
// ---------------------------------------------------------------------------

const FIXED = [0, 1, 2, 4, 8, 4, 8]; // byte dei tipi a misura fissa

export class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.o = 0;
  }
  u8() { return this.b[this.o++]; }
  str() {
    const n = this.dv.getUint16(this.o); this.o += 2;
    const b = this.b, o = this.o; this.o += n;
    if (n > 40) return dec.decode(b.subarray(o, o + n));
    // Quasi tutte le stringhe sono nomi brevi in ASCII: così si evita il costo fisso di TextDecoder.
    let s = ''; for (let i = o; i < o + n; i++) { if (b[i] > 127) return dec.decode(b.subarray(o, o + n)); s += String.fromCharCode(b[i]); }
    return s;
  }
  /** Salta un valore senza costruirlo. */
  skip(t) {
    const dv = this.dv;
    if (t > TAG.End && t <= TAG.Double) { this.o += FIXED[t]; return; }
    switch (t) {
      case TAG.ByteArray: this.o += 4 + dv.getInt32(this.o); return;
      case TAG.String: this.o += 2 + dv.getUint16(this.o); return;
      case TAG.IntArray: this.o += 4 + dv.getInt32(this.o) * 4; return;
      case TAG.LongArray: this.o += 4 + dv.getInt32(this.o) * 8; return;
      case TAG.List: {
        const et = this.u8(), n = dv.getInt32(this.o); this.o += 4;
        if (n > 0 && et > TAG.End && et <= TAG.Double) this.o += n * FIXED[et]; else for (let i = 0; i < n; i++) this.skip(et);
        return;
      }
      case TAG.Compound:
        for (let ct; (ct = this.u8()) !== TAG.End;) { this.o += 2 + dv.getUint16(this.o); this.skip(ct); }
        return;
      default: throw new Error(`Tag NBT sconosciuto ${t} all'offset ${this.o}`);
    }
  }
  /** Chiamata per ogni figlio di un compound: fn(nome, tipo) lo legge e restituisce true, oppure viene saltato. */
  each(fn) { for (let t; (t = this.u8()) !== TAG.End;) { const k = this.str(); if (!fn(k, t)) this.skip(t); } }
  payload(t) {
    const dv = this.dv;
    switch (t) {
      case TAG.Byte: return { t, v: dv.getInt8(this.o++) };
      case TAG.Short: { const v = dv.getInt16(this.o); this.o += 2; return { t, v }; }
      case TAG.Int: { const v = dv.getInt32(this.o); this.o += 4; return { t, v }; }
      case TAG.Long: { const v = dv.getBigInt64(this.o); this.o += 8; return { t, v }; }
      case TAG.Float: { const v = dv.getFloat32(this.o); this.o += 4; return { t, v }; }
      case TAG.Double: { const v = dv.getFloat64(this.o); this.o += 8; return { t, v }; }
      case TAG.ByteArray: {
        const n = dv.getInt32(this.o); this.o += 4;
        const v = new Int8Array(this.b.buffer.slice(this.b.byteOffset + this.o, this.b.byteOffset + this.o + n));
        this.o += n; return { t, v };
      }
      case TAG.String: return { t, v: this.str() };
      case TAG.List: {
        const et = this.u8();
        const n = dv.getInt32(this.o); this.o += 4;
        const v = new Array(Math.max(0, n));
        for (let i = 0; i < n; i++) v[i] = this.payload(et);
        return { t, et, v };
      }
      case TAG.Compound: {
        const v = {};
        for (;;) {
          const ct = this.u8();
          if (ct === TAG.End) break;
          const k = this.str();
          v[k] = this.payload(ct);
        }
        return { t, v };
      }
      case TAG.IntArray: {
        const n = dv.getInt32(this.o); this.o += 4;
        const v = new Int32Array(n);
        for (let i = 0; i < n; i++) v[i] = dv.getInt32(this.o + i * 4);
        this.o += n * 4; return { t, v };
      }
      case TAG.LongArray: {
        const n = dv.getInt32(this.o); this.o += 4;
        const bytes = new Uint8Array(n * 8);
        bytes.set(this.b.subarray(this.o, this.o + n * 8));
        if (LITTLE) swap64(bytes);
        this.o += n * 8;
        return { t, v: new BigInt64Array(bytes.buffer) };
      }
      default: throw new Error(`Tag NBT sconosciuto ${t} all'offset ${this.o}`);
    }
  }
}

function swap64(bytes) {
  for (let i = 0; i < bytes.length; i += 8) {
    let a = bytes[i]; bytes[i] = bytes[i + 7]; bytes[i + 7] = a;
    a = bytes[i + 1]; bytes[i + 1] = bytes[i + 6]; bytes[i + 6] = a;
    a = bytes[i + 2]; bytes[i + 2] = bytes[i + 5]; bytes[i + 5] = a;
    a = bytes[i + 3]; bytes[i + 3] = bytes[i + 4]; bytes[i + 4] = a;
  }
}

/** NBT già decompresso -> { name, tag }. */
export function readRaw(bytes) {
  const r = new Reader(bytes);
  const t = r.u8();
  if (t === TAG.End) return { name: '', tag: compound() };
  const name = r.str();
  return { name, tag: r.payload(t) };
}

/** NBT gzip, zlib o non compresso -> { name, tag }. */
export function read(bytes) {
  return readRaw(decompress(bytes));
}

export function decompress(bytes) {
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return zlib.gunzipSync(bytes);
  if (bytes.length > 2 && bytes[0] === 0x78) return zlib.inflateSync(bytes);
  return bytes;
}

// ---------------------------------------------------------------------------
// Scrittura
// ---------------------------------------------------------------------------

class Writer {
  constructor() { this.buf = Buffer.allocUnsafe(1 << 16); this.o = 0; }
  need(n) {
    if (this.o + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.o + n) cap *= 2;
    const nb = Buffer.allocUnsafe(cap);
    this.buf.copy(nb, 0, 0, this.o);
    this.buf = nb;
  }
  u8(v) { this.need(1); this.buf.writeUInt8(v, this.o); this.o += 1; }
  str(s) {
    const b = enc.encode(s);
    if (b.length > 0xffff) throw new Error('Stringa NBT troppo lunga');
    this.need(2 + b.length);
    this.buf.writeUInt16BE(b.length, this.o); this.o += 2;
    this.buf.set(b, this.o); this.o += b.length;
  }
  payload(tag) {
    const { t, v } = tag;
    switch (t) {
      case TAG.Byte: this.need(1); this.buf.writeInt8(v, this.o); this.o += 1; return;
      case TAG.Short: this.need(2); this.buf.writeInt16BE(v, this.o); this.o += 2; return;
      case TAG.Int: this.need(4); this.buf.writeInt32BE(v | 0, this.o); this.o += 4; return;
      case TAG.Long: this.need(8); this.buf.writeBigInt64BE(BigInt.asIntN(64, v), this.o); this.o += 8; return;
      case TAG.Float: this.need(4); this.buf.writeFloatBE(v, this.o); this.o += 4; return;
      case TAG.Double: this.need(8); this.buf.writeDoubleBE(v, this.o); this.o += 8; return;
      case TAG.ByteArray:
        this.need(4 + v.length); this.buf.writeInt32BE(v.length, this.o); this.o += 4;
        this.buf.set(new Uint8Array(v.buffer, v.byteOffset, v.length), this.o); this.o += v.length; return;
      case TAG.String: this.str(v); return;
      case TAG.List: {
        const et = v.length ? v[0].t : (tag.et ?? TAG.End);
        this.u8(et);
        this.need(4); this.buf.writeInt32BE(v.length, this.o); this.o += 4;
        for (const item of v) {
          if (item.t !== et) throw new Error('Lista NBT con elementi di tipi diversi');
          this.payload(item);
        }
        return;
      }
      case TAG.Compound:
        for (const [k, c] of Object.entries(v)) {
          if (c === undefined) continue;
          this.u8(c.t); this.str(k); this.payload(c);
        }
        this.u8(TAG.End); return;
      case TAG.IntArray:
        this.need(4 + v.length * 4); this.buf.writeInt32BE(v.length, this.o); this.o += 4;
        for (let i = 0; i < v.length; i++) { this.buf.writeInt32BE(v[i], this.o); this.o += 4; }
        return;
      case TAG.LongArray: {
        this.need(4 + v.length * 8); this.buf.writeInt32BE(v.length, this.o); this.o += 4;
        const src = new Uint8Array(v.buffer, v.byteOffset, v.length * 8);
        const dst = this.buf.subarray(this.o, this.o + v.length * 8);
        dst.set(src);
        if (LITTLE) swap64(dst);
        this.o += v.length * 8; return;
      }
      default: throw new Error(`Tag NBT sconosciuto ${t}`);
    }
  }
}

/** Tag radice -> byte NBT non compressi. */
export function writeRaw(tag, name = '') {
  const w = new Writer();
  w.u8(tag.t); w.str(name); w.payload(tag);
  return w.buf.subarray(0, w.o);
}

export const writeGzip = (tag, name = '') => zlib.gzipSync(writeRaw(tag, name));
