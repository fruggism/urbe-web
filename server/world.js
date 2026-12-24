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
