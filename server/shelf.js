/*
 * I ritagli messi da parte: una cartella per ritaglio, con info.json (nome, misure, miniatura) e i
 * dati, cioè clip.schem per i blocchi oppure chunk.json e i pezzi .bin per i chunk interi.
 */
import fs from '../node/fs.js';
import path from '../node/path.js';
import { randomUUID } from '../node/crypto.js';
import { Store } from './edit.js';
import { readSchem, writeSchem } from './schem.js';

export class Shelf {
  constructor(dir) { this.dir = dir; }
  at(id) { const d = path.join(this.dir, String(id)); if (!/^[0-9a-f-]{36}$/.test(id) || !fs.existsSync(path.join(d, 'info.json'))) throw new Error('Ritaglio non trovato'); return d; }
  list() {
    let names = []; try { names = fs.readdirSync(this.dir); } catch { return []; }
    return names.flatMap((n) => { try { return [this.info(this.at(n))]; } catch { return []; } }).sort((a, b) => a.name.localeCompare(b.name, 'it'));
  }
  info(d) { return JSON.parse(fs.readFileSync(path.join(d, 'info.json')).toString()); }
  save(clip, name, thumb) {
    name = String(name || '').trim().slice(0, 80); if (!name) throw new Error('Scrivi un nome per il ritaglio');
    if (typeof thumb !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > 400_000) thumb = null;
    const id = randomUUID(), tmp = path.join(this.dir, `.${id}`); let size = 0; fs.mkdirSync(tmp, { recursive: true });
    try {
      if (clip.kind === 'chunks') {
        for (let i = 0; i < clip.store.n; i++) fs.copyFileSync(path.join(clip.store.dir, `${i}.bin`), path.join(tmp, `${i}.bin`), fs.constants.COPYFILE_FICLONE);
        const { w, l, chunks, dataVersion, dim, origin } = clip; size = clip.store.size;
        fs.writeFileSync(path.join(tmp, 'chunk.json'), JSON.stringify({ kind: 'chunks', w, l, chunks, dataVersion, dim, origin, parts: clip.store.n, size }));
      } else { const b = writeSchem(clip, name); size = b.length; fs.writeFileSync(path.join(tmp, 'clip.schem'), b); }
      fs.writeFileSync(path.join(tmp, 'info.json'), JSON.stringify({ id, name, kind: clip.kind, w: clip.w, l: clip.l, h: clip.h ?? null, at: new Date().toISOString(), size, thumb }));
      fs.renameSync(tmp, path.join(this.dir, id));
    } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
    return this.info(this.at(id));
  }
  load(id) {
    const d = this.at(id), { name } = this.info(d);
    if (!fs.existsSync(path.join(d, 'chunk.json'))) return { kind: 'blocks', ...readSchem(fs.readFileSync(path.join(d, 'clip.schem'))), name };
    const { parts, size, ...c } = JSON.parse(fs.readFileSync(path.join(d, 'chunk.json')).toString()), store = new Store(d);
    store.n = parts; store.size = size; store.keep = true; // i file sono della raccolta: non si tolgono cambiando ritaglio
    return { ...c, store, name };
  }
  remove(id) { fs.rmSync(this.at(id), { recursive: true, force: true }); }
}
/** Libera i file di un ritaglio che non serve più. */
export const dropClip = (clip) => { if (clip?.store?.dir && !clip.store.keep) fs.rmSync(clip.store.dir, { recursive: true, force: true }); };
