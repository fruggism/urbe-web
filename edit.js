/* Sezione 2: copia, taglia e incolla fra mondi; schematic. */
import { $, api, ask, askName, badge, esc, fmt, guard, hint, ico, icon, job, toast } from './ui.js';

export class EditSection {
  constructor(app) { this.app = app; this.mode = 'chunks'; this.sel = null; this.y = [-64, 319]; this.clip = null; this.skipAir = true; this.mobs = true; this.shelf = []; }
  async enter() { [this.clip, this.shelf] = [(await api('clip')).clip, (await api('clips')).clips]; await this.refreshUndo(); this.setTool(); this.render(); }
  leave() { this.app.map.tool = null; hint(''); this.pasting = null; }
  async worldChanged() { this.sel = null; this.pasting = null; this.swap = null; this.y = this.app.dim === 'overworld' ? [-64, 319] : [0, 255]; await this.refreshUndo(); this.setTool(); this.render(); }
  async refreshUndo() { this.undo = this.app.world ? (await api(`undo?w=${encodeURIComponent(this.app.world)}`)).list : []; }
  get unit() { return this.mode === 'chunks' ? 16 : 1; }

  setTool() {
    const map = this.app.map;
    if (this.pasting) {
      hint(this.pasting.set ? '' : 'Clicca dove incollare');
      map.tool = { click: (p) => { const u = this.clip.kind === 'chunks' ? 16 : 1; this.pasting.x = Math.floor(p[0] / u - (this.clip.w - 1) / 2); this.pasting.z = Math.floor(p[1] / u - (this.clip.l - 1) / 2); this.pasting.set = true; hint(''); this.render(); } };
      return;
    }
    hint(this.sel ? '' : 'Trascina per selezionare. Tasto destro per spostare la mappa');
    let a = null;
    const cell = (p) => p.map((v) => Math.floor(v / this.unit));
    map.tool = {
      down: (p) => { a = cell(p); return true; },
      move: (p) => { if (a && map.moved) { const b = cell(p); this.sel = { x0: Math.min(a[0], b[0]), z0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), z1: Math.max(a[1], b[1]) }; } },
      up: (p, moved) => { if (!moved && a) this.sel = { x0: a[0], z0: a[1], x1: a[0], z1: a[1] }; if (a) { hint(''); this.swap = null; this.render(); } a = null; },
      cancelDrag: () => { a = null; },
    };
  }
  draw(g, map) {
    const box = (x0, z0, x1, z1, color) => {
      const [a, b] = map.px(x0, z0), [c, d] = map.px(x1, z1);
      g.fillStyle = `${color}33`; g.fillRect(a, b, c - a, d - b); g.lineWidth = 4; g.strokeStyle = '#0009'; g.strokeRect(a, b, c - a, d - b); g.lineWidth = 2; g.strokeStyle = color; g.strokeRect(a, b, c - a, d - b);
    };
    if (this.mode === 'chunks' && map.s * 16 > 9) {
      g.strokeStyle = '#0003'; g.lineWidth = 1; g.beginPath();
      for (let x = Math.floor((map.x - map.w / 2 / map.s) / 16) * 16; x < map.x + map.w / 2 / map.s; x += 16) { const [a] = map.px(x, 0); g.moveTo(a, 0); g.lineTo(a, map.h); }
      for (let z = Math.floor((map.z - map.h / 2 / map.s) / 16) * 16; z < map.z + map.h / 2 / map.s; z += 16) { const [, b] = map.px(0, z); g.moveTo(0, b); g.lineTo(map.w, b); }
      g.stroke();
    }
    const u = this.unit;
    if (this.sel && !this.pasting) box(this.sel.x0 * u, this.sel.z0 * u, (this.sel.x1 + 1) * u, (this.sel.z1 + 1) * u, '#0a84ff');
    if (this.pasting && this.clip) {
      const k = this.clip.kind === 'chunks' ? 16 : 1; let { x, z } = this.pasting;
      if (!this.pasting.set) { if (!map.hover) return; x = Math.floor(map.hover[0] / k - (this.clip.w - 1) / 2); z = Math.floor(map.hover[1] / k - (this.clip.l - 1) / 2); }
      const [a, b] = map.px(x * k, z * k), W = this.clip.w * k * map.s, H = this.clip.l * k * map.s;
      if (this.thumb) { g.globalAlpha = 0.85; g.imageSmoothingEnabled = map.s < 1; g.drawImage(this.thumb, a, b, W, H); g.globalAlpha = 1; }
      box(x * k, z * k, (x + this.clip.w) * k, (z + this.clip.l) * k, '#30d158');
    }
  }
  snapshot() {
    const u = this.unit, s = this.sel, w = (s.x1 - s.x0 + 1) * u, l = (s.z1 - s.z0 + 1) * u, k = Math.min(1, 1024 / Math.max(w, l)), c = document.createElement('canvas');
    c.width = Math.max(1, w * k); c.height = Math.max(1, l * k); const g = c.getContext('2d'), st = this.app.store;
    for (const r of st.regions.values()) { const im = st.best(r, 512); if (im) g.drawImage(im, (r.x * 512 - s.x0 * u) * k, (r.z * 512 - s.z0 * u) * k, 512 * k, 512 * k); }
    this.thumb = c;
  }
  /** Gira gli appunti e la loro miniatura; il centro resta dov'era. */
  async turn(how) {
    const { w, l } = this.clip, P = this.pasting, t = this.thumb; this.clip = (await api('clip-turn', { how })).clip;
    if (P?.set) { P.x += (w - this.clip.w) >> 1; P.z += (l - this.clip.l) >> 1; }
    if (t) {
      const c = document.createElement('canvas'), side = how === 'destra' || how === 'sinistra', W = t.naturalWidth || t.width, H = t.naturalHeight || t.height; [c.width, c.height] = side ? [H, W] : [W, H];
      const g = c.getContext('2d'); g.translate(c.width / 2, c.height / 2); if (side) g.rotate(how === 'destra' ? Math.PI / 2 : -Math.PI / 2); else g.scale(...(how === 'est-ovest' ? [-1, 1] : [1, -1])); g.drawImage(t, -W / 2, -H / 2); this.thumb = c;
    }
    this.render();
  }
  /** La miniatura da tenere con il ritaglio: al massimo 256 pixel per lato. */
  small() {
    const t = this.thumb; if (!t) return null; const W = t.naturalWidth || t.width, H = t.naturalHeight || t.height, k = Math.min(1, 256 / Math.max(W, H)), c = document.createElement('canvas');
    c.width = Math.max(1, W * k); c.height = Math.max(1, H * k); c.getContext('2d').drawImage(t, 0, 0, c.width, c.height); return c.toDataURL('image/png');
  }
  async names() { if (!this.known) { this.known = (await import('./blocks.js')).BLOCKS; } if (!$('#blocks')) document.body.insertAdjacentHTML('beforeend', `<datalist id="blocks">${this.known.map((n) => `<option value="${n}">`).join('')}</datalist>`); return this.known; }
  get volume() { const s = this.sel; return { ...s, y0: this.y[0], y1: this.y[1] }; }
  async openSwap() { await this.names(); const { blocks } = await job('blocks', { w: this.app.world, d: this.app.dim, sel: this.volume }, hint).finally(() => hint('')); if (!blocks.length) throw new Error('Nella selezione non ci sono chunk generati'); this.swap = { blocks, from: (blocks.find(([n]) => !/(^|_|:)air$/.test(n)) || blocks[0])[0], to: '' }; this.render(); $('#to')?.focus(); }
  async doSwap() {
    const { from } = this.swap, to = this.swap.to.trim().toLowerCase().replace(/^minecraft:/, ''), name = to.replace(/\[.*/, ''); if (!name) throw new Error('Scrivi il blocco nuovo');
    if (!this.known.includes(name) && !await ask(`Usare «${name}»?`, 'Non è fra i blocchi che Urbe conosce. Se il nome è sbagliato, Minecraft metterà aria al suo posto.', 'Usa lo stesso')) return;
    const r = await job('replace', { w: this.app.world, d: this.app.dim, sel: this.volume, from, to }, hint).finally(() => hint('')); this.swap = null; await this.changed(); toast(`${fmt(r.blocks)} blocchi sostituiti in ${fmt(r.chunks)} chunk.`);
  }
  key(e) { if (e.key === 'Escape') { if (this.pasting) this.pasting = null; else this.sel = null; this.setTool(); this.render(); } }
  /** Un passo alla volta: si vede solo ciò che serve adesso. */
  render() {
    const p = $('#panel'), s = this.sel, c = this.clip, blocks = this.mode === 'blocks', P = this.pasting, whole = c?.kind === 'chunks', sw = blocks && s && this.swap; if (this.swap && !sw) this.swap = null;
    const n = (id, label, v) => `<label class="f">${label}<input type="number" step="1" id="${id}" value="${v}"></label>`;
    const locked = this.app.here?.linked;
    const size = c && (whole ? `${c.w} × ${c.l} chunk` : `${c.w} × ${c.l} blocchi, alto ${c.h}`);
    const clip = c ? `<div class="row"><div class="grow"><h2 class="nm">Ritaglio da ${esc(c.name)}</h2><p>${size}</p></div>${!P ? ico('keep', 'shelf', 'Metti da parte fra i ritagli') : ''}${!P && !whole ? ico('save', 'down', 'Salva come .schem') : ''}</div>` : '';
    p.innerHTML = P ? `${clip}
      <div class="grid">${n('px', whole ? 'X (chunk)' : 'X', P.set ? P.x : '')}${n('pz', whole ? 'Z (chunk)' : 'Z', P.set ? P.z : '')}</div>
      ${whole ? '<p>Sostituisce per intero i chunk di destinazione.</p>' : `<div class="row" style="align-items:end"><div class="grow">${n('py', 'Quota Y', P.y)}</div><button id="ground" ${P.set ? '' : 'disabled'}>${icon('ground')}Al terreno</button></div><label class="row"><span class="grow">Lascia fuori l’aria</span><input type="checkbox" id="air" ${this.skipAir ? 'checked' : ''}></label>${c.mobs ? `<label class="row"><span class="grow">Con ${c.mobs === 1 ? '1 entità' : `${fmt(c.mobs)} entità`} (quadri, cornici, animali)</span><input type="checkbox" id="mobs" ${this.mobs ? 'checked' : ''}></label>` : ''}<div class="turns">${[['destra', 'right', 'Ruota a destra'], ['sinistra', 'left', 'Ruota a sinistra'], ['est-ovest', 'mirrorx', 'Specchia da est a ovest'], ['nord-sud', 'mirrorz', 'Specchia da nord a sud']].map(([k, i, t]) => `<button data-t="${k}" title="${t}" aria-label="${t}">${icon(i)}</button>`).join('')}</div>`}
      <div class="row"><button class="main grow" id="ok" ${P.set ? '' : 'disabled'}>${icon('check')}Incolla</button><button id="no">Annulla</button></div>`
    : `<div class="seg" id="emode"><button data-v="chunks" aria-pressed="${!blocks}" title="Tutta la colonna, con entità e casse">${icon('columns')}Chunk</button><button data-v="blocks" aria-pressed="${blocks}" title="Un volume preciso, che si può girare">${icon('cube')}Blocchi</button></div>
      ${s ? `<div class="row"><h2 class="grow">${fmt(s.x1 - s.x0 + 1)} × ${fmt(s.z1 - s.z0 + 1)} ${blocks ? 'blocchi' : 'chunk'}</h2>${ico('none', 'close', 'Deseleziona')}</div>
        <div class="grid">${n('x0', 'Da X', s.x0)}${n('x1', 'A X', s.x1)}${n('z0', 'Da Z', s.z0)}${n('z1', 'A Z', s.z1)}${blocks ? n('y0', 'Da quota Y', this.y[0]) + n('y1', 'A quota Y', this.y[1]) : ''}</div>
        <div class="row"><button class="main grow" id="copy">${icon('copy')}Copia</button>${locked ? '' : `<button class="grow red" id="cut">${icon('cut')}Taglia</button>`}</div>${blocks && !locked && !sw ? `<button id="swap">${icon('swap')}Sostituisci blocchi…</button>` : ''}` : ''}
      ${sw ? `<div class="card pad"><label class="f">Blocco da togliere<select id="from">${sw.blocks.map(([n, q]) => `<option value="${esc(n)}" ${n === sw.from ? 'selected' : ''}>${esc(n.replace(/^minecraft:/, ''))} (${fmt(q)})</option>`).join('')}</select></label><label class="f">Blocco nuovo<input id="to" list="blocks" autocomplete="off" spellcheck="false" placeholder="per esempio deepslate" value="${esc(sw.to)}"></label><div class="row"><button class="main grow" id="dosw">${icon('swap')}Sostituisci</button><button id="nosw">Annulla</button></div></div>` : ''}
      ${c ? `<div class="card pad">${clip}<div id="th"></div>${locked ? '' : `<button id="paste" class="${s ? '' : 'main'}">${icon('paste')}Incolla in questo mondo</button>`}</div>` : ''}
      ${locked ? `<div class="card pad"><p>Questo mondo è aperto dalla sua cartella: puoi copiare. Per incollare o tagliare serve una copia.</p><button id="dup">${icon('copy')}Crea una copia modificabile</button></div>` : ''}
      ${this.shelf.length ? `<section><p>Ritagli messi da parte</p><ul class="card">${this.shelf.map((x) => `<li class="item"><button class="line" data-clip="${x.id}">${x.thumb ? `<img class="mini" src="${x.thumb}" alt="">` : badge(x.kind === 'chunks' ? 'columns' : 'cube', '#8e8e93')}<span class="nm">${esc(x.name)}</span><small>${x.w} × ${x.l}${x.kind === 'chunks' ? ' chunk' : ''}</small></button>${ico('', 'trash', `Elimina ${x.name}`, `data-noclip="${x.id}"`)}</li>`).join('')}</ul></section>` : ''}
      <button id="load" ${locked ? 'hidden' : ''}>${icon('open')}Apri uno schematic</button><input type="file" id="file" accept=".schem,.schematic" hidden>
      ${this.undo.length ? `<button id="undo" title="${esc(`${this.undo[0].label}, ${new Date(this.undo[0].at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}`)}">${icon('undo')}<span class="nm">Annulla «${esc(this.undo[0].label)}»</span></button>` : ''}`;
    if ($('#th')) { if (this.thumb) { this.thumb.className = 'thumb'; $('#th').append(this.thumb); } else $('#th').remove(); }
    const on = (id, f, ev = 'onclick') => { const e = $(`#${id}`, p); if (e) e[ev] = (x) => f(e, x); };
    for (const b of p.querySelectorAll('#emode button')) b.onclick = () => {
      if (b.dataset.v === this.mode) return;
      if (s) this.sel = blocks ? { x0: s.x0 >> 4, z0: s.z0 >> 4, x1: s.x1 >> 4, z1: s.z1 >> 4 } : { x0: s.x0 * 16, z0: s.z0 * 16, x1: s.x1 * 16 + 15, z1: s.z1 * 16 + 15 };
      this.mode = b.dataset.v; this.render();
    };
    for (const k of ['x0', 'z0', 'x1', 'z1']) on(k, (e) => { this.swap = null; s[k] = Math.round(Number(e.value)); const o = k[0]; if (s[`${o}0`] > s[`${o}1`]) [s[`${o}0`], s[`${o}1`]] = [s[`${o}1`], s[`${o}0`]]; this.render(); }, 'onchange');
    ['y0', 'y1'].forEach((k, i) => on(k, (e) => { this.swap = null; this.y[i] = Math.round(Number(e.value)); this.y.sort((a, b) => a - b); this.render(); }, 'onchange'));
    on('dup', (b) => guard(b, () => { toast('Copio il mondo: può richiedere qualche minuto'); return this.app.duplicate(this.app.world); }));
    on('none', () => { this.sel = null; this.setTool(); this.render(); });
    on('copy', (b) => this.copy(b, false)); on('cut', (b) => this.copy(b, true));
    on('paste', () => { this.pasting = { set: false, y: c.origin?.[1] ?? 64 }; this.setTool(); this.render(); });
    on('no', () => { this.pasting = null; this.setTool(); this.render(); });
    on('px', (e) => { this.pasting.x = Math.round(Number(e.value)); this.pasting.z ??= 0; this.pasting.set = true; hint(''); this.render(); }, 'onchange');
    on('pz', (e) => { this.pasting.z = Math.round(Number(e.value)); this.pasting.x ??= 0; this.pasting.set = true; hint(''); this.render(); }, 'onchange');
    on('py', (e) => { this.pasting.y = Math.round(Number(e.value)); }, 'onchange');
    on('air', (e) => { this.skipAir = e.checked; }, 'onchange'); on('mobs', (e) => { this.mobs = e.checked; }, 'onchange');
    for (const b of p.querySelectorAll('[data-t]')) b.onclick = () => guard(b, () => this.turn(b.dataset.t));
    on('swap', (b) => guard(b, () => this.openSwap())); on('nosw', () => { this.swap = null; this.render(); }); on('from', (e) => { sw.from = e.value; }, 'onchange'); on('to', (e) => { sw.to = e.value; }, 'oninput'); on('dosw', (b) => guard(b, () => this.doSwap()));
    on('keep', (b) => guard(b, async () => { const name = await askName('Metti da parte il ritaglio', c.name, 'Salva'); if (!name) return; await job('clip-save', { name, thumb: this.small() }); this.shelf = (await api('clips')).clips; this.render(); toast(`«${name}» è fra i ritagli`); }));
    for (const b of p.querySelectorAll('[data-clip]')) b.onclick = () => guard(b, async () => {
      const x = this.shelf.find((q) => q.id === b.dataset.clip); this.clip = (await job('clip-load', { id: x.id })).clip; this.thumb = null;
      if (x.thumb) { const im = new Image(); im.src = x.thumb; await im.decode().then(() => { this.thumb = im; }, () => {}); } this.render(); toast(`«${x.name}» è negli appunti: scegli Incolla in questo mondo`);
    });
    for (const b of p.querySelectorAll('[data-noclip]')) b.onclick = () => guard(b, async () => { const x = this.shelf.find((q) => q.id === b.dataset.noclip); if (!await ask(`Eliminare «${x.name}»?`, 'Il ritaglio sparisce per sempre. I mondi non cambiano.', 'Elimina')) return; this.clip = (await api('clip-remove', { id: x.id })).clip; this.shelf = (await api('clips')).clips; if (!this.clip) this.thumb = null; this.render(); });
    on('ground', (b) => guard(b, async () => { const h = await this.app.store.heightWait(this.pasting.x + (c.w >> 1), this.pasting.z + (c.l >> 1)); if (h === null) throw new Error('Lì il terreno non è generato'); this.pasting.y = h + 1; this.render(); }));
    on('ok', (b) => guard(b, async () => {
      const r = await job('paste', { w: this.app.world, d: this.app.dim, at: { x: this.pasting.x, y: this.pasting.y, z: this.pasting.z }, skipAir: this.skipAir, mobs: this.mobs }, hint).finally(() => hint(''));
      this.pasting = null; this.sel = null; await this.changed();
      toast(`Incollato in ${fmt(r.chunks)} chunk.${r.missing ? ` ${fmt(r.missing)} chunk non generati sono stati saltati.` : ''}${r.olderVersion ? ' Il ritaglio è di una versione precedente: controlla i blocchi in gioco.' : ''}`);
    }));
    on('undo', (b) => guard(b, async () => { const r = await job('undo', { w: this.app.world }); await this.changed(); toast(`Annullato: ${r.undone}`); }));
    on('load', () => $('#file').click());
    on('file', (e) => guard(null, async () => { const f = e.files[0]; if (!f) return; this.clip = (await api(`schem?name=${encodeURIComponent(f.name.replace(/\.schem(atic)?$/, ''))}`, f)).clip; this.thumb = null; this.pasting = { set: false, y: 64 }; this.setTool(); this.render(); }), 'onchange');
    on('save', (b) => { if (globalThis.urbeLocal) guard(b, () => urbeLocal.schem()); else location.href = '/clip.schem'; });
    this.app.map.draw();
  }
  async copy(btn, cut) {
    const chunks = this.mode === 'chunks', sel = chunks ? this.sel : { ...this.sel, y0: this.y[0], y1: this.y[1] };
    if (cut && !await ask('Tagliare la selezione?', chunks ? 'I chunk finiscono negli appunti e vengono tolti da questo mondo. Minecraft li rigenererà come terreno nuovo quando ci tornerai. Puoi annullare.' : 'I blocchi finiscono negli appunti e al loro posto resta aria. Puoi annullare.', 'Taglia')) return;
    await guard(btn, async () => {
      this.snapshot(); this.clip = (await job('copy', { w: this.app.world, d: this.app.dim, mode: this.mode, sel, cut }, hint).finally(() => hint(''))).clip;
      if (cut) { this.sel = null; await this.changed(); } else this.render();
      toast(cut ? 'Tagliato: è negli appunti.' : 'Copiato. Puoi cambiare mondo e incollare.');
    });
  }
  async changed() { await this.app.reloadRegions(); await this.refreshUndo(); this.setTool(); this.render(); }
}
