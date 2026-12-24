import { Buffer } from '../node/buffer.js';
/*
 * File di regione Anvil (.mca): 32×32 chunk, intestazione di 8 KiB
 * (posizioni + date), poi settori da 4 KiB.
 *
 * Si leggono interi in memoria (pochi MB) e si riscrivono interi: è il modo
 * più semplice per non lasciare mai un file a metà. La scrittura passa da un
 * file temporaneo rinominato sopra l'originale.
 */

import fs from '../node/fs.js';
import path from '../node/path.js';
import zlib from '../node/zlib.js';
import { readRaw, writeRaw } from './nbt.js';

const SECTOR = 4096;

export const regionName = (rx, rz) => `r.${rx}.${rz}.mca`;
export const localIndex = (cx, cz) => (cx & 31) + (cz & 31) * 32;

const ROOM = { chunkSize: 1 << 17 }; // un chunk decompresso ci sta quasi sempre in un colpo solo
function inflate(compression, raw) {
  switch (compression) {
    case 1: return zlib.gunzipSync(raw, ROOM);
    case 2: return zlib.inflateSync(raw, ROOM);
    case 3: return raw;
    case 4: throw new Error('Chunk compresso con LZ4: non supportato (usa la compressione zlib del server)');
    default: throw new Error(`Compressione chunk sconosciuta: ${compression}`);
  }
}

/** Decompressione fuori dal thread (in Node) o con quella nativa del browser. */
export const inflateSlot = (s) => (s.compression !== 2 ? Promise.resolve().then(() => inflate(s.compression, s.data))
  : new Promise((yes, no) => { zlib.inflate(s.data, ROOM, (e, b) => (e ? no(e) : yes(b))); }));
const deflate = (b) => new Promise((yes, no) => { zlib.deflate(b, { level: 6 }, (e, d) => (e ? no(e) : yes(d))); });

/**
 * Un assaggio della regione senza leggere tutto il file: quali chunk esistono (present) e i dati di
 * uno ogni step×step (picks: { i, slot }).
 */
export function sampleRegion(file, step) {
  const fd = fs.openSync(file, 'r');
  try {
    const read = (at, n) => { const b = Buffer.alloc(n); return fs.readSync(fd, b, 0, n, at) === n ? b : null; };
    const head = read(0, 8192), present = new Uint8Array(1024), picks = []; if (!head) return { present, picks };
    for (let i = 0; i < 1024; i++) present[i] = head.readUInt32BE(i * 4) >>> 8 ? 1 : 0;
    for (let z = 0; z < 32; z += step) for (let x = 0; x < 32; x += step) {
      for (let k = 0; k < step * step; k++) {
        const i = (z + Math.floor(k / step)) * 32 + x + (k % step); if (!present[i]) continue;
        const at = (head.readUInt32BE(i * 4) >>> 8) * SECTOR, h = read(at, 5), n = h ? h.readUInt32BE(0) - 1 : 0;
        const data = n > 0 && n < 255 * SECTOR && h[4] < 4 ? read(at + 5, n) : null; if (!data) continue; // .mcc o danneggiato: il prossimo
        picks.push({ i, slot: { compression: h[4], data } }); break;
      }
    }
    return { present, picks };
  } finally { fs.closeSync(fd); }
}

export class Region {
  /** @param {string} file percorso del .mca (può non esistere) */
  constructor(file) {
    this.file = file;
    this.dir = path.dirname(file);
    const m = /r\.(-?\d+)\.(-?\d+)\.mca$/.exec(file);
    this.rx = m ? Number(m[1]) : 0;
    this.rz = m ? Number(m[2]) : 0;
    this.slots = new Array(1024).fill(null); // { compression, data: Buffer (compresso), time }
    this.load();
  }

