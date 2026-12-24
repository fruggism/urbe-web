/*
 * Un salvataggio Minecraft Java su disco: dove stanno le dimensioni e i loro
 * file (region, entities, poi), nome, versione e punto di spawn.
 *
 * Due disposizioni:
 *   26.x       dimensions/minecraft/{overworld,the_nether,the_end}/{region,entities,poi}
 *   classica   region/  DIM-1/region/  DIM1/region/
 */

import fs from '../node/fs.js';
import path from '../node/path.js';
import { read, get, val, num } from './nbt.js';

export const DIMENSIONS = [
  { id: 'overworld', label: 'Superficie', legacy: '', mode: 'sky' },
  { id: 'the_nether', label: 'Nether', legacy: 'DIM-1', mode: 'ceiling' },
  { id: 'the_end', label: 'End', legacy: 'DIM1', mode: 'sky' },
];

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

export class World {
  constructor(root) {
    this.root = root;
  }

  /** Nome, versione e nascita: letti solo se servono (non per ogni riquadro della mappa). */
  get info() { return (this._info ??= this.readInfo()); }

  readInfo() {
    let data = null;
    try { data = get(read(fs.readFileSync(path.join(this.root, 'level.dat'))).tag, 'Data'); } catch { /* manca */ }
    const version = get(data, 'Version');
    const spawn = get(data, 'spawn');
    let sx = num(data, 'SpawnX'), sz = num(data, 'SpawnZ');
    if (spawn) {
      const pos = val(spawn, 'pos');
      if (pos && pos.length >= 3) { sx = pos[0]; sz = pos[2]; }
    }
    return {
      levelName: val(data, 'LevelName') || path.basename(this.root),
      version: val(version, 'Name') || null,
      dataVersion: num(data, 'DataVersion') || null,
      spawn: { x: Number(sx) || 0, z: Number(sz) || 0 },
    };
  }

  /**
   * Dove si nasce e dove sono i giocatori, com'erano all'ultimo salvataggio. names: UUID -> nome
   * (nel mondo ci sono solo gli UUID, tranne con Paper).
   */
  points(names = new Map()) {
    let data = null; try { data = get(read(fs.readFileSync(path.join(this.root, 'level.dat'))).tag, 'Data'); } catch { /* manca */ }
    const dimOf = (v) => { const d = String(v ?? 'overworld').replace(/^minecraft:/, ''); return { 0: 'overworld', '-1': 'the_nether', 1: 'the_end' }[d] || d; };
    const place = (tag) => { const p = val(tag, 'pos'); return p?.length >= 3 ? { x: Number(p[0]), y: Number(p[1]), z: Number(p[2]), dim: dimOf(val(tag, 'dimension')) } : null; };
    const spawn = place(get(data, 'spawn')) || (get(data, 'SpawnX') ? { x: num(data, 'SpawnX'), y: num(data, 'SpawnY'), z: num(data, 'SpawnZ'), dim: 'overworld' } : null), players = [];
    const add = (id, p, seen) => {
      const at = val(p, 'Pos'); if (!at || at.length < 3) return;
      players.push({
        id, name: names.get(id.toLowerCase()) || val(get(p, 'bukkit'), 'lastKnownName') || null, seen, x: Math.floor(at[0].v), y: Math.floor(at[1].v), z: Math.floor(at[2].v), dim: dimOf(val(p, 'Dimension')),
        bed: place(get(p, 'respawn')) || (get(p, 'SpawnX') ? { x: num(p, 'SpawnX'), y: num(p, 'SpawnY'), z: num(p, 'SpawnZ'), dim: dimOf(val(p, 'SpawnDimension')) } : null),
      });
    };
    for (const dir of [path.join(this.root, 'players', 'data'), path.join(this.root, 'playerdata')]) {
      let files = []; try { files = fs.readdirSync(dir).filter((f) => /^[0-9a-f-]{36}\.dat$/i.test(f)); } catch { continue; }
      for (const f of files) try { const p = path.join(dir, f); add(f.slice(0, 36), read(fs.readFileSync(p)).tag, fs.statSync(p).mtimeMs); } catch { /* file rovinato: gli altri si vedono lo stesso */ }
      if (players.length) break;
    }
    if (!players.length && get(data, 'Player')) add('', get(data, 'Player'), 0); // partita in singolo fino alla 1.21
    return { spawn, players };
  }

  /** Cartella di una dimensione (contiene region/, entities/, poi/). */
  dimDir(dim) {
    const d = DIMENSIONS.find((x) => x.id === dim);
    if (!d) throw new Error(`Dimensione sconosciuta: ${dim}`);
    const modern = path.join(this.root, 'dimensions', 'minecraft', d.id);
    if (isDir(path.join(modern, 'region'))) return modern;
    const legacy = d.legacy ? path.join(this.root, d.legacy) : this.root;
    if (isDir(path.join(legacy, 'region'))) return legacy;
    // Nuovo mondo senza quella dimensione: si usa la disposizione del resto.
    return isDir(path.join(this.root, 'dimensions')) ? modern : legacy;
  }

  dir(dim, kind = 'region') { return path.join(this.dimDir(dim), kind); }

  regionFile(dim, rx, rz, kind = 'region') { return path.join(this.dir(dim, kind), `r.${rx}.${rz}.mca`); }

  /** Regioni presenti: [{ rx, rz, size, mtime }]. */
  regions(dim, kind = 'region') {
    const dir = this.dir(dim, kind); let names = [];
    try { names = fs.readdirSync(dir); } catch { return []; }
    const out = [];
    for (const n of names) {
      const m = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(n);
      if (!m) continue;
      const st = fs.statSync(path.join(dir, n));
      if (st.size < 8192) continue;
      out.push({ rx: Number(m[1]), rz: Number(m[2]), size: st.size, mtime: st.mtimeMs });
    }
    return out;
  }

  dimensions() {
    // Basta un file buono: con migliaia di regioni, misurarli tutti rallenterebbe l'elenco dei mondi.
    return DIMENSIONS.flatMap((d) => {
      const dir = this.dir(d.id); let names = []; try { names = fs.readdirSync(dir).filter((n) => /^r\.-?\d+\.-?\d+\.mca$/.test(n)); } catch { /* manca */ }
      return names.some((n) => fs.statSync(path.join(dir, n)).size >= 8192) ? [{ id: d.id, label: d.label, regions: names.length }] : [];
    });
  }
}

export const dimMode = (dim) => (DIMENSIONS.find((d) => d.id === dim) || {}).mode || 'sky';
