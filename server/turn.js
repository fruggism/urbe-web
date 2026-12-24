/*
 * Ruotare e specchiare un ritaglio a blocchi: posizioni, orientamento dei blocchi (scale, porte,
 * binari, muretti, cartelli…) ed entità. Una trasformazione è { flip, turn }: prima lo specchio
 * est-ovest, poi `turn` quarti di giro in senso orario visti dall'alto.
 */
import { TAG, get, val, num, clone, list, int, float, double, string } from './nbt.js';
import { parseStateKey } from './chunk.js';

export const TURNS = { destra: { flip: false, turn: 1 }, sinistra: { flip: false, turn: 3 }, 'est-ovest': { flip: true, turn: 0 }, 'nord-sud': { flip: true, turn: 2 } };
const ROUND = ['north', 'east', 'south', 'west'], SWAP = { left: 'right', right: 'left' };
const dir = (d, t) => { let i = ROUND.indexOf(d); if (i < 0) return d; if (t.flip && i % 2) i = 4 - i; return ROUND[(i + t.turn) % 4]; };

/** Lo stato di un blocco, girato. */
export function turnState(key, t) {
  const { name, props } = parseStateKey(key), out = {};
  for (const [k, v] of Object.entries(props)) {
    let w = v;
    if (k === 'facing') w = dir(v, t);
    else if (k === 'axis') w = t.turn % 2 && v !== 'y' ? (v === 'x' ? 'z' : 'x') : v;
    else if (k === 'rotation') w = String(((t.flip ? 16 - v : Number(v)) + t.turn * 4) % 16);
    else if (k === 'orientation') w = v.split('_').map((d) => dir(d, t)).join('_');
    else if (k === 'shape' && v.startsWith('ascending_')) w = `ascending_${dir(v.slice(10), t)}`;
    else if (k === 'shape' && ROUND.includes(v.split('_')[0])) { // binari: prima nord o sud, poi est o ovest
      const p = v.split('_').map((d) => dir(d, t)), s = new Set(p);
      w = s.has('north') && s.has('south') ? 'north_south' : s.has('east') && s.has('west') ? 'east_west' : p.sort((a, b) => ROUND.indexOf(a) % 2 - ROUND.indexOf(b) % 2).join('_');
    } else if (t.flip && k === 'shape') w = v.replace(/left|right/, (x) => SWAP[x]);
    else if (t.flip && (k === 'hinge' || k === 'type' || k === 'side_chain')) w = SWAP[v] || v;
    out[dir(k, t)] = w;
  }
  const ks = Object.keys(out).sort();
  return ks.length ? `${name}[${ks.map((k) => `${k}=${out[k]}`).join(',')}]` : name;
}

/** Il blocco a cui è appeso un quadro, una cornice o un nodo di guinzaglio, ricavato dal suo centro. */
const FLAT = ['south', 'west', 'north', 'east'], SOLID = ['down', 'up', 'north', 'south', 'west', 'east'], CCW = { north: ['x', -1], west: ['z', 1], south: ['x', 1], east: ['z', -1] };
const isPainting = (e) => /painting$/.test(val(e, 'id', ''));
const facing = (e) => { const f = get(e, 'facing') || get(e, 'Facing'); return !f ? null : f.t === TAG.String ? f.v : (isPainting(e) ? FLAT : SOLID)[Number(f.v)]; };
export function hang(e) {
  const old = get(e, 'TileX') || get(e, 'block_pos'), p = get(e, 'Pos'); if (!old || !p) return;
  const c = p.v.map((q) => q.v), cell = c.map(Math.floor), half = (v) => Math.abs(v - Math.round(v)) < 0.1; // un lato pari ha il centro sul bordo fra due blocchi
  if (isPainting(e)) {
    const [axis, sign] = CCW[facing(e)] || [], i = axis === 'x' ? 0 : 2;
    if (axis && half(c[i])) cell[i] = Math.floor(c[i] - sign * 0.5);
    if (half(c[1])) cell[1] = Math.floor(c[1] - 0.5);
  }
  if (get(e, 'block_pos')) e.v.block_pos = { t: TAG.IntArray, v: Int32Array.from(cell) };
  if (get(e, 'TileX')) { e.v.TileX = int(cell[0]); e.v.TileY = int(cell[1]); e.v.TileZ = int(cell[2]); }
}

