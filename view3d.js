/*
 * Vista 3D: vicino alla mira blocchi veri (riquadri 64×64), lontano il rilievo
 * con sopra l'immagine della mappa. Si naviga come una mappa: trascina per
 * spostarti, tasto destro (o Maiusc) per ruotare e inclinare, rotella per lo zoom.
 */
import * as THREE from './vendor/three.module.js';
import { show } from './map2d.js';
THREE.ColorManagement.enabled = false;
const NO = -32768, SKY = 0xa9c6da, SKIES = { the_nether: 0x2a0d0b, the_end: 0x17121f };
const NEAR = 5; // richieste mesh contemporanee

const VERT = `precision highp float; uniform mat4 modelViewMatrix, projectionMatrix; in vec4 position; in vec4 color; in vec2 uv; out vec4 vC; out vec3 vT; out float vD;
void main() { vec4 p = modelViewMatrix * vec4(position.xyz, 1.0); vC = color; vT = vec3(uv / 128.0, position.w); vD = length(p.xyz); gl_Position = projectionMatrix * p; }`;
const FRAG = `precision highp float; precision highp sampler2DArray; uniform sampler2DArray map; uniform vec3 fogColor; uniform float fogNear, fogFar, cut; in vec4 vC; in vec3 vT; in float vD; out vec4 o;
void main() { vec4 t = texture(map, vec3(vT.xy, floor(vT.z + 0.5))); if (t.a < cut) discard; o = vec4(mix(t.rgb * vC.rgb, fogColor, smoothstep(fogNear, fogFar, vD)), cut > 0.1 ? 1.0 : t.a); }`;

