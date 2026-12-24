/* Sezione 4: cercare nel mondo, misurare, esportare la mappa, alleggerire il mondo. Tutto parte solo su richiesta. */
import { $, ask, badge, esc, fmt, guard, hint, ico, icon, job, toast } from './ui.js';

const FIND = { casse: ['Casse', 'chest', '#a2845e'], cartelli: ['Cartelli', 'sign', '#0a84ff'], spawner: ['Spawner', 'cage', '#ff453a'], blocco: ['Un blocco', 'cube', '#30a46c'] };
const MENU = { find: ['Cerca nel mondo', 'search', '#0a84ff'], measure: ['Misura', 'ruler', '#f08c00'], image: ['Esporta immagine', 'image', '#30a46c'], prune: ['Alleggerisci il mondo', 'broom', '#af52de'] };
const TIMES = [[0, 'mai visitati'], [10, 'meno di 10 secondi'], [30, 'meno di 30 secondi'], [60, 'meno di 1 minuto'], [300, 'meno di 5 minuti'], [900, 'meno di 15 minuti'], [3600, 'meno di 1 ora']];
const SHOWN = 5000, AT_ONCE = globalThis.urbeLocal ? 3 : 2; // poche ricerche insieme: la mappa ha la precedenza

export class ToolsSection {
  constructor(app) { this.app = app; this.tool = null; this.kind = 'casse'; this.q = ''; this.names = true; this.area = 'all'; this.max = 0; this.margin = 4; this.guard = true; this.clear(); }
  clear() { this.stop(); this.res = null; this.pts = []; this.scan = null; this.pick = null; this.prog = null; }
  stop() { this.run?.abort(); this.run = null; }
  enter() { this.setTool(); this.render(); }
  leave() { this.stop(); this.prog = null; this.app.map.tool = null; hint(''); }
  worldChanged() { this.clear(); this.setTool(); this.render(); }
  key(e) { if (e.key === 'Escape') { if (this.tool === 'measure' && this.pts.length) { this.pts = []; this.render(); } else this.open(null); } else if (e.key === 'Backspace' && this.tool === 'measure') { e.preventDefault(); this.pts.pop(); this.render(); } }
  open(t) { this.stop(); this.prog = null; this.tool = t; this.setTool(); this.render(); }
  setTool() {
    const m = this.app.map; hint(this.tool === 'measure' && !this.pts.length ? 'Clicca i punti da misurare' : '');
    if (this.tool === 'measure') m.tool = { click: (p) => { this.pts.push(p.map(Math.floor)); hint(''); this.render(); } };
    else if (this.tool === 'find') m.tool = { click: (p) => { const near = (this.res?.list || []).map((h) => [Math.hypot(h[0] - p[0], h[2] - p[1]) * m.s, h]).sort((a, b) => a[0] - b[0])[0]; this.pick = near && near[0] < 14 ? near[1] : null; this.render(); } };
    else m.tool = null;
  }

  /** Esamina le regioni una alla volta, dalla più vicina a ciò che si guarda; each(regione, risposta). */
  async sweep(kind, q, each) {
    this.stop(); const run = this.run = new AbortController(), m = this.app.map, st = this.app.store, d = (r) => Math.hypot(r.x * 512 + 256 - m.x, r.z * 512 + 256 - m.z);
    const todo = [...st.regions.values()].sort((a, b) => d(a) - d(b)), of = todo.length; let n = 0, at = 0, failed = 0; this.prog = [0, of]; this.render();
    const next = async () => {
      while (at < of && !run.signal.aborted) {
        const r = todo[at++], u = `/scan?${new URLSearchParams({ w: st.world, d: st.dim, x: r.x, z: r.z, k: kind, q })}`;
        const res = await fetch(u, { signal: run.signal }).then(async (a) => { const j = await a.json(); if (!a.ok) throw new Error(j.error); return j; }).catch((e) => { if (run.signal.aborted) return null; if (/^Scrivi/.test(e.message)) { run.abort(); throw e; } return { fail: true }; });
        if (!res || run.signal.aborted) return; if (res.fail) failed++; else each(r, res); this.prog = [++n, of]; this.progress(); this.app.map.draw();
      }
    };
    try { await Promise.all(Array.from({ length: AT_ONCE }, next)); } finally { if (this.run === run) { this.run = null; this.prog = null; } }
    if (failed) toast(`${fmt(failed)} regioni non si leggono: sono state saltate`); return !run.signal.aborted;
  }
  /** Aggiorna solo l'avanzamento: ridisegnare tutto il pannello a ogni regione toglierebbe il cursore. */
  progress() { const p = $('#pg'); if (!p || !this.prog) return; p.value = this.prog[0]; p.max = this.prog[1]; $('#pgt').textContent = `${fmt(this.prog[0])} di ${fmt(this.prog[1])} regioni${this.res ? `, ${fmt(this.res.n)} trovati` : ''}`; }

