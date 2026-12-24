/*
 * Ritagli di blocchi e file .schem (Sponge Schematic v1, v2, v3; si scrive v3).
 * Ritaglio: { w, h, l, palette: string[], data: Uint16Array (y,z,x), entities: [{x,y,z,tag}],
 *             mobs: [entità con Pos relativa al ritaglio], origin: [x,y,z], dataVersion }
 */
import { TAG, get, val, num, compound, int, short, string, list, intArray, read, writeGzip, clone } from './nbt.js';
import { hang } from './turn.js';

export const MAX_BLOCKS = 40_000_000;

export function writeSchem(clip, name = '') {
  let size = 0, o = 0; for (const v of clip.data) size += v > 16383 ? 3 : v > 127 ? 2 : 1;
  const bytes = new Int8Array(size);
  for (const v of clip.data) { let n = v; while (n > 127) { bytes[o++] = (n & 127) | 128; n >>>= 7; } bytes[o++] = n; }
  const pal = {};
  clip.palette.forEach((k, i) => { pal[k] = int(i); });
  const be = clip.entities.map((e) => {
    const { x, y, z, id, keepPacked, ...rest } = e.tag.v;
    return compound({ Pos: intArray([e.x, e.y, e.z]), Id: id || string('minecraft:air'), Data: compound(rest) });
  });
  const mobs = (clip.mobs || []).map((e) => { const { Pos, id, ...rest } = e.v; return compound({ Pos, Id: id, Data: compound(rest) }); });
  return writeGzip(compound({
    Schematic: compound({
      Version: int(3), DataVersion: int(clip.dataVersion || 0),
      Metadata: compound({ Name: string(name), UrbeOrigin: intArray(clip.origin || [0, 0, 0]) }),
      Width: short(clip.w << 16 >> 16), Height: short(clip.h << 16 >> 16), Length: short(clip.l << 16 >> 16),
      Offset: intArray([0, 0, 0]),
      Blocks: compound({ Palette: compound(pal), Data: { t: TAG.ByteArray, v: bytes }, BlockEntities: list(TAG.Compound, be) }),
      ...(mobs.length ? { Entities: list(TAG.Compound, mobs) } : {}),
    }),
  }));
}

export function readSchem(bytes) {
  let root;
  try { root = read(bytes).tag; } catch { throw new Error('Il file non è uno schematic leggibile'); }
  const s = get(root, 'Schematic') || root;
  const v3 = get(s, 'Blocks');
  if (v3 && v3.t === TAG.ByteArray) throw new Error('Formato .schematic vecchio (prima della 1.13): risalvalo come .schem con WorldEdit');
  const palTag = get(v3 || s, 'Palette'), dataTag = get(v3 || s, v3 ? 'Data' : 'BlockData');
  if (!palTag || !dataTag) throw new Error('Non è un file .schem (Sponge). Altri formati non sono supportati');
  const w = num(s, 'Width') & 0xffff, h = num(s, 'Height') & 0xffff, l = num(s, 'Length') & 0xffff;
  const size = w * h * l;
  if (!size) throw new Error('Schematic vuoto');
  if (size > MAX_BLOCKS) throw new Error('Schematic troppo grande');
  const palette = [];
  for (const [k, t] of Object.entries(palTag.v)) palette[t.v] = k;
  if (palette.length > 65535) throw new Error('Palette troppo grande');
  const data = new Uint16Array(size), raw = dataTag.v;
  let o = 0;
  for (let i = 0; i < size; i++) {
    let v = 0, shift = 0, b;
    do { if (o >= raw.length) throw new Error('Schematic troncato'); b = raw[o++]; v |= (b & 127) << shift; shift += 7; } while (b & 128);
    if (palette[v] === undefined) throw new Error('Schematic danneggiato: blocco fuori palette');
    data[i] = v;
  }
  for (let i = 0; i < palette.length; i++) palette[i] ??= 'minecraft:air';
  const entities = val(v3 || s, 'BlockEntities', val(s, 'TileEntities', [])).map((t) => {
    const p = val(t, 'Pos'), inner = get(t, 'Data');
    const { Pos, Id, Data, ...flat } = t.v;
    return { x: p[0], y: p[1], z: p[2], tag: compound({ ...(inner ? inner.v : flat), id: Id }) };
  });
  // Le entità con posizione fuori dal ritaglio (qualche programma le scrive assolute) non si possono collocare.
  const mobs = val(s, 'Entities', []).flatMap((t) => {
    const p = val(t, 'Pos'), inner = get(t, 'Data'); if (!p || p.length < 3 || p.some((v, i) => v.t !== TAG.Double || v.v < 0 || v.v > [w, h, l][i])) return [];
    const { Pos, Id, Data, ...flat } = t.v, e = clone(compound({ ...(inner ? inner.v : flat), id: Id, Pos })); hang(e); return [e];
  });
  const meta = get(s, 'Metadata');
  const origin = val(meta, 'UrbeOrigin');
  return { w, h, l, palette, data, entities, mobs, origin: origin ? Array.from(origin) : null, dataVersion: num(s, 'DataVersion'), name: val(meta, 'Name') || '' };
}