  load() {
    let bytes = null;
    try { bytes = fs.readFileSync(this.file); } catch { return; }
    if (bytes.length < 8192) return;
    for (let i = 0; i < 1024; i++) {
      const o = i * 4;
      const sector = (bytes[o] << 16) | (bytes[o + 1] << 8) | bytes[o + 2];
      if (!sector) continue;
      const time = bytes.readUInt32BE(4096 + o);
      const start = sector * SECTOR;
      if (start + 5 > bytes.length) continue;
      const len = bytes.readUInt32BE(start);
      let compression = bytes[start + 4];
      let data;
      if (compression & 128) {
        compression &= 127;
        const cx = this.rx * 32 + (i & 31), cz = this.rz * 32 + (i >> 5);
        try { data = fs.readFileSync(path.join(this.dir, `c.${cx}.${cz}.mcc`)); } catch { continue; }
      } else {
        if (len <= 1 || start + 4 + len > bytes.length) continue;
        data = bytes.subarray(start + 5, start + 4 + len);
      }
      this.slots[i] = { compression, data, time };
    }
  }

  has(cx, cz) { return !!this.slots[localIndex(cx, cz)]; }

  count() { return this.slots.reduce((n, s) => n + (s ? 1 : 0), 0); }

  /** Byte NBT decompressi del chunk, o null. */
  rawChunk(cx, cz) {
    const s = this.slots[localIndex(cx, cz)];
    return s ? inflate(s.compression, s.data) : null;
  }

  /** Tag radice del chunk, o null. */
  chunk(cx, cz) {
    const raw = this.rawChunk(cx, cz);
    return raw ? readRaw(raw).tag : null;
  }

  /** Copia compressa così com'è (per copiare un chunk senza toccarlo). */
  slot(cx, cz) { return this.slots[localIndex(cx, cz)]; }

  setSlot(cx, cz, slot) { this.slots[localIndex(cx, cz)] = slot ? { ...slot } : null; }

  setChunk(cx, cz, tag) {
    this.slots[localIndex(cx, cz)] = {
      compression: 2,
      data: zlib.deflateSync(writeRaw(tag, ''), { level: 6 }),
      time: Math.floor(Date.now() / 1000),
    };
  }

  /** Come setChunk, comprimendo in parallelo. */
  async setChunkAsync(cx, cz, tag) { this.slots[localIndex(cx, cz)] = { compression: 2, data: await deflate(writeRaw(tag, '')), time: Math.floor(Date.now() / 1000) }; }

  remove(cx, cz) { this.slots[localIndex(cx, cz)] = null; }

  /** Scrive il file (o lo cancella se è rimasto vuoto). */
  save() {
    const ext = []; // chunk troppo grandi: vanno nel loro file .mcc
    const parts = [];
    const header = Buffer.alloc(8192);
    let sector = 2;
    for (let i = 0; i < 1024; i++) {
      const s = this.slots[i];
      if (!s) continue;
      const cx = this.rx * 32 + (i & 31), cz = this.rz * 32 + (i >> 5);
      let body;
      if (s.data.length + 5 > 255 * SECTOR) {
        ext.push({ name: `c.${cx}.${cz}.mcc`, data: s.data });
        body = Buffer.alloc(5); body.writeUInt32BE(1, 0); body[4] = s.compression | 128;
      } else {
        body = Buffer.alloc(5 + s.data.length);
        body.writeUInt32BE(s.data.length + 1, 0); body[4] = s.compression; s.data.copy(body, 5);
      }
      const sectors = Math.ceil(body.length / SECTOR);
      const padded = Buffer.alloc(sectors * SECTOR); body.copy(padded);
      header[i * 4] = (sector >> 16) & 255; header[i * 4 + 1] = (sector >> 8) & 255; header[i * 4 + 2] = sector & 255;
      header[i * 4 + 3] = sectors;
      header.writeUInt32BE(s.time >>> 0, 4096 + i * 4);
      parts.push(padded);
      sector += sectors;
    }
    if (!parts.length) {
      try { fs.unlinkSync(this.file); } catch { /* non c'era */ }
      return;
    }
    fs.mkdirSync(this.dir, { recursive: true });
    for (const e of ext) writeAtomic(path.join(this.dir, e.name), e.data);
    writeAtomic(this.file, Buffer.concat([header, ...parts]));
  }
}

export function writeAtomic(file, data) {
  const tmp = `${file}.urbe-tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