  // ------------------------------------------------------------------ cerca
  async find() {
    if (this.kind === 'blocco' && !this.q.trim()) throw new Error('Scrivi il nome di un blocco, per esempio diamond_ore');
    const res = this.res = { n: 0, list: [], kind: this.kind, bad: 0 }; this.pick = null;
    const whole = await this.sweep(this.kind, this.q, (r, a) => { res.n += a.n; res.bad += a.bad; if (res.list.length < SHOWN) res.list.push(...a.list.slice(0, SHOWN - res.list.length)); });
    if (this.res !== res) return; const m = this.app.map; res.part = !whole; res.list.sort((a, b) => Math.hypot(a[0] - m.x, a[2] - m.z) - Math.hypot(b[0] - m.x, b[2] - m.z)); if (this.app.tab === 'tools') this.render();
    if (res.bad) toast(`${fmt(res.bad)} chunk non si leggono: sono stati saltati`);
  }

  // ---------------------------------------------------------------- immagine
  /** Il rettangolo da esportare, in blocchi. */
  rect() {
    if (this.area === 'view') { const m = this.app.map, [l, t, b] = m.pad(); const x0 = m.x - (m.w / 2 - l) / m.s, z0 = m.z - m.h / 2 / m.s, z1 = m.z + (m.h / 2 - b) / m.s; return [x0, z0, m.x + m.w / 2 / m.s, z1].map(Math.round); }
    const g = this.app.fitAreaOf(); return g ? [g.x0 * 512, g.z0 * 512, g.x1 * 512 + 512, g.z1 * 512 + 512] : null;
  }
  scale() { const r = this.rect(); if (!r) return null; const w = r[2] - r[0], h = r[3] - r[1]; return [1, 1 / 4, 1 / 16, 1 / 64].find((k) => w * k <= 16000 && h * k <= 16000 && w * h * k * k <= 64e6) || 1 / 64; }
  async image() {
    const r = this.rect(), k = this.scale(), app = this.app, st = app.store; if (!r) throw new Error('Qui non c’è niente da esportare');
    const W = Math.max(1, Math.round((r[2] - r[0]) * k)), H = Math.max(1, Math.round((r[3] - r[1]) * k)), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); if (!g) throw new Error('L’immagine è troppo grande per questo browser');
    const todo = [...st.regions.values()].filter((q) => q.x * 512 < r[2] && q.x * 512 + 512 > r[0] && q.z * 512 < r[3] && q.z * 512 + 512 > r[1]), s = k === 1 ? 512 : k === 1 / 4 ? 128 : 32, of = todo.length; let at = 0, n = 0, miss = 0;
    const next = async () => { while (at < of) { const q = todo[at++]; try { const a = await fetch(st.url('map', q, s, st.view)); if (!a.ok) throw 0; const im = await createImageBitmap(await a.blob()), x = Math.round((q.x * 512 - r[0]) * k), z = Math.round((q.z * 512 - r[1]) * k); g.drawImage(im, x, z, Math.round((q.x * 512 + 512 - r[0]) * k) - x, Math.round((q.z * 512 + 512 - r[1]) * k) - z); im.close(); } catch { miss++; } hint(`Compongo l’immagine: ${Math.round(++n / of * 100)}%`); } };
    try { await Promise.all([next(), next(), next(), next()]); } finally { hint(''); }
    const u = Math.max(1, Math.min(6, Math.max(W, H) / 2000)), sc = k / u, map = { s: sc, w: W / u, h: H / u, px: (x, z) => [(x - r[0]) * sc, (z - r[1]) * sc] }; // scritte leggibili anche sulle immagini grandi
    if (this.names) { const sel = app.topo.sel; app.topo.sel = null; g.save(); g.scale(u, u); app.topo.draw(g, map); app.points.draw(g, map); g.restore(); app.topo.sel = sel; }
    const b = await new Promise((y) => { c.toBlob(y, 'image/png'); }); if (!b) throw new Error('L’immagine è troppo grande per questo browser: scegli «Quello che vedo»');
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${app.here?.name || 'mappa'}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    toast(`Immagine di ${fmt(W)} × ${fmt(H)} pixel${miss ? `. ${fmt(miss)} regioni non si leggono` : ''}`);
  }

  // --------------------------------------------------------------- alleggerisci
  async analyse() {
    const scan = { regs: new Map(), bad: 0 }, pts = await this.app.points.load(); this.scan = null; // letti e nascita del mondo non si toccano mai
    const whole = await this.sweep('tempo', '', (r, a) => { scan.regs.set(`${r.x},${r.z}`, { x: r.x, z: r.z, m: r.m, time: a.time, size: a.size }); scan.bad += a.bad; });
    if (!whole || this.app.tab !== 'tools') return; scan.whole = scan.regs.size === this.app.store.regions.size; scan.pts = pts; this.scan = scan; this.choose(); this.render();
  }
  /** Quali chunk togliere: poco visitati e lontani almeno `margin` chunk da quelli da tenere. */
  choose() {
    const { regs, pts } = this.scan, dim = this.app.dim, keep = new Map(), m = this.margin; let was, wx, wz, a;
    const cell = (all, x, z) => { if (all !== was || x >> 5 !== wx || z >> 5 !== wz) { was = all; wx = x >> 5; wz = z >> 5; const k = `${wx},${wz}`; a = all.get(k); if (!a) all.set(k, a = new Uint8Array(1024)); } return [a, (z & 31) * 32 + (x & 31)]; };
    const put = (x, z) => { const [a, i] = cell(keep, x, z); a[i] = 1; }, box = (x0, z0, x1, z1) => { for (const g of regs.values()) for (let z = Math.max(z0, g.z * 32); z <= Math.min(z1, g.z * 32 + 31); z++) for (let x = Math.max(x0, g.x * 32); x <= Math.min(x1, g.x * 32 + 31); x++) put(x, z); };
    for (const g of regs.values()) g.time.forEach((t, i) => { if (t === null || (this.max ? t >= this.max : t > 0)) put(g.x * 32 + (i & 31), g.z * 32 + (i >> 5)); });
    const round = (p, r) => { if (p?.dim === dim) box((p.x >> 4) - r, (p.z >> 4) - r, (p.x >> 4) + r, (p.z >> 4) + r); };
    round(pts?.spawn, 12); for (const p of pts?.players || []) { round(p.bed, 6); round(p, 6); }
    if (this.guard) for (const f of this.app.topo.here) {
      const C = f.points.map((p) => p.map((v) => Math.floor(v / 16)));
      if (f.kind === 'via') C.forEach((p, i) => { const o = C[Math.max(0, i - 1)], n = Math.max(Math.abs(p[0] - o[0]), Math.abs(p[1] - o[1])) || 1; for (let j = 0; j <= n; j++) { const x = Math.round(o[0] + (p[0] - o[0]) * j / n), z = Math.round(o[1] + (p[1] - o[1]) * j / n); box(x - 1, z - 1, x + 1, z + 1); } });
      else box(Math.min(...C.map((p) => p[0])), Math.min(...C.map((p) => p[1])), Math.max(...C.map((p) => p[0])), Math.max(...C.map((p) => p[1])));
    }
    // Il margine si allarga prima in orizzontale e poi in verticale: molto più rapido che chunk per chunk.
    const grow = (from, dx, dz) => { const out = new Map(); for (const [k, src] of from) { const [rx, rz] = k.split(',').map(Number); for (let i = 0; i < 1024; i++) if (src[i]) { const x = rx * 32 + (i & 31), z = rz * 32 + (i >> 5), next = (dx ? i & 31 : i >> 5) && src[i - dx - dz * 32]; for (let j = next ? m : -m; j <= m; j++) { const [b, q] = cell(out, x + dx * j, z + dz * j); b[q] = 1; } } } return out; };
    const kept = m ? grow(grow(keep, 1, 0), 0, 1) : keep, res = { n: 0, all: 0, size: 0, full: 0, list: [], pics: [] };
    for (const [k, g] of regs) {
      const a = kept.get(k), cut = new Uint8Array(1024); let n = 0, c = null, im = null;
      for (let i = 0; i < 1024; i++) { if (g.time[i] === -1) continue; res.all++; res.full += g.size[i]; if (a?.[i]) continue; cut[i] = 1; n++; res.size += g.size[i]; }
      if (!n) continue; res.n += n; let bits = ''; for (let i = 0; i < 1024; i += 4) bits += (cut[i] | cut[i + 1] << 1 | cut[i + 2] << 2 | cut[i + 3] << 3).toString(16); res.list.push({ x: g.x, z: g.z, m: g.m, bits });
      c = document.createElement('canvas'); c.width = c.height = 32; const q = c.getContext('2d'); im = q.createImageData(32, 32); for (let i = 0; i < 1024; i++) if (cut[i]) im.data.set([255, 59, 48, 150], i * 4); q.putImageData(im, 0, 0); res.pics.push([g.x, g.z, c]);
    }
    this.cut = res; this.app.map.draw();
  }
  async prune() {
    const c = this.cut;
    if (!await ask(`Togliere ${fmt(c.n)} chunk?`, 'Minecraft li rigenererà come terreno nuovo quando qualcuno ci tornerà: ciò che vi era costruito si perde. Fra terreno vecchio e nuovo possono restare dei gradini. Puoi annullare.', 'Togli')) return;
    const r = await job('prune', { w: this.app.world, d: this.app.dim, list: c.list }, hint).finally(() => hint('')); this.scan = this.cut = null;
    await this.app.reloadRegions(); this.render();
    toast(`${fmt(r.chunks)} chunk tolti`, 'Annulla', () => guard(null, async () => { await job('undo', { w: this.app.world }); await this.app.reloadRegions(); this.render(); toast('Annullato'); }));
  }

  // ----------------------------------------------------------------- disegno
  draw(g, map) {
    if (this.tool === 'find' && this.res) {
      const c = FIND[this.res.kind][2], dot = (h, r) => { const [x, y] = map.px(h[0] + 0.5, h[2] + 0.5); if (x < -20 || y < -20 || x > map.w + 20 || y > map.h + 20) return; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); };
      g.fillStyle = c; g.strokeStyle = '#fff'; g.lineWidth = 1.5; for (const h of this.res.list) dot(h, 4.5);
      if (this.pick) { g.lineWidth = 3; dot(this.pick, 8); const [x, y] = map.px(this.pick[0] + 0.5, this.pick[2] + 0.5); this.app.topo.label(g, this.pick[3].slice(0, 60), x, y - 20, 'luogo'); }
    }
    if (this.tool === 'prune' && this.scan && this.cut) { g.imageSmoothingEnabled = false; for (const [x, z, c] of this.cut.pics) { const [a, b] = map.px(x * 512, z * 512), s = 512 * map.s; if (a < map.w && b < map.h && a + s > 0 && b + s > 0) g.drawImage(c, a, b, s, s); } }
    if (this.tool === 'measure' && this.pts.length) {
      const P = this.pts.map((p) => map.px(p[0] + 0.5, p[1] + 0.5)); g.lineJoin = 'round'; g.beginPath(); P.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p)));
      if (P.length > 2) { g.closePath(); g.fillStyle = '#ff9f0a2e'; g.fill(); g.setLineDash([6, 6]); g.strokeStyle = '#ff9f0a'; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]); g.beginPath(); P.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); }
      g.strokeStyle = '#000a'; g.lineWidth = 5; g.stroke(); g.strokeStyle = '#ff9f0a'; g.lineWidth = 3; g.stroke(); g.fillStyle = '#fff'; for (const p of P) { g.beginPath(); g.arc(...p, 4.5, 0, 7); g.fill(); g.stroke(); }
      P.forEach((p, i) => { if (!i) return; const o = P[i - 1]; if (Math.hypot(p[0] - o[0], p[1] - o[1]) > 50) this.app.topo.label(g, fmt(Math.round(this.len(i))), (p[0] + o[0]) / 2, (p[1] + o[1]) / 2 - 12, 'via'); });
    }
  }
  len(i) { const [a, b] = [this.pts[i - 1], this.pts[i]]; return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  // ----------------------------------------------------------------- pannello
  render() {
    if (this.app.tab !== 'tools') return; const p = $('#panel'), t = this.tool, head = t && `<div class="row">${ico('back', 'back', 'Indietro')}<h2 class="grow">${MENU[t][0]}</h2></div>`;
    const prog = this.prog ? `<div><progress id="pg" value="${this.prog[0]}" max="${this.prog[1]}"></progress><p id="pgt" role="status"></p></div><button id="stop">Ferma</button>` : '';
    if (!t) p.innerHTML = `<div class="card">${Object.entries(MENU).map(([k, [n, i, c]]) => `<button class="line" data-m="${k}">${badge(i, c)}<span class="nm">${n}</span></button>`).join('')}</div>`;
    else p.innerHTML = head + this[`${t}Panel`](prog);
    this.progress();
    const on = (id, f, ev = 'onclick') => { const e = $(`#${id}`, p); if (e) e[ev] = () => f(e); };
    for (const b of p.querySelectorAll('[data-m]')) b.onclick = () => this.open(b.dataset.m);
    on('back', () => this.open(null)); on('stop', () => { this.stop(); this.prog = null; this.render(); });
    for (const b of p.querySelectorAll('[data-f]')) b.onclick = () => { this.stop(); this.prog = null; this.res = null; this.kind = b.dataset.f; this.q = ''; this.render(); if (this.kind === 'blocco') this.app.edit.names(); };
    on('fq', (e) => { this.q = e.value; }, 'oninput'); const form = $('#ff2', p); if (form) form.onsubmit = (e) => { e.preventDefault(); guard(null, () => this.find()).then(() => { if (!this.run) this.render(); }); };
    for (const b of p.querySelectorAll('[data-h]')) b.onclick = () => { this.pick = this.res.list[b.dataset.h]; this.app.map.center(this.pick[0], this.pick[2], Math.max(this.app.map.s, 2)); };
    on('undo1', () => { this.pts.pop(); this.setTool(); this.render(); }); on('none', () => { this.pts = []; this.setTool(); this.render(); });
    for (const b of p.querySelectorAll('[data-a]')) b.onclick = () => { this.area = b.dataset.a; this.render(); }; on('nn', (e) => { this.names = e.checked; }, 'onchange'); on('exp', (b) => guard(b, () => this.image()));
    on('ana', (b) => guard(b, () => this.analyse())); on('max', (e) => { this.max = Number(e.value); this.choose(); this.render(); }, 'onchange'); on('mar', (e) => { this.margin = Math.max(0, Math.min(32, Math.round(Number(e.value)) || 0)); this.choose(); this.render(); }, 'onchange'); on('grd', (e) => { this.guard = e.checked; this.choose(); this.render(); }, 'onchange');
    on('cut', (b) => guard(b, () => this.prune())); on('dup', (b) => guard(b, () => { toast('Copio il mondo: può richiedere qualche minuto'); return this.app.duplicate(this.app.world); }));
    this.app.map.draw();
  }
  findPanel(prog) {
    const r = this.res, b = this.kind === 'blocco';
    return `<div class="tiles four">${Object.entries(FIND).map(([k, [n, i]]) => `<button data-f="${k}" aria-pressed="${k === this.kind}">${icon(i)}${n}</button>`).join('')}</div>
      <form class="row" id="ff2"><input id="fq" class="grow" autocomplete="off" spellcheck="false" ${b ? 'list="blocks"' : ''} aria-label="${b ? 'Nome del blocco' : 'Testo da cercare'}" placeholder="${{ casse: 'Tutte, o per esempio barile', cartelli: 'Tutti, o una parola scritta', spawner: 'Tutti, o per esempio zombie', blocco: 'per esempio diamond_ore' }[this.kind]}" value="${esc(this.q)}"><button class="main" ${this.prog ? 'disabled' : ''}>Cerca</button></form>${prog}
      ${r && !this.prog ? `<p>${r.n ? `${fmt(r.n)} ${r.n === 1 ? 'trovato' : 'trovati'}${r.part ? ' fin qui' : ''}${r.n > r.list.length ? `, sulla mappa ${fmt(r.list.length)}` : ''}${r.n > 1 ? '. I più vicini:' : ''}` : 'Non ho trovato niente.'}</p>${r.list.length ? `<ul class="card">${r.list.slice(0, 200).map((h, i) => `<li><button class="line" data-h="${i}"><p title="${esc(h[3])}">${esc(h[3])}</p><small>${h[0]} ${h[1]} ${h[2]}</small></button></li>`).join('')}</ul>` : ''}` : ''}`;
  }
  measurePanel() {
    const P = this.pts, n = P.length; if (!n) return '<p>Clicca due punti per la distanza, tre o più per l’area.</p>';
    let L = 0, A = 0; for (let i = 1; i < n; i++) L += this.len(i); for (let i = 0, j = n - 1; i < n; j = i++) A += P[j][0] * P[i][1] - P[i][0] * P[j][1];
    const last = P[n - 1], dim = this.app.dim, k = dim === 'overworld' ? 1 / 8 : dim === 'the_nether' ? 8 : 0, row = (a, b) => `<div class="line"><span class="nm">${a}</span><small>${b}</small></div>`;
    return `<div class="card">${n > 1 ? row('Distanza', `${fmt(Math.round(L))} blocchi`) : ''}${n === 2 ? row('Lungo X e Z', `${fmt(Math.abs(P[1][0] - P[0][0]))} e ${fmt(Math.abs(P[1][1] - P[0][1]))}`) : ''}${n > 2 ? row('Area', `${fmt(Math.round(Math.abs(A) / 2))} blocchi²`) : ''}${row('Ultimo punto', `X ${last[0]}, Z ${last[1]}`)}${k ? row(k < 1 ? 'Nel Nether' : 'In superficie', `X ${Math.floor(last[0] * k)}, Z ${Math.floor(last[1] * k)}`) : ''}</div>
      <div class="row"><button class="grow" id="undo1">${icon('undo')}Togli l’ultimo</button><button class="grow" id="none">Ricomincia</button></div>`;
  }
  imagePanel() {
    const r = this.rect(), k = this.scale();
    return `<div class="seg"><button data-a="all" aria-pressed="${this.area === 'all'}">Area principale</button><button data-a="view" aria-pressed="${this.area === 'view'}">Quello che vedo</button></div>
      <label class="row"><span class="grow">Con i nomi e i punti visibili</span><input type="checkbox" id="nn" ${this.names ? 'checked' : ''}></label>
      ${r ? `<p>${fmt(Math.round((r[2] - r[0]) * k))} × ${fmt(Math.round((r[3] - r[1]) * k))} pixel, ${k === 1 ? 'un pixel per blocco' : `un pixel ogni ${1 / k} blocchi`}, con l’aspetto scelto nel menu dei layer.</p>` : ''}<button class="main" id="exp">${icon('down')}Salva in PNG</button>`;
  }
  prunePanel(prog) {
    const s = this.scan, c = this.cut, locked = this.app.here?.linked;
    if (prog) return prog;
    if (!s) return `<p>Trova i chunk dove i giocatori non sono quasi mai stati, per toglierli e ridurre il peso del mondo. L’analisi non cambia niente.</p><button class="main" id="ana">${icon('search')}Analizza</button>`;
    return `<label class="f">Togli i chunk<select id="max" class="pick">${TIMES.map(([v, n]) => `<option value="${v}" ${v === this.max ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="f">Margine da tenere attorno ai chunk vissuti<input type="number" id="mar" min="0" max="32" value="${this.margin}"></label>
      <label class="row"><span class="grow">Proteggi i luoghi con un nome</span><input type="checkbox" id="grd" ${this.guard ? 'checked' : ''}></label>
      <div class="card pad"><h2>${c.n ? `${fmt(c.n)} chunk su ${fmt(c.all)}` : 'Niente da togliere'}</h2><p>${c.n ? `In rosso sulla mappa: circa ${fmt(Math.max(1, Math.round(c.size / 1e6)))} MB su ${fmt(Math.max(1, Math.round(c.full / 1e6)))}. ` : ''}Restano sempre la nascita del mondo, i letti e i giocatori.${s.bad ? ` ${fmt(s.bad)} chunk illeggibili non si toccano.` : ''}${s.whole ? '' : ' Alcune regioni non si leggono e restano come sono.'}</p>
      ${locked ? `<p>Questo mondo è aperto dalla sua cartella. Per togliere i chunk serve una copia.</p><button id="dup">${icon('copy')}Crea una copia modificabile</button>` : `<button id="cut" class="red" ${c.n ? '' : 'disabled'}>${icon('trash')}Togli questi chunk</button>`}</div>`;
  }
}
