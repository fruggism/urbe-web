/* Sezione 3: nomi a zone, vie, palazzi e luoghi. */
import { $, api, askName, badge, guard, esc, fmt, hint, ico, icon, toast } from './ui.js';
export const KINDS = { zona: ['Zona', 'Zone', '#28a745'], via: ['Via', 'Vie', '#f08c00'], palazzo: ['Palazzo', 'Palazzi', '#af52de'], luogo: ['Luogo', 'Luoghi', '#0a84ff'] };
const MIN = { zona: 3, via: 2, palazzo: 3 };

export class TopoSection {
  constructor(app) { this.app = app; this.f = []; this.hide = new Set((localStorage.urbeLayer || '').split(',').filter((k) => KINDS[k])); this.sel = null; }
  async load() { await this.flush(); this.owner = this.app.world; this.take(this.app.world ? await api(`topo?w=${encodeURIComponent(this.app.world)}`) : { features: [] }); }
  /** sets c'è solo quando le topografie stanno in una cartella a parte e si abbinano ai mondi. */
  take({ features, set, sets }) { this.f = features; this.set = set ?? null; this.sets = sets; this.sel = null; this.draft = null; }
  async pair(what) { await this.flush(); if (this.dirty) { this.render(); return; } this.take(await api('topo-pair', { w: this.owner, ...what })); this.setTool(); this.render(); }
  /** Visibilità dei tipi: una sola scelta, valida in ogni sezione, in 2D e in 3D, e ricordata. */
  show(kinds, on) { for (const k of kinds) if (on) this.hide.delete(k); else this.hide.add(k); localStorage.urbeLayer = [...this.hide].join(','); this.app.redraw(); }
  save() { this.dirty = true; clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 400); }
  async flush() {
    // Un salvataggio alla volta: il primo può creare la topografia, e il secondo deve usare quella.
    clearTimeout(this.timer); while (this.saving) await this.saving; if (!this.dirty) return; this.dirty = false;
    this.saving = this.write(); try { await this.saving; } finally { this.saving = null; }
  }
  async write() {
    try { const r = await api(`topo?w=${encodeURIComponent(this.owner)}`, { features: this.f, set: this.set }); if (this.sets && r.set !== this.set) { this.set = r.set; this.sets = [...this.sets, r.set]; if (this.app.tab === 'topo' && !this.sel && !this.draft) this.render(); } } catch (e) { this.dirty = true; toast(`Nomi non salvati: ${e.message}`, 'Riprova', () => this.flush()); }
  }
  enter() { this.setTool(); this.render(); }
  leave() { this.draft = null; this.sel = null; this.app.map.tool = null; hint(''); this.flush(); }
  worldChanged() { this.sel = null; this.draft = null; this.setTool(); this.render(); }
  get here() { return this.f.filter((a) => a.dim === this.app.dim); }

  begin(kind) { this.app.setMode('2d'); this.draft = { kind, points: [] }; this.sel = null; this.setTool(); this.render(); this.app.map.c.focus(); }
  finish() {
    const d = this.draft; if (!d) return;
    const pts = d.points.filter((p, i) => !i || p[0] !== d.points[i - 1][0] || p[1] !== d.points[i - 1][1]);
    if (pts.length < (MIN[d.kind] || 1)) { toast(`Servono almeno ${MIN[d.kind]} punti`); return; }
    const a = { id: crypto.randomUUID?.() || String(Math.random()).slice(2), kind: d.kind, dim: this.app.dim, name: '', note: '', color: KINDS[d.kind][2], points: pts, ...(d.kind === 'via' ? { width: 5 } : {}) };
    this.f.push(a); this.draft = null; this.sel = a; this.save(); this.setTool(); this.render(); $('#nm')?.focus();
  }
  setTool() {
    const map = this.app.map, d = this.draft, round = (p) => p.map(Math.round);
    if (d) {
hint({ zona: 'Clicca i vertici, doppio clic per chiudere', via: 'Clicca lungo la via, doppio clic per finire', palazzo: 'Trascina un rettangolo, oppure clicca i vertici', luogo: 'Clicca il punto' }[d.kind]);
      let a = null;
      map.tool = {
        down: (p) => { if (d.kind !== 'palazzo' || d.points.length) return false; a = round(p); return true; },
        move: (p) => { d.cur = round(p); if (a && map.moved) { const b = d.cur; d.rect = [a, [b[0], a[1]], b, [a[0], b[1]]]; } },
        up: (p, moved) => { if (a && moved && d.rect && d.rect[0][0] !== d.rect[2][0] && d.rect[0][1] !== d.rect[2][1]) { d.points = d.rect; a = null; this.finish(); } a = null; d.rect = null; },
        cancelDrag: () => { a = null; d.rect = null; },
        click: (p) => { d.points.push(round(p)); if (d.kind === 'luogo') this.finish(); },
        dbl: () => this.draft && this.finish(),
      };
    } else {
      hint('');
      let v = -1;
      map.tool = {
        down: (p) => { if (!this.sel) return false; v = this.sel.points.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) * map.s < 10); return v >= 0; },
        move: (p) => { if (v >= 0 && map.moved) this.sel.points[v] = round(p); },
        up: (p, moved) => { if (v >= 0 && moved) this.save(); v = -1; },
        cancelDrag: () => { v = -1; },
        click: (p) => { this.sel = this.hit(p); this.render(); },
      };
    }
  }
  key(e) {
    if (!this.draft) return;
    if (e.key === 'Escape') { this.draft = null; this.setTool(); this.render(); } else if (e.key === 'Enter') { e.preventDefault(); this.finish(); } else if (e.key === 'Backspace') { e.preventDefault(); this.draft.points.pop(); this.app.map.draw(); }
  }
  hit(p) {
    const s = this.app.map.s, near = (a) => {
      if (a.kind === 'luogo') return Math.hypot(a.points[0][0] - p[0], a.points[0][1] - p[1]) * s < 14;
      if (a.kind === 'via') return a.points.some((q, i) => { if (!i) return false; const o = a.points[i - 1], dx = q[0] - o[0], dz = q[1] - o[1], t = Math.max(0, Math.min(1, ((p[0] - o[0]) * dx + (p[1] - o[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(o[0] + t * dx - p[0], o[1] + t * dz - p[1]) < Math.max(a.width / 2, 7 / s); });
      let c = false; for (let i = 0, j = a.points.length - 1; i < a.points.length; j = i++) { const [x, z] = a.points[i], [u, w] = a.points[j]; if ((z > p[1]) !== (w > p[1]) && p[0] < (u - x) * (p[1] - z) / (w - z) + x) c = !c; } return c;
    };
    const vis = this.here.filter((a) => !this.hide.has(a.kind));
    for (const k of ['luogo', 'via', 'palazzo', 'zona']) { const r = vis.findLast((a) => a.kind === k && near(a)); if (r) return r; }
    return null;
  }
  center(a) {
    if (a.kind === 'via') { // punto a metà percorso
      const L = a.points.map((p, i) => (i ? Math.hypot(p[0] - a.points[i - 1][0], p[1] - a.points[i - 1][1]) : 0)); let h = L.reduce((x, y) => x + y, 0) / 2;
      for (let i = 1; i < L.length; i++) { if (h <= L[i]) { const t = h / (L[i] || 1), o = a.points[i - 1], q = a.points[i]; return [o[0] + (q[0] - o[0]) * t, o[1] + (q[1] - o[1]) * t, Math.atan2(q[1] - o[1], q[0] - o[0])]; } h -= L[i]; }
    }
    let x = 0, z = 0, A = 0; const P = a.points;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const c = P[j][0] * P[i][1] - P[i][0] * P[j][1]; A += c; x += (P[j][0] + P[i][0]) * c; z += (P[j][1] + P[i][1]) * c; }
    return Math.abs(A) > 1 ? [x / (3 * A), z / (3 * A)] : [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
  }
  label(g, text, x, y, kind, angle = 0) {
    g.save(); g.translate(x, y); if (Math.abs(angle) > Math.PI / 2) angle += Math.PI; g.rotate(angle); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.font = kind === 'zona' ? '700 16px -apple-system,"SF Pro Display","Helvetica Neue",sans-serif' : `600 ${kind === 'via' ? 12 : 13}px -apple-system,"SF Pro Text","Helvetica Neue",sans-serif`;
    if (kind === 'zona') g.letterSpacing = '.5px';
    g.lineWidth = 4; g.strokeStyle = '#111c'; g.strokeText(text, 0, 0); g.fillStyle = '#fff'; g.fillText(text, 0, 0); g.restore();
  }
  draw(g, map) {
    const path = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const q = map.px(...p); if (i) g.lineTo(...q); else g.moveTo(...q); }); if (close) g.closePath(); };
    const vis = this.here.filter((a) => !this.hide.has(a.kind));
    g.lineJoin = g.lineCap = 'round';
    for (const k of ['zona', 'palazzo', 'via', 'luogo']) for (const a of vis) {
      if (a.kind !== k) continue; const on = a === this.sel;
      if (k === 'luogo') { const [x, y] = map.px(...a.points[0]); g.beginPath(); g.arc(x, y, on ? 8 : 6, 0, 7); g.fillStyle = a.color; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke(); continue; }
      path(a.points, k !== 'via');
      if (k === 'via') { const w = Math.max(2.5, a.width * map.s); g.globalAlpha = 0.65; g.lineWidth = w + (on ? 5 : 2); g.strokeStyle = on ? '#fff' : '#222'; g.stroke(); g.lineWidth = w; g.strokeStyle = a.color; g.stroke(); g.globalAlpha = 1; } else { g.fillStyle = a.color + (k === 'zona' ? '2b' : '66'); g.fill(); g.lineWidth = on ? 4 : 2; g.strokeStyle = a.color; if (k === 'zona' && !on) g.setLineDash([9, 6]); g.stroke(); g.setLineDash([]); }
    }
    for (const a of vis) {
      if (!a.name) continue; const c = this.center(a), [x, y] = map.px(c[0], c[1]);
      if (a.kind === 'luogo') { if (map.s > 0.12 || a === this.sel) this.label(g, a.name, x, y - 17, 'luogo'); continue; }
      const xs = a.points.map((p) => p[0]), zs = a.points.map((p) => p[1]), px = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * map.s;
      if (px > (a.kind === 'zona' ? 40 : 34) || a === this.sel) this.label(g, a.name, x, y, a.kind, c[2] || 0);
    }
    if (this.sel && this.sel.kind !== 'luogo' && this.app.tab === 'topo') for (const p of this.sel.points) { const [x, y] = map.px(...p); g.fillStyle = '#fff'; g.strokeStyle = '#222'; g.lineWidth = 1.5; g.fillRect(x - 4, y - 4, 8, 8); g.strokeRect(x - 4, y - 4, 8, 8); }
    const d = this.draft;
    if (d) { const pts = d.rect || (d.cur && d.kind !== 'luogo' ? [...d.points, d.cur] : d.points); if (pts.length) { path(pts, !!d.rect || (d.kind !== 'via' && pts.length > 2)); g.lineWidth = 3; g.strokeStyle = '#0a84ff'; g.stroke(); } }
  }
  draw3d(g, v) {
    const R = Math.max(500, v.dist * 3), y = (x, z) => (v.ground(x, z) ?? v.t.y) + 2; g.lineJoin = 'round';
    for (const a of this.here) {
      if (this.hide.has(a.kind)) continue; const c = this.center(a); if (Math.hypot(c[0] - v.t.x, c[1] - v.t.z) > R) continue;
      if (a.kind !== 'luogo') {
        g.beginPath(); let pen = false; const P = a.kind === 'via' ? a.points : [...a.points, a.points[0]];
        for (let i = 1; i < P.length; i++) { const n = Math.min(200, Math.ceil(Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]) / 8)) || 1; for (let k = 0; k <= n; k++) { const x = P[i - 1][0] + (P[i][0] - P[i - 1][0]) * k / n, z = P[i - 1][1] + (P[i][1] - P[i - 1][1]) * k / n, q = v.project(x, y(x, z), z); if (!q) { pen = false; continue; } if (pen) g.lineTo(...q); else g.moveTo(...q); pen = true; } }
        g.lineWidth = a.kind === 'via' ? 5 : 2.5; g.strokeStyle = a.color; g.globalAlpha = 0.85; g.stroke(); g.globalAlpha = 1;
      }
      const q = a.name && v.project(c[0], y(c[0], c[1]) + 6, c[1]); if (q) this.label(g, a.name, q[0], q[1], a.kind);
    }
  }
  goto(a) {
    const xs = a.points.map((p) => p[0]), zs = a.points.map((p) => p[1]), b = [Math.min(...xs) - 20, Math.min(...zs) - 20, Math.max(...xs) + 20, Math.max(...zs) + 20];
    if (this.app.mode === '3d') this.app.view.look((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.max(90, b[2] - b[0], b[3] - b[1])); else this.app.map.fit(...b, 3);
  }
  render() {
    const p = $('#panel'), a = this.sel, d = this.draft;
    if (a) {
      const len = a.points.reduce((s, q, i) => s + (i ? Math.hypot(q[0] - a.points[i - 1][0], q[1] - a.points[i - 1][1]) : 0), 0);
      let ar = 0; for (let i = 0, j = a.points.length - 1; i < a.points.length; j = i++) ar += a.points[j][0] * a.points[i][1] - a.points[i][0] * a.points[j][1];
      p.innerHTML = `<div class="row"><span id="ki" class="badge big" style="--c:${a.color}">${icon(a.kind)}</span><div class="grow"><h2>${KINDS[a.kind][0]}</h2><p>${a.kind === 'via' ? `${fmt(Math.round(len))} blocchi` : a.kind === 'luogo' ? `X ${a.points[0][0]}, Z ${a.points[0][1]}` : `${fmt(Math.round(Math.abs(ar) / 2))} blocchi²`}</p></div>${ico('del', 'trash', 'Elimina')}${ico('back', 'close', 'Chiudi')}</div>
        <label class="f">Nome<input id="nm" maxlength="200" value="${esc(a.name)}"></label>
        <div class="row"><label class="f">Colore<input type="color" id="cl" value="${a.color}"></label>${a.kind === 'via' ? `<label class="f grow">Larghezza<input type="number" id="wd" min="1" max="64" value="${a.width}"></label>` : ''}</div>
        <label class="f">Note<textarea id="nt" rows="3" maxlength="5000">${esc(a.note)}</textarea></label>`;
      const bind = (id, k, f = (v) => v) => { const e = $(`#${id}`); if (e) e.oninput = () => { a[k] = f(e.value); if (k === 'color') $('#ki').style.setProperty('--c', a.color); this.save(); this.app.redraw(); }; };
      bind('nm', 'name'); bind('nt', 'note'); bind('cl', 'color'); bind('wd', 'width', (v) => Math.min(64, Math.max(1, Number(v) || 1)));
      const close = () => { this.sel = null; this.render(); };
      $('#nm').onkeydown = (e) => { if (e.key === 'Enter') close(); }; $('#back').onclick = close;
      $('#del').onclick = () => { const i = this.f.indexOf(a), f = this.f; f.splice(i, 1); this.save(); close(); toast(`${a.name || KINDS[a.kind][0]}: eliminato`, 'Ripristina', () => { if (this.f !== f) return; f.splice(i, 0, a); this.save(); this.render(); }); };
    } else if (d) {
      p.innerHTML = `<div class="row">${badge(d.kind, KINDS[d.kind][2], 'big')}<h2 class="grow">${KINDS[d.kind][0]}</h2></div><div class="row">${d.kind === 'luogo' ? '' : `<button class="main grow" id="end">${icon('check')}Fine</button>`}<button class="grow" id="esc">Annulla</button></div>`;
      if ($('#end')) $('#end').onclick = () => this.finish(); $('#esc').onclick = () => { this.draft = null; this.setTool(); this.render(); };
    } else {
      const L = this.here.filter((x) => !this.hide.has(x.kind)).sort((x, y) => x.name.localeCompare(y.name, 'it'));
      const pick = this.sets ? `<div class="card kind">${badge('layers', '#0071e3')}<select id="set" class="grow" aria-label="Topografia abbinata a questo mondo" title="Topografia abbinata a questo mondo"><option value="">Nessuna topografia</option>${this.sets.map((s) => `<option value="=${esc(s)}" ${s === this.set ? 'selected' : ''}>${esc(s)}</option>`).join('')}<option value="+">Nuova topografia…</option></select>${this.set ? ico('ren', 'pencil', 'Rinomina la topografia') : ''}</div>` : '';
      p.innerHTML = `${pick}<div class="card">${Object.entries(KINDS).map(([k, v]) => { const off = this.hide.has(k); return `<div class="kind ${off ? 'off' : ''}">${badge(k, v[2])}<span class="nm grow">${v[1]}</span><small>${this.here.filter((x) => x.kind === k).length || ''}</small>${ico('', off ? 'eyeoff' : 'eye', `${off ? 'Mostra' : 'Nascondi'} ${v[1].toLowerCase()}`, `data-h="${k}"`)}${ico('', 'plus', `Aggiungi ${v[0].toLowerCase()}`, `data-k="${k}"`)}</div>`; }).join('')}</div>
        ${L.length ? `<ul class="card">${L.map((x) => `<li><button class="line" data-id="${esc(x.id)}">${badge(x.kind, x.color)}<span class="nm">${esc(x.name || 'Senza nome')}</span></button></li>`).join('')}</ul>` : ''}`;
      if ($('#set')) $('#set').onchange = (e) => guard(e.target, async () => {
        const v = e.target.value; let what = { set: v ? v.slice(1) : null };
        if (v === '+') { const n = await askName('Nuova topografia', '', 'Crea'); if (!n) { this.render(); return; } what = { create: n }; }
        try { await this.pair(what); } catch (x) { this.render(); throw x; }
      });
      if ($('#ren')) $('#ren').onclick = (e) => guard(e.currentTarget, async () => {
        const n = await askName('Rinomina la topografia', this.set, 'Rinomina'); if (!n) return; await this.flush(); if (this.dirty) return;
        await api('topo-rename', { set: this.set, name: n }); await this.load(); this.render();
      });
      for (const b of p.querySelectorAll('[data-k]')) b.onclick = () => { this.show([b.dataset.k], true); this.begin(b.dataset.k); };
      for (const b of p.querySelectorAll('[data-h]')) b.onclick = () => { this.show([b.dataset.h], this.hide.has(b.dataset.h)); this.render(); };
      for (const b of p.querySelectorAll('[data-id]')) b.onclick = () => this.open(this.f.find((x) => x.id === b.dataset.id));
    }
    this.app.redraw();
  }
  /** Porta la mappa su un nome; in Topografia lo apre anche per modificarlo. */
  open(a) { if (this.app.tab === 'topo') { this.show([a.kind], true); this.draft = null; this.sel = a; this.setTool(); this.render(); } this.goto(a); }
}
