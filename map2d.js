/*
 * Mappa 2D: una immagine per regione (512×512 blocchi), in tre risoluzioni. Per le regioni mai
 * disegnate arriva prima un'anteprima sommaria (r.pre), così il mondo si vede subito tutto.
 */
const AT_ONCE = globalThis.urbeLocal ? 12 : 6; // richieste insieme: con il server, quante ne apre il browser
/** Mette in im un'immagine della mappa. Senza server (sito/) arriva dal motore nel browser, mai dalla rete. */
export async function show(im, url) {
  if (!globalThis.urbeLocal) { im.src = url; return; }
  const q = await fetch(url); if (!q.ok) throw new Error('mappa');
  const b = URL.createObjectURL(await q.blob()); im.addEventListener('load', () => URL.revokeObjectURL(b)); im.src = b;
}

export class RegionStore {
  constructor(onchange) { this.onchange = onchange; this.set(null, null, []); }
  set(world, dim, regions, keep = false) {
    const old = keep ? this.regions : null;
    this.world = world; this.dim = dim; this.gen = (this.gen || 0) + 1;
    this.regions = new Map(regions.map(([x, z, m, ready]) => {
      const k = `${x},${z}`, o = old?.get(k);
      return [k, o && o.m === m ? o : { x, z, m, img: {}, old: o?.img || {}, seen: !!(ready || o) }];
    }));
    this.flying = 0; this.heights = new Map(); this.onchange?.();
  }
  url(kind, r, s, v) { return `/${kind}?${new URLSearchParams({ w: this.world, d: this.dim, x: r.x, z: r.z, m: r.m, ...(s ? { s } : {}), ...(v ? { v } : {}) })}`; }
  /** L'aspetto della mappa: '' (dall'alto), carta, rilievo o y<quota>. Finché non arriva si vede quello di prima. */
  setView(v) {
    if (v === this.view) return; const was = this.view || ''; this.view = v; this.gen++; this.flying = 0; this.big = [];
    for (const r of this.regions.values()) { (r.views ??= {})[was] = r.img; if (was[0] === 'y') delete r.views[was]; r.old = Object.keys(r.img).length ? r.img : r.old; r.img = r.views[v] || {}; r.loading = null; r.failed = false; }
    this.onchange?.();
  }
  best(r, s) { return r.img[s] || r.img[512] || r.img[128] || r.img[32] || r.old[512] || r.old[128] || r.old[32] || r.pre; }
  /** wanted: [{ r, s }] dal più urgente. */
  request(wanted) {
    for (const { r, s } of wanted) {
      if (this.flying >= AT_ONCE) return;
      if (r.img[s] || r.failed || r.loading === s || (s === 'p' && r.seen)) continue;
      if (s === 'p') r.seen = true;
      r.loading = s; this.flying++;
      const gen = this.gen, im = new Image(), img = r.img;
      const done = (ok) => { if (r.loading === s && r.img === img) r.loading = null; if (s === 'p') { if (ok) r.pre = im; } else if (ok) { img[s] = im; if (r.img === img) { r.pre = null; r.old = {}; if (s === 512) this.trim(r); } } else if (r.img === img) r.failed = true; if (gen === this.gen) { this.flying--; this.onchange(); } };
      im.onload = () => done(true); im.onerror = () => done(false);
      const u = this.url('map', r, s, s === 'p' ? '' : this.view);
      show(im, u).catch(() => done(false));
    }
  }
  trim(r) { this.big = (this.big || []).filter((q) => q !== r); this.big.push(r); if (this.big.length > 60) { const o = this.big.shift(); if (o.img[128] || o.img[32]) delete o.img[512]; } }
  /** Quota del terreno (Int16 512×512) della regione: subito se c'è, altrimenti la chiede. */
  height(x, z) {
    const k = `${x >> 9},${z >> 9}`, r = this.regions.get(k); if (!r) return null;
    let h = this.heights.get(k);
    if (!h) {
      h = {}; this.heights.set(k, h); if (this.heights.size > 40) this.heights.delete(this.heights.keys().next().value);
      h.wait = fetch(this.url('heights', r)).then((q) => { if (!q.ok) throw 0; return q.arrayBuffer(); }).then((b) => { h.data = new Int16Array(b); this.onchange(); }).catch(() => {});
    }
    const v = h.data?.[(z & 511) * 512 + (x & 511)];
    return v === undefined || v === -32768 ? null : v;
  }
  async heightWait(x, z) { this.height(x, z); await this.heights.get(`${x >> 9},${z >> 9}`)?.wait; return this.height(x, z); }
}

