/* Punti di nascita e giocatori sulla mappa. Si leggono dal mondo solo quando si accendono. */
import { api, icon } from './ui.js';
const LOOK = { spawn: ['home', '#30a46c'], bed: ['bed', '#bf5af2'], player: ['person', '#0a84ff'] };

export class Points {
  constructor(app) { this.app = app; this.on = new Set((localStorage.urbePunti || '').split(',').filter((k) => k === 'spawn' || k === 'players')); this.data = null; this.icons = {}; }
  reset() { this.data = null; this.wait = null; if (this.on.size && this.app.world) this.load().catch(() => {}); }
  /** Una lettura sola per mondo. */
  load() {
    const w = this.app.world; if (!w) return Promise.resolve(null);
    this.wait ??= api(`points?w=${encodeURIComponent(w)}`).then((d) => { if (w === this.app.world) { this.data = d; this.app.redraw(); } return d; });
    this.wait.catch(() => { this.wait = null; }); return this.wait;
  }
  async show(k, on) { if (on) this.on.add(k); else this.on.delete(k); localStorage.urbePunti = [...this.on].join(','); if (on) await this.load(); this.app.redraw(); }
  name(p) { return p.name || (p.id ? `Giocatore ${p.id.slice(0, 8)}` : 'Giocatore'); }
  get here() {
    const d = this.data, out = []; if (!d) return out;
    if (this.on.has('spawn')) { if (d.spawn) out.push({ kind: 'spawn', text: 'Nascita del mondo', ...d.spawn }); for (const p of d.players) if (p.bed) out.push({ kind: 'bed', text: `Letto di ${this.name(p)}`, ...p.bed }); }
    if (this.on.has('players')) for (const p of d.players) out.push({ kind: 'player', text: this.name(p), x: p.x, y: p.y, z: p.z, dim: p.dim });
    return out.filter((p) => p.dim === this.app.dim);
  }
  mark(g, p, x, y, label = true) {
    const [i, color] = LOOK[p.kind]; this.icons[i] ??= new Path2D(/ d="([^"]+)"/.exec(icon(i))[1]);
    g.save(); g.translate(x, y); g.beginPath(); g.arc(0, 0, 12, 0, 7); g.fillStyle = color; g.fill(); g.lineWidth = 2; g.strokeStyle = '#fff'; g.stroke();
    g.scale(0.62, 0.62); g.translate(-12, -12); g.lineWidth = 2.4; g.lineCap = g.lineJoin = 'round'; g.stroke(this.icons[i]); g.restore();
    if (label) this.app.topo.label(g, p.text, x, y - 23, 'luogo');
  }
  draw(g, map) { for (const p of this.here) { const [x, y] = map.px(p.x + 0.5, p.z + 0.5); if (x > -200 && y > -40 && x < map.w + 200 && y < map.h + 60) this.mark(g, p, x, y, map.s > 0.08); } }
  draw3d(g, v) { for (const p of this.here) { const q = v.project(p.x + 0.5, p.y + 2, p.z + 0.5); if (q) this.mark(g, p, q[0], q[1]); } }
  /** Voci per la ricerca in alto, se i punti sono accesi. */
  found(go) { return this.here.map((p) => ({ i: LOOK[p.kind][0], c: LOOK[p.kind][1], n: p.text, f: () => go(p.x, p.z) })); }
}
