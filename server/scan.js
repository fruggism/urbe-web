/*
 * Ricerche dentro i chunk, una regione alla volta e solo quando qualcuno le chiede: contenitori,
 * cartelli, generatori di mostri, un tipo di blocco, oppure il tempo passato dai giocatori.
 */
import { inflateSlot } from './region.js';
import { TAG, get, val, num } from './nbt.js';
import { pickTags, quickChunk } from './chunk.js';

const MOST = 500; // posizioni restituite per regione: il conteggio è comunque completo
const BOX = { chest: 'Cassa', trapped_chest: 'Cassa con trappola', barrel: 'Barile', shulker_box: 'Shulker' };
const short = (s) => String(s || '').replace(/^minecraft:/, '');

/** Il testo di un componente: JSON in una stringa (fino alla 1.21.4) oppure NBT. */
function plain(t) {
  if (t === undefined || t === null) return '';
  if (typeof t === 'object' && 't' in t && 'v' in t) {
    if (t.t === TAG.String) { try { const j = JSON.parse(t.v); return typeof j === 'object' || typeof j === 'string' ? json(j) : t.v; } catch { return t.v; } }
    if (t.t === TAG.List) return t.v.map(plain).join('');
    if (t.t === TAG.Compound) return (get(t, '') ? plain(get(t, '')) : '') + (get(t, 'text')?.v ?? '') + (get(t, 'extra') ? plain(get(t, 'extra')) : '');
  }
  return '';
}
const json = (j) => (Array.isArray(j) ? j.map(json).join('') : j && typeof j === 'object' ? (j.text ?? '') + (j.extra ? json(j.extra) : '') : String(j ?? ''));

const LABEL = {
  casse(id, e) {
    const n = BOX[id]; if (!n) return null; if (get(e, 'LootTable')) return `${n}, mai aperta`;
    const k = val(e, 'Items', []).length, name = plain(get(e, 'CustomName')); return `${name || n}, ${k ? `${k} ${k === 1 ? 'casella piena' : 'caselle piene'}` : 'vuota'}`;
  },
  cartelli(id, e) {
    if (!/^(hanging_)?sign$/.test(id)) return null;
    const side = (s) => val(get(e, s), 'messages', []).map(plain), rows = get(e, 'front_text') || get(e, 'back_text') ? [...side('front_text'), ...side('back_text')] : [1, 2, 3, 4].map((i) => plain(get(e, `Text${i}`)));
    return rows.map((r) => r.trim()).filter(Boolean).join(' ').slice(0, 200) || 'Cartello vuoto';
  },
  spawner(id, e) {
    if (!/^(mob_|trial_)?spawner$/.test(id)) return null;
    const mob = short(val(get(get(e, id === 'trial_spawner' ? 'spawn_data' : 'SpawnData'), 'entity'), 'id')); return `${id === 'trial_spawner' ? 'Spawner delle sfide' : 'Spawner'}${mob ? `: ${mob.replace(/_/g, ' ')}` : ''}`;
  },
};

/**
 * kind: casse, cartelli, spawner (q filtra il testo trovato), blocco (q è il nome, anche solo una
 * parte: «diamond_ore» trova anche deepslate_diamond_ore) -> { n, list: [[x, y, z, testo]], bad };
 * tempo -> { time: secondi per chunk (-1 non c'è, null illeggibile), size: byte per chunk }.
 */
export async function scanRegion(region, kind, q = '') {
  const todo = [], list = [], ox = region.rx * 512, oz = region.rz * 512; let n = 0, bad = 0;
  for (let i = 0; i < 1024; i++) if (region.slots[i]) todo.push(i);
  const time = kind === 'tempo' && new Array(1024).fill(-1), size = time && new Array(1024).fill(0); q = String(q).trim().toLowerCase();
  const add = (x, y, z, t) => { n++; if (list.length < MOST) list.push([x, y, z, t]); };
  const seg = `_${short(q).replace(/\s+/g, '_')}_`, wanted = new Map(), isWanted = (name) => { let v = wanted.get(name); if (v === undefined) wanted.set(name, v = `_${short(name)}_`.includes(seg)); return v; };
  if (kind !== 'tempo' && kind !== 'blocco' && !LABEL[kind]) throw new Error('Ricerca sconosciuta');
  if (kind === 'blocco' && seg.length < 4) throw new Error('Scrivi il nome di un blocco, per esempio diamond_ore');
  for (let a = 0; a < todo.length; a += 16) {
    const part = todo.slice(a, a + 16), raws = await Promise.allSettled(part.map((i) => inflateSlot(region.slots[i])));
    part.forEach((i, k) => {
      try {
        if (raws[k].reason) throw raws[k].reason; const raw = raws[k].value;
        if (time) { time[i] = Math.round(num(pickTags(raw, ['InhabitedTime']), 'InhabitedTime') / 20); size[i] = region.slots[i].data.length; return; }
        if (kind === 'blocco') {
          for (const s of quickChunk(raw).sections || []) {
            const hit = s.names.map(isWanted); if (!hit.includes(true)) continue; const b = s.blocks;
            for (let j = 0; j < 4096; j++) { const p = b ? b[j] : 0; if (hit[p]) add(ox + (i & 31) * 16 + (j & 15), s.y * 16 + (j >> 8), oz + (i >> 5) * 16 + ((j >> 4) & 15), short(s.names[p])); }
          }
          return;
        }
        for (const e of val(pickTags(raw, ['block_entities']), 'block_entities', [])) {
          const t = e.t === TAG.Compound && LABEL[kind](short(val(e, 'id')), e); if (t && (!q || t.toLowerCase().includes(q))) add(num(e, 'x'), num(e, 'y'), num(e, 'z'), t);
        }
      } catch { bad++; if (time) time[i] = null; }
    });
  }
  return time ? { time, size, bad } : { n, list, bad };
}