export class Map2D {
  constructor(canvas, store) {
    this.c = canvas; this.g = canvas.getContext('2d'); this.store = store;
    this.x = 0; this.z = 0; this.s = 1; this.layers = []; this.tool = null; this.ptr = new Map(); this.active = true; this.pad = () => [0, 0, 0];
    const theme = () => { const probe = document.createElement('i'); document.body.append(probe); this.col = ['--map', '--none'].map((k) => { probe.style.color = `var(${k})`; return getComputedStyle(probe).color; }); probe.remove(); this.draw(); };
    theme(); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)), e.offsetX, e.offsetY); }, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
      this.ptr.set(e.pointerId, [e.offsetX, e.offsetY]);
      this.moved = false; this.start = [e.offsetX, e.offsetY];
      if (this.ptr.size > 1) { this.tool?.cancelDrag?.(); this.grab = false; return; }
      this.grab = !(e.button === 0 && this.tool?.down?.(this.at(e), e));
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = this.at(e); this.hover = p; this.onhover?.(p);
      const q = this.ptr.get(e.pointerId);
      if (q) {
        if (Math.hypot(e.offsetX - this.start[0], e.offsetY - this.start[1]) > 4) this.moved = true;
        if (this.ptr.size === 2) {
          const o = [...this.ptr.entries()].find(([id]) => id !== e.pointerId)[1];
          const d0 = Math.hypot(q[0] - o[0], q[1] - o[1]), d1 = Math.hypot(e.offsetX - o[0], e.offsetY - o[1]);
          this.x -= (e.offsetX - q[0]) / 2 / this.s; this.z -= (e.offsetY - q[1]) / 2 / this.s;
          if (d0 > 5) this.zoom(d1 / d0, (o[0] + e.offsetX) / 2, (o[1] + e.offsetY) / 2);
        } else if (this.grab && this.moved) { this.x -= (e.offsetX - q[0]) / this.s; this.z -= (e.offsetY - q[1]) / this.s; }
        this.ptr.set(e.pointerId, [e.offsetX, e.offsetY]);
      }
      if (!this.grab || !q) this.tool?.move?.(p, e);
      this.draw();
    });
    const up = (e) => {
      if (!this.ptr.delete(e.pointerId)) return;
      if (this.ptr.size) { this.moved = true; return; }
      if (!this.grab) this.tool?.up?.(this.at(e), this.moved);
      if (!this.moved && e.type === 'pointerup' && e.button === 0) (this.tool?.click || this.onclick)?.call(this.tool, this.at(e), e);
      this.draw();
    };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('dblclick', (e) => this.tool?.dbl?.(this.at(e)));
    canvas.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) { this.x += d[0] * 80 / this.s; this.z += d[1] * 80 / this.s; } else if (e.key === '+') this.zoom(1.5); else if (e.key === '-') this.zoom(1 / 1.5); else return;
      e.preventDefault(); this.draw();
    });
  }
  get w() { return this.c.clientWidth; } get h() { return this.c.clientHeight; }
  at(e) { return [this.x + (e.offsetX - this.w / 2) / this.s, this.z + (e.offsetY - this.h / 2) / this.s]; }
  px(x, z) { return [(x - this.x) * this.s + this.w / 2, (z - this.z) * this.s + this.h / 2]; }
  zoom(k, sx = this.w / 2, sy = this.h / 2) {
    const s = Math.min(32, Math.max(0.02, this.s * k)), wx = this.x + (sx - this.w / 2) / this.s, wz = this.z + (sy - this.h / 2) / this.s;
    this.s = s; this.x = wx - (sx - this.w / 2) / s; this.z = wz - (sy - this.h / 2) / s; this.draw();
  }
  /** Centra un punto nella parte di mappa lasciata libera dai pannelli. */
  center(x, z, s = this.s) { const [l, t, b] = this.pad(); this.s = s; this.x = x - l / 2 / s; this.z = z - (t - b) / 2 / s; this.draw(); }
  fit(x0, z0, x1, z1, max = 4) {
    const [l, t, b] = this.pad(), W = Math.max(120, (this.w || 800) - l), H = Math.max(120, (this.h || 600) - t - b);
    this.center((x0 + x1) / 2, (z0 + z1) / 2, Math.max(0.02, Math.min(max, 0.85 * Math.min(W / Math.max(8, x1 - x0), H / Math.max(8, z1 - z0)))));
  }
  draw() { if (this.active && !this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  paint() {
    const { c, g, s, w, h } = this, d = devicePixelRatio || 1;
    if (!w) return;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = this.col[0]; g.fillRect(0, 0, w, h);
    const px = 512 * s * d, res = px <= 40 ? 32 : px <= 190 ? 128 : 512, want = [];
    g.imageSmoothingEnabled = s * d < 1;
    for (const r of this.store.regions.values()) {
      const [a, b] = this.px(r.x * 512, r.z * 512), [a2, b2] = this.px(r.x * 512 + 512, r.z * 512 + 512);
      if (a2 < 0 || b2 < 0 || a > w || b > h) continue;
      const snap = (v) => Math.round(v * d) / d;
      const im = this.store.best(r, res);
      if (im) g.drawImage(im, snap(a), snap(b), snap(a2) - snap(a), snap(b2) - snap(b));
      else { g.fillStyle = this.col[1]; g.fillRect(a, b, a2 - a, b2 - b); }
      if (!r.img[res] && !r.failed) want.push({ r, s: res, d: Math.hypot((a + a2 - w) / 2, (b + b2 - h) / 2) });
    }
    want.sort((p, q) => p.d - q.d);
    // Prima tutte le anteprime.
    this.store.request([...want.filter(({ r }) => !r.seen).map(({ r }) => ({ r, s: 'p' })), ...want]); this.onpending?.(want.length);
    for (const l of this.layers) { g.save(); l(g, this); g.restore(); }
  }
}