const POINTS = new Set(['home_pos', 'sleeping_pos', 'hive_pos', 'flower_pos', 'anchor_pos']);
function turnEntity(e, t, w, l) {
  const at = (x, z, one) => { if (t.flip) x = w - one - x; let W = w, L = l; for (let i = 0; i < t.turn; i++) { [x, z] = [L - one - z, x]; [W, L] = [L, W]; } return [x, z]; };
  const p = get(e, 'Pos'), r = get(e, 'Rotation'), m = get(e, 'Motion');
  if (p) { const [x, z] = at(p.v[0].v, p.v[2].v, 0); e.v.Pos = list(TAG.Double, [double(x), p.v[1], double(z)]); }
  if (r?.v.length === 2) { let y = (t.flip ? -r.v[0].v : r.v[0].v) + t.turn * 90; y = ((y + 180) % 360 + 360) % 360 - 180; e.v.Rotation = list(TAG.Float, [float(y), r.v[1]]); }
  if (m?.v.length === 3) { let [x, z] = [t.flip ? -m.v[0].v : m.v[0].v, m.v[2].v]; for (let i = 0; i < t.turn; i++) [x, z] = [-z, x]; e.v.Motion = list(TAG.Double, [double(x), m.v[1], double(z)]); }
  for (const [k, c] of Object.entries(e.v)) if (POINTS.has(k) && c.t === TAG.IntArray && c.v.length === 3) { const [x, z] = at(c.v[0], c.v[2], 1); c.v[0] = x; c.v[2] = z; }
  const f = facing(e);
  for (const k of ['Facing', 'facing', 'AttachFace']) {
    const c = get(e, k); if (!c) continue; const names = k !== 'AttachFace' && isPainting(e) ? FLAT : SOLID;
    e.v[k] = c.t === TAG.String ? string(dir(c.v, t)) : { t: c.t, v: names.indexOf(dir(names[Number(c.v)], t)) };
  }
  if ((f === 'up' || f === 'down') && get(e, 'ItemRotation')) { // cornici a terra e a soffitto: gira anche l'oggetto (le mappe a quarti)
    const step = /filled_map$/.test(val(get(e, 'Item'), 'id', '')) ? 1 : 2, c = get(e, 'ItemRotation');
    e.v.ItemRotation = { t: c.t, v: (((num(e, 'ItemRotation') + (f === 'up' ? 1 : -1) * step * t.turn) % 8) + 8) % 8 };
  }
  hang(e);
  for (const q of val(e, 'Passengers', [])) turnEntity(q, t, w, l);
}

/** Un ritaglio nuovo, girato; quello di partenza non cambia. */
export function turnClip(clip, t) {
  if (clip.kind !== 'blocks') throw new Error('Si possono girare solo i ritagli a blocchi: i chunk interi restano orientati come sono');
  const { w, h, l, data } = clip, side = t.turn % 2, W = side ? l : w, L = side ? w : l, out = new Uint16Array(data.length);
  const cell = (x, z) => { if (t.flip) x = w - 1 - x; if (t.turn === 1) return [l - 1 - z, x]; if (t.turn === 2) return [w - 1 - x, l - 1 - z]; if (t.turn === 3) return [z, w - 1 - x]; return [x, z]; };
  const [o0, z0] = cell(0, 0), [x1, z1] = cell(w > 1 ? 1 : 0, 0), [x2, z2] = cell(0, l > 1 ? 1 : 0), from = z0 * W + o0, dx = z1 * W + x1 - from, dz = z2 * W + x2 - from;
  for (let y = 0, i = 0; y < h; y++) for (let z = 0; z < l; z++) for (let x = 0, p = y * w * l + from + z * dz; x < w; x++, i++, p += dx) out[p] = data[i];
  const entities = clip.entities.map((e) => { const [x, z] = cell(e.x, e.z); return { ...e, x, z }; });
  const mobs = (clip.mobs || []).map((e) => { const c = clone(e); turnEntity(c, t, w, l); return c; });
  return { ...clip, w: W, l: L, data: out, palette: clip.palette.map((k) => turnState(k, t)), entities, mobs };
}