export class View3D {
  constructor(canvas, over, store) {
    this.c = canvas; this.over = over; this.store = store;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.r.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color(SKY); this.scene.fog = new THREE.Fog(SKY, 1000, 4000);
    this.cam = new THREE.PerspectiveCamera(50, 1, 1, 9000);
    this.uni = { map: { value: null }, fogColor: { value: new THREE.Color(SKY) }, fogNear: { value: 1000 }, fogFar: { value: 4000 }, cut: { value: 0.35 } };
    const mat = (o, cut) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...this.uni, cut: { value: cut } }, vertexShader: VERT, fragmentShader: FRAG, ...o });
    this.solid = mat({}, 0.35); this.clear = mat({ transparent: true, depthWrite: false, side: THREE.DoubleSide }, 0.02);
    this.tex = this.textures();
    this.t = { x: 0, y: 64, z: 0 }; this.dist = 300; this.yaw = 0; this.pitch = 0.9;
    this.tiles = new Map(); this.regs = new Map(); this.fly = 0; this.regFly = 0; this.active = false; this.o = [0, 0]; this.gen = 0;
    new ResizeObserver(() => this.draw()).observe(canvas);
    this.input();
  }
  /** Texture dei blocchi in un unico array: uno strato per texture. */
  async textures() {
    const b = await (await fetch('/textures')).arrayBuffer(), [n, layers] = new Uint32Array(b, 0, 2), t = new THREE.DataArrayTexture(new Uint8Array(b, 16), n, n, layers);
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    this.solid.uniforms.map.value = this.clear.uniforms.map.value = t; this.draw();
  }
  input() {
    const c = this.c, P = new Map(); let rot = false;
    c.tabIndex = 0;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); c.focus({ preventScroll: true }); P.set(e.pointerId, [e.offsetX, e.offsetY]); rot = e.button !== 0 || e.shiftKey || e.ctrlKey; });
    c.addEventListener('pointermove', (e) => {
      const q = P.get(e.pointerId); if (!q) return;
      const dx = e.offsetX - q[0], dy = e.offsetY - q[1];
      if (P.size === 2) {
        const o = [...P.entries()].find(([id]) => id !== e.pointerId)[1];
        const a = [q[0] - o[0], q[1] - o[1]], b = [e.offsetX - o[0], e.offsetY - o[1]];
        this.zoom(Math.hypot(...b) / Math.max(1, Math.hypot(...a)));
        let da = Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]); if (Math.abs(da) > 3) da = 0;
        this.turn(da, -dy * 0.003);
      } else if (rot) this.turn(-dx * 0.006, dy * 0.005);
      else {
        const k = 2 * this.dist * Math.tan(this.cam.fov * Math.PI / 360) / c.clientHeight;
        this.pan(-dx * k, -dy * k / Math.max(0.35, Math.sin(this.pitch)));
      }
      P.set(e.pointerId, [e.offsetX, e.offsetY]);
    });
    for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, (e) => P.delete(e.pointerId));
    c.addEventListener('wheel', (e) => {
      e.preventDefault(); const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), before = this.dist; this.zoom(k);
      const f = (before - this.dist) * 2 * Math.tan(this.cam.fov * Math.PI / 360) / c.clientHeight; // verso il cursore
      this.pan((e.offsetX - c.clientWidth / 2) * f, (e.offsetY - c.clientHeight / 2) * f / Math.max(0.35, Math.sin(this.pitch)));
    }, { passive: false });
    c.addEventListener('keydown', (e) => {
      const s = this.dist * 0.08, m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s], a: [-s, 0], d: [s, 0], w: [0, -s], s: [0, s] }[e.key];
      if (m) this.pan(...m); else if (e.key === 'q') this.turn(0.1, 0); else if (e.key === 'e') this.turn(-0.1, 0); else if (e.key === '+') this.zoom(1.3); else if (e.key === '-') this.zoom(1 / 1.3); else return;
      e.preventDefault();
    });
  }
  pan(r, d) { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); this.t.x += r * c + d * s; this.t.z += -r * s + d * c; this.draw(); }
  turn(a, p) { this.yaw += a; this.pitch = Math.min(1.55, Math.max(0.12, this.pitch + p)); this.draw(); }
  zoom(k) { this.dist = Math.min(4000, Math.max(12, this.dist / k)); this.draw(); }
  look(x, z, blocksHigh) { this.t.x = x; this.t.z = z; this.dist = Math.min(4000, Math.max(12, blocksHigh / (2 * Math.tan(this.cam.fov * Math.PI / 360)))); this.jump = true; this.draw(); }
  get span() { return 2 * this.dist * Math.tan(this.cam.fov * Math.PI / 360); }

  reset() {
    this.gen++; this.fly = 0; this.regFly = 0; this.jump = true;
    for (const c of [this.scene.background, this.scene.fog.color, this.uni.fogColor.value]) c.set(SKIES[this.store.dim] ?? SKY);
    for (const t of this.tiles.values()) this.drop(t); for (const r of this.regs.values()) this.drop(r);
    this.tiles.clear(); this.regs.clear(); this.o = [Math.round(this.t.x / 512) * 512, Math.round(this.t.z / 512) * 512];
  }
  drop(t) { t.ac?.abort(); if (t.mesh) { this.scene.remove(t.mesh); t.mesh.geometry.dispose(); if (t.tex) { t.tex.dispose(); t.mesh.material.dispose(); } } t.dead = true; }

  /** Quota del rilievo (campionata ogni 4 blocchi). */
  ground(x, z) { const r = this.regs.get(`${Math.floor(x / 512)},${Math.floor(z / 512)}`); if (!r?.h) return null; const v = r.h[(((Math.floor(z) & 511) >> 2) * 129) + ((Math.floor(x) & 511) >> 2)]; return v === NO ? null : v; }

  plan() {
    const { x, z } = this.t, gen = this.gen;
    // --- rilievo per regioni
    const R = Math.max(1400, this.dist * 5), list = [];
    for (const r of this.store.regions.values()) { const d = Math.hypot(r.x * 512 + 256 - x, r.z * 512 + 256 - z); if (d < R + 400) list.push([d, r]); }
    list.sort((a, b) => a[0] - b[0]); list.length = Math.min(list.length, 200);
    const keep = new Set(list.map(([, r]) => `${r.x},${r.z}`));
    for (const [k, r] of this.regs) if (!keep.has(k)) { this.drop(r); this.regs.delete(k); }
    for (const [d, r] of list) {
      const k = `${r.x},${r.z}`, fine = d < 900; let e = this.regs.get(k);
      if (!e) { if (this.regFly >= 4) continue; e = { r, x: r.x, z: r.z }; this.regs.set(k, e); }
      if (e.busy || e.bad || (e.mesh && (e.fine || !fine))) continue;
      if (this.regFly >= 4) continue;
      e.busy = true; this.regFly++;
      this.loadRegion(e, fine).catch(() => { e.bad = true; }).finally(() => { e.busy = false; if (gen === this.gen) { this.regFly--; this.draw(); } });
    }
    // --- blocchi veri
    const near = this.dist < 700 ? Math.min(innerWidth > 760 ? 280 : 180, Math.max(150, this.dist * 1.25)) : 0, want = [];
    if (near) for (let tz = Math.floor((z - near) / 64); tz <= Math.floor((z + near) / 64); tz++) for (let tx = Math.floor((x - near) / 64); tx <= Math.floor((x + near) / 64); tx++) {
      const d = Math.hypot(tx * 64 + 32 - x, tz * 64 + 32 - z);
      if (d <= near && this.store.regions.has(`${tx >> 3},${tz >> 3}`)) want.push([d, tx, tz]);
    }
    want.sort((a, b) => a[0] - b[0]);
    const wk = new Set(want.map(([, a, b]) => `${a},${b}`)); let changed = false;
    for (const [k, t] of this.tiles) if (!wk.has(k) && (t.ac || !near || Math.hypot(t.x * 64 + 32 - x, t.z * 64 + 32 - z) > near + 90)) { this.drop(t); this.tiles.delete(k); this.reindex(t.x >> 3, t.z >> 3); }
    for (const [, tx, tz] of want) {
      const k = `${tx},${tz}`; if (this.tiles.has(k)) continue;
      if (this.fly >= NEAR) break;
      const t = { x: tx, z: tz, ac: new AbortController() }; this.tiles.set(k, t); this.fly++;
      this.loadTile(t).catch(() => { if (!t.dead) t.bad = true; }).finally(() => { t.ac = null; if (gen === this.gen) { this.fly--; this.draw(); } });
    }
    this.onpending?.(want.filter(([, a, b]) => { const t = this.tiles.get(`${a},${b}`); return !t || t.ac; }).length + [...this.regs.values()].filter((e) => e.busy).length);
    return changed;
  }
  async loadTile(t) {
    const q = await fetch(`/mesh?${new URLSearchParams({ w: this.store.world, d: this.store.dim, x: t.x, z: t.z })}`, { signal: t.ac.signal });
    if (!q.ok) throw new Error('mesh');
    await this.tex;
    const buf = await q.arrayBuffer(); if (t.dead) return;
    const [ns, nc] = new Uint32Array(buf, 0, 2), n = ns + nc;
    if (n) {
      const g = new THREE.BufferGeometry(), idx = new Uint32Array(n * 6);
      for (let i = 0, o = 0; i < n; i++) { const v = i * 4; idx[o++] = v; idx[o++] = v + 1; idx[o++] = v + 2; idx[o++] = v; idx[o++] = v + 2; idx[o++] = v + 3; }
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      const ib = new THREE.InterleavedBuffer(new Int16Array(buf, 16, n * 32), 8), bb = new THREE.InterleavedBuffer(new Uint8Array(buf, 16, n * 64), 16);
      g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 4, 0));
      g.setAttribute('color', new THREE.InterleavedBufferAttribute(bb, 4, 8, true)); g.setAttribute('uv', new THREE.InterleavedBufferAttribute(bb, 2, 12));
      g.addGroup(0, ns * 6, 0); g.addGroup(ns * 6, nc * 6, 1);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(4096, 0, 4096), 215 * 128);
      t.mesh = new THREE.Mesh(g, [this.solid, this.clear]); t.mesh.scale.setScalar(1 / 128);
      t.mesh.position.set(t.x * 64 - this.o[0], 128, t.z * 64 - this.o[1]); this.scene.add(t.mesh);
    }
    t.ok = true; this.reindex(t.x >> 3, t.z >> 3);
  }
  async loadRegion(e, fine) {
    if (!e.h) {
      const q = await fetch(this.store.url('heights', e.r)); if (!q.ok) throw new Error('quote');
      const a = new Int16Array(await q.arrayBuffer()); e.h = new Int16Array(129 * 129);
      for (let j = 0; j < 129; j++) for (let i = 0; i < 129; i++) e.h[j * 129 + i] = a[Math.min(511, j * 4) * 512 + Math.min(511, i * 4)];
    }
    const im = new Image(); await show(im, this.store.url('map', e.r, fine ? 't512' : 't128')); await im.decode();
    if (e.dead) return;
    const old = e.mesh, oldTex = e.tex, step = fine ? 1 : 4, n = 128 / step + 1;
    const pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const o = j * n + i, h = e.h[j * step * 129 + i * step];
      pos[o * 3] = i * step * 4; pos[o * 3 + 1] = h === NO ? -10000 : h + 1; pos[o * 3 + 2] = j * step * 4;
      uv[o * 2] = i * step / 128; uv[o * 2 + 1] = 1 - j * step / 128;
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(256, 100, 256), 480);
    e.tex = new THREE.Texture(im); e.tex.needsUpdate = true; e.tex.magFilter = THREE.NearestFilter; e.tex.anisotropy = 4;
    e.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: e.tex, alphaTest: 0.5, side: THREE.DoubleSide })); e.n = n; e.fine = fine;
    e.mesh.position.set(e.x * 512 - this.o[0], 0, e.z * 512 - this.o[1]);
    if (old) { this.scene.remove(old); old.geometry.dispose(); old.material.dispose(); oldTex.dispose(); }
    this.scene.add(e.mesh); this.reindex(e.x, e.z);
  }
  /** Rilievo senza i riquadri già coperti dai blocchi veri. */
  reindex(rx, rz) {
    const e = this.regs.get(`${rx},${rz}`); if (!e?.mesh) return;
    const { n } = e, per = (n - 1) / 8, st = 128 / (n - 1), out = [];
    for (let pz = 0; pz < 8; pz++) for (let px = 0; px < 8; px++) {
      if (this.tiles.get(`${rx * 8 + px},${rz * 8 + pz}`)?.ok) continue;
      for (let j = pz * per; j < (pz + 1) * per; j++) for (let i = px * per; i < (px + 1) * per; i++) {
        const a = j * n + i, H = (q, w) => e.h[w * st * 129 + q * st];
        if (H(i, j) === NO || H(i + 1, j) === NO || H(i, j + 1) === NO || H(i + 1, j + 1) === NO) continue;
        out.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      }
    }
    e.mesh.geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(out), 1));
  }
  draw() { if (this.active && !this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  paint() {
    const w = this.c.clientWidth, h = this.c.clientHeight; if (!w) return;
    const d = Math.min(2, devicePixelRatio || 1);
    if (this.sz !== `${w},${h},${d}`) { this.sz = `${w},${h},${d}`; this.r.setPixelRatio(d); this.r.setSize(w, h, false); this.over.width = w * d; this.over.height = h * d; this.cam.aspect = w / h; }
    if (Math.hypot(this.t.x - this.o[0], this.t.z - this.o[1]) > 20000) this.reset();
    this.plan();
    const gy = this.ground(this.t.x, this.t.z);
    if (gy !== null) { const k = this.jump ? 1 : 0.12, dy = gy - this.t.y; this.jump = false; if (Math.abs(dy) > 0.3) { this.t.y += dy * k; this.draw(); } }
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch), tx = this.t.x - this.o[0], tz = this.t.z - this.o[1];
    this.cam.position.set(tx + Math.sin(this.yaw) * cp * this.dist, this.t.y + sp * this.dist, tz + Math.cos(this.yaw) * cp * this.dist);
    this.cam.up.set(-Math.sin(this.yaw) * sp, cp, -Math.cos(this.yaw) * sp); this.cam.lookAt(tx, this.t.y, tz);
    this.cam.near = Math.max(0.5, this.dist / 80); this.cam.far = Math.max(3000, this.dist * 7); this.cam.updateProjectionMatrix();
    this.scene.fog.near = this.cam.far * 0.45; this.scene.fog.far = this.cam.far * 0.95;
    for (const m of [this.solid, this.clear]) { m.uniforms.fogNear.value = this.scene.fog.near; m.uniforms.fogFar.value = this.scene.fog.far; }
    this.r.render(this.scene, this.cam);
    const g = this.over.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); this.overlay?.(g, this); this.onmove?.();
  }
  /** Coordinate del mondo -> schermo, o null se dietro. */
  project(x, y, z) {
    const v = this.v ||= new THREE.Vector3(); v.set(x - this.o[0], y, z - this.o[1]).project(this.cam);
    return v.z > 1 || v.z < -1 ? null : [(v.x + 1) / 2 * this.c.clientWidth, (1 - v.y) / 2 * this.c.clientHeight];
  }
}
