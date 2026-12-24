import { $, api, ask, esc, fmt, badge, guard, ico, icon, job, toast } from './ui.js';
import { Map2D, RegionStore } from './map2d.js';
import { EditSection } from './edit.js';
import { KINDS, TopoSection } from './topo.js';
import { ToolsSection } from './tools.js';
import { Points } from './points.js';

for (const e of document.querySelectorAll('[data-i]')) e.insertAdjacentHTML('afterbegin', icon(e.dataset.i));
$('#world').insertAdjacentHTML('beforeend', icon('updown'));

const local = globalThis.urbeLocal; // presente solo nella versione senza server (sito/)
const app = { tab: 'explore', mode: '2d', world: null, dim: 'overworld', worlds: [], get here() { return this.worlds.find((w) => w.id === this.world); } };
app.store = new RegionStore(() => app.redraw?.());
app.map = new Map2D($('#map'), app.store);
app.redraw = () => { app.map?.draw(); app.view?.draw(); };
app.edit = new EditSection(app); app.topo = new TopoSection(app); app.tools = new ToolsSection(app); app.points = new Points(app);
app.map.layers.push((g, m) => app.topo.draw(g, m), (g, m) => { if (app.tab === 'edit') app.edit.draw(g, m); if (app.tab === 'tools') app.tools.draw(g, m); }, (g, m) => app.points.draw(g, m));

const busy = (n) => { $('#busy').hidden = !n; $('#busy').textContent = `Disegno la mappa… ${n}`; };
const coords = (x, z) => { const X = Math.floor(x), Z = Math.floor(z), h = app.mode === '2d' && app.store.view?.[0] === 'y' ? null : app.store.height(X, Z); $('#coords').textContent = `X ${X}  ${h === null ? '' : `Y ${h}  `}Z ${Z}${app.tab === 'edit' && app.edit.mode === 'chunks' ? `   Chunk ${X >> 4}, ${Z >> 4}` : ''}`; };
app.map.pad = () => {
  const p = $('#panel'); if (p.hidden) return innerWidth > 760 ? [0, 64, 0] : [0, 64, 64];
  return innerWidth > 760 ? [$('#side').offsetWidth + 14, 64, 0] : [0, 64, p.offsetHeight + 64];
};
new ResizeObserver(() => document.documentElement.style.setProperty('--sheet', `${$('#panel').offsetHeight}px`)).observe($('#panel'));
app.map.onpending = busy; app.map.onhover = (p) => coords(...p);

app.setMode = async (m) => {
  if (m === app.mode) return;
  if (m === '3d' && !app.view) {
    try { const { View3D } = await import('./view3d.js'); app.view = new View3D($('#view'), $('#over'), app.store); } catch { toast('Il 3D non è disponibile in questo browser (serve WebGL)'); return; }
    app.view.overlay = (g, v) => { app.topo.draw3d(g, v); app.points.draw3d(g, v); }; app.view.onpending = busy; app.view.onmove = () => coords(app.view.t.x, app.view.t.z);
  }
  if (m === '3d' && !app.taught) { app.taught = true; toast('Tasto destro o Maiusc e trascina per ruotare'); }
  app.mode = m; const d3 = m === '3d';
  $('#map').hidden = d3; $('#view').hidden = $('#over').hidden = $('#north').hidden = !d3; app.map.active = !d3; app.view.active = d3;
  if (d3) { app.view.look(app.map.x, app.map.z, app.map.h / app.map.s || 600); if (app.view.stale !== app.store.gen) { app.view.reset(); app.view.stale = app.store.gen; } } else { app.map.x = app.view.t.x; app.map.z = app.view.t.z; app.map.s = Math.min(32, Math.max(0.02, $('#map').clientHeight / app.view.span)); }
  $('#mode').textContent = d3 ? '2D' : '3D'; $('#mode').title = `Vista ${d3 ? '2D' : '3D'}`; layers();
  app.redraw();
};
$('#mode').onclick = () => app.setMode(app.mode === '3d' ? '2d' : '3d');
$('#zin').onclick = () => (app.mode === '3d' ? app.view : app.map).zoom(1.5); $('#zout').onclick = () => (app.mode === '3d' ? app.view : app.map).zoom(1 / 1.5);
$('#north').onclick = () => { app.view.yaw = 0; app.view.draw(); };

// Dimensione e layer in un solo menu. In Topografia i layer li governa già il pannello.
// Dall'alto è sempre pronta; gli altri aspetti si disegnano solo scegliendoli.
const LOOKS = [['', 'globe', 'Reale'], ['carta', 'paper', 'Carta'], ['rilievo', 'relief', 'Rilievo'], ['y', 'slice', 'Quota']];
app.look = ''; app.cut = 40;
app.setLook = (k, y = app.cut) => { app.look = k; app.cut = app.dim === 'overworld' ? y : Math.max(0, Math.min(127, y)); app.store.setView(k === 'y' ? `y${app.cut}` : k); };
const all = Object.keys(KINDS), DIM = { overworld: 'sun', the_nether: 'flame', the_end: 'star' };
function layers(open) {
  const m = $('#lay'), h = app.topo.hide, none = h.size === all.length, dims = app.worlds.find((x) => x.id === app.world)?.dimensions || [], names = app.tab !== 'topo', flat = app.mode === '2d', look = app.look, [lo, hi] = app.dim === 'overworld' ? [-64, 319] : [0, 127];
  if (open !== undefined) { m.hidden = !open; $('#layers').setAttribute('aria-expanded', open); }
  if (m.hidden) return;
  const row = (k, i, n, on) => `<label class="line">${i}<span class="nm">${n}</span><input type="checkbox" role="switch" data-l="${k}" ${on ? 'checked' : ''}></label>`;
  m.innerHTML = `${dims.length > 1 ? `<div class="tiles" role="group" aria-label="Dimensione">${dims.map((d) => `<button data-v="${d.id}" aria-pressed="${d.id === app.dim}">${icon(DIM[d.id])}${d.label}</button>`).join('')}</div>` : ''}
    ${names ? `<div class="card">${row('', badge('sign', '#6e6e73'), 'Topografia', !none)}${none ? '' : all.map((k) => row(k, badge(k, KINDS[k][2]), KINDS[k][1], !h.has(k))).join('')}</div>` : ''}
    <div class="card">${row('p:spawn', badge('home', '#30a46c'), 'Punti di nascita', app.points.on.has('spawn'))}${row('p:players', badge('person', '#0a84ff'), 'Giocatori', app.points.on.has('players'))}</div>
    ${flat ? `<div class="tiles four" role="group" aria-label="Aspetto della mappa">${LOOKS.map(([k, i, n]) => `<button data-k="${k}" aria-pressed="${k === look}">${icon(i)}${n}</button>`).join('')}</div>${look === 'y' ? `<div class="row"><input type="range" id="cuty" class="grow" min="${lo}" max="${hi}" value="${app.cut}" aria-label="Quota"><input type="number" id="cutn" min="${lo}" max="${hi}" value="${app.cut}" aria-label="Quota Y"></div><p>Il mondo tagliato alla quota Y: scura la roccia, chiari grotte e interni.</p>` : ''}` : ''}`;
  for (const b of m.querySelectorAll('[data-k]')) b.onclick = () => { app.setLook(b.dataset.k); layers(); $(`[data-k="${app.look}"]`, m).focus(); };
  if ($('#cuty')) { $('#cuty').oninput = (e) => { $('#cutn').value = e.target.value; }; $('#cuty').onchange = $('#cutn').onchange = (e) => { app.setLook('y', Math.max(lo, Math.min(hi, Math.round(Number(e.target.value)) || 0))); $('#cuty').value = $('#cutn').value = app.cut; }; }
  for (const b of m.querySelectorAll('[data-v]')) b.onclick = () => guard(b, async () => { await openDim(b.dataset.v); layers(); });
  for (const b of m.querySelectorAll('[data-l^="p:"]')) b.onchange = () => guard(null, () => app.points.show(b.dataset.l.slice(2), b.checked));
  for (const b of m.querySelectorAll('[data-l]:not([data-l^="p:"])')) b.onchange = () => { const k = b.dataset.l; app.topo.show(k ? [k] : all, b.checked); layers(); ($(`[data-l="${k}"]`, m) || $('[data-l=""]', m)).focus(); };
}
$('#layers').onclick = () => layers($('#lay').hidden);
addEventListener('pointerdown', (e) => { if (!$('#lay').hidden && !e.target.closest('#lay,#layers')) layers(false); });
$('#lay').onkeydown = (e) => { if (e.key === 'Escape') { layers(false); $('#layers').focus(); } };
layers();

app.setTab = (t) => {
  if (t === app.tab) return;
  app[app.tab]?.leave?.(); app.tab = t; $('#coords').textContent = '';
  for (const b of $('#tabs').children) b.setAttribute('aria-selected', b.dataset.tab === t);
  const flat = t === 'edit' || t === 'tools'; if (flat) app.setMode('2d');
  $('#mode').hidden = flat; // si copia, si incolla e si misura sulla mappa piana
  $('#panel').hidden = t === 'explore'; layers(false);
  if (t !== 'explore') guard(null, () => app[t].enter());
  app.redraw();
};
for (const b of $('#tabs').children) b.onclick = () => app.world && app.setTab(b.dataset.tab);
addEventListener('keydown', (e) => { if (!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && (e.target.tagName !== 'BUTTON' || e.key === 'Escape') && app.tab !== 'explore' && !$('dialog[open]')) app[app.tab].key?.(e); });
app.fitAreaOf = () => areas()[0];
addEventListener('beforeunload', () => app.topo.flush());

// --------------------------------------------------- ricerca: l'unico «vai a»
const go = (x, z) => (app.mode === '3d' ? app.view.look(x, z, 250) : app.map.center(x, z, Math.max(app.map.s, 1.5)));
let hits = [], at = 0;
function find() {
  const w = app.worlds.find((x) => x.id === app.world); if (!w) return;
  const t = $('#q').value.trim().toLowerCase(), num = t.match(/^(?:x\s*)?(-?\d+)(?:[\s,;]+(?:y\s*)?(-?\d+))?[\s,;]+(?:z\s*)?(-?\d+)$/), G = areas();
  hits = num ? [{ i: 'fit', n: `X ${num[1]}, Z ${num[3]}`, f: () => go(Number(num[1]), Number(num[3])) }] : [
    { i: 'home', n: 'Punto di nascita', f: () => go(w.spawn.x, w.spawn.z) }, { i: 'fit', n: 'Area principale', f: () => fitArea(G[0]) }, ...app.points.found(go),
    ...app.topo.here.filter((a) => a.name).sort((a, b) => a.name.localeCompare(b.name, 'it')).map((a) => ({ i: a.kind, c: a.color, n: a.name, f: () => app.topo.open(a) })),
    ...G.slice(1, 40).map((g) => ({ i: 'map', n: `Area a X ${fmt((g.x0 + g.x1 + 1) * 256)}, Z ${fmt((g.z0 + g.z1 + 1) * 256)}`, f: () => fitArea(g) })),
  ].filter((h) => h.n.toLowerCase().includes(t));
  at = 0; show(true);
}
function show(on) {
  $('#found').hidden = !on; $('#q').setAttribute('aria-expanded', on); if (!on) return;
  $('#found').innerHTML = hits.map((h, i) => `<li class="line" role="option" id="o${i}" aria-selected="${i === at}">${badge(h.i, h.c || '#8e8e93')}<span class="nm">${esc(h.n)}</span></li>`).join('') || '<li class="line">Nessun risultato</li>';
  $('#q').setAttribute('aria-activedescendant', hits.length ? `o${at}` : ''); $(`#o${at}`)?.scrollIntoView({ block: 'nearest' });
}
const pick = (h) => { if (!h) return; $('#q').value = ''; $('#q').blur(); show(false); h.f(); };
$('#q').onfocus = $('#q').oninput = find; $('#q').onblur = () => show(false);
$('#q').onkeydown = (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d && hits.length) { e.preventDefault(); at = (at + d + hits.length) % hits.length; show(true); } else if (e.key === 'Enter') pick(hits[at]); else if (e.key === 'Escape') $('#q').blur(); };
$('#found').onpointerdown = (e) => e.preventDefault();
$('#found').onclick = (e) => { const l = e.target.closest('[id^=o]'); if (l) pick(hits[Number(l.id.slice(1))]); };

/** Gruppi di regioni vicine, dal più grande: in un mondo vissuto ci sono aree lontanissime fra loro. */
function areas() {
  const left = new Map(app.store.regions), out = [];
  while (left.size) {
    const [k, r] = left.entries().next().value, todo = [r], g = { n: 0, x0: r.x, x1: r.x, z0: r.z, z1: r.z }; left.delete(k);
    while (todo.length) {
      const q = todo.pop(); g.n++; g.x0 = Math.min(g.x0, q.x); g.x1 = Math.max(g.x1, q.x); g.z0 = Math.min(g.z0, q.z); g.z1 = Math.max(g.z1, q.z);
      for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) { const key = `${q.x + x},${q.z + z}`, o = left.get(key); if (o) { left.delete(key); todo.push(o); } }
    }
    out.push(g);
  }
  return out.sort((x, y) => y.n - x.n);
}
function fitArea(g) {
  if (!g) return;
  if (app.mode === '3d') app.view.look((g.x0 + g.x1 + 1) * 256, (g.z0 + g.z1 + 1) * 256, Math.min(2500, (g.z1 - g.z0 + 1) * 512)); else app.map.fit(g.x0 * 512, g.z0 * 512, g.x1 * 512 + 512, g.z1 * 512 + 512);
}
const fitAll = () => fitArea(areas()[0]);
app.reloadRegions = async (keep = true) => { app.store.set(app.world, app.dim, app.world ? (await api(`regions?${new URLSearchParams({ w: app.world, d: app.dim })}`)).regions : [], keep); if (app.view) { if (app.mode === '3d') { app.view.reset(); app.view.stale = app.store.gen; } } };

async function openDim(dim) {
  app.dim = dim; if (app.look === 'y') app.setLook('y'); const w = app.worlds.find((x) => x.id === app.world);
  layers();
  await app.reloadRegions(false); fitAll();
  if (app.tab !== 'explore') await app[app.tab].worldChanged();
}
async function openWorld(id) {
  await app.topo.flush(); app.world = id; localStorage.urbe = id || ''; $('#world .nm').textContent = app.here?.name || 'Aggiungi un mondo';
  app.points.reset(); await app.topo.load(); const w = app.worlds.find((x) => x.id === id);
  await openDim(w?.dimensions[0]?.id || 'overworld');
}
async function refresh(pick) {
  const extra = app.worlds.filter((w) => w.linked), first = !app.worlds.length;
  ({ worlds: app.worlds, removed: app.removed, browse: app.browse } = await api('worlds'));
  // I mondi trovati sfogliando non sono nell'elenco: quello in uso si riapre dal suo percorso.
  const keep = [pick, app.world, first && localStorage.urbe].filter((x) => x?.startsWith?.('/') && !app.worlds.some((w) => w.id === x));
  for (const id of new Set([...extra.map((w) => w.id).filter((x) => !app.worlds.some((w) => w.id === x)), ...keep])) try { app.worlds.unshift((await api(`world?w=${encodeURIComponent(id)}`)).world); } catch { /* disco scollegato o mondo spostato */ }
  const id = [pick, app.world, localStorage.urbe].find((x) => app.worlds.some((w) => w.id === x)) || app.worlds[0]?.id || null;
  await openWorld(id); if (!id) library();
}

// ------------------------------------------------------------ biblioteca
const PART = 1 << 24; // stessa misura del server
app.duplicate = async (path) => { progress('Copio il mondo…'); try { await done((await job('import-path', { path })).id); } finally { progress(''); } };
const row = (w) => {
  const on = w.id === app.world, e = esc(w.id), n = esc(w.name);
  return `<div class="item" data-on="${on}"><button class="line" data-open="${e}" ${on ? 'aria-current="true"' : ''}>${badge(w.linked ? 'home' : 'globe', on ? '#0071e3' : '#8e8e93')}<span class="nm">${n}</span><small>${w.active ? 'In gioco' : esc(w.version || '')}</small>${on ? icon('check') : ''}</button>${w.linked ? ico('', 'copy', `Crea una copia modificabile di ${w.name}`, `data-dup="${e}"`) : ico('', 'down', `Scarica ${w.name} in .zip`, `data-dl="${e}"`) + ico('', 'trash', `Rimuovi ${w.name}`, `data-rm="${e}"`)}</div>`;
};
/** Cartelle del Mac: un mondo si apre dov'è, un archivio si copia. stack = percorso fatto fin qui. */
async function browse(stack = []) {
  const d = $('#lib'), cur = stack.at(-1), { items } = await api(`browse${cur ? `?p=${encodeURIComponent(cur.path)}` : ''}`), I = { world: ['globe', '#0071e3'], folder: ['open', '#8e8e93'], archive: ['archive', '#af52de'] };
  d.innerHTML = `<div><div class="row">${ico('bk', 'back', 'Indietro')}<h2 class="grow nm">${esc(cur?.name || 'Cartelle')}</h2>${ico('cl', 'close', 'Chiudi')}</div>
    ${items.length ? `<div class="card">${items.map((x, i) => `<button class="line" data-n="${i}">${badge(...I[x.kind])}<span class="nm">${esc(x.name)}</span>${x.size ? `<small>${fmt(Math.ceil(x.size / 1e6))} MB</small>` : ''}</button>`).join('')}</div>` : '<p>Qui non ci sono mondi né altre cartelle.</p>'}
    ${items.some((x) => x.kind === 'archive') ? '<p>Un archivio si apre facendone una copia modificabile.</p>' : ''}<p id="prog" role="status"></p></div>`;
  $('#cl').onclick = () => d.close(); $('#bk').onclick = (e) => (cur ? guard(e.currentTarget, () => browse(stack.slice(0, -1))) : library());
  for (const b of d.querySelectorAll('[data-n]')) b.onclick = () => guard(b, async () => {
    const x = items[b.dataset.n];
    if (x.kind === 'folder') await browse([...stack, x]);
    else if (x.kind === 'archive') await app.duplicate(x.path);
    else {
      const { world } = await api(`world?w=${encodeURIComponent(x.path)}`); if (!world.dimensions.length) throw new Error('Questo mondo non contiene file di regione (.mca)');
      if (!app.worlds.some((w) => w.id === world.id)) app.worlds.unshift(world); d.close(); await openWorld(world.id);
    }
  });
}
function library() {
  const near = app.worlds.filter((w) => w.linked), own = app.worlds.filter((w) => !w.linked);
  const d = $('#lib');
  d.innerHTML = `<div><div class="row"><h2 class="grow">Mondi</h2>${ico('cl', 'close', 'Chiudi')}</div>
    ${near.length || app.browse ? `<section><p>Nelle cartelle</p><div class="card">${near.map(row).join('')}${app.browse ? `<button class="line" id="br">${badge('open', '#8e8e93')}<span class="nm">Sfoglia le cartelle…</span></button>` : ''}</div></section>` : ''}
    ${own.length ? `<section>${near.length || app.browse ? '<p>Copie modificabili</p>' : ''}<div class="card">${own.map(row).join('')}</div></section>` : ''}
    <div class="drop"><p>${local ? 'Trascina qui la cartella di un mondo o il suo .zip. Resta tutto su questo computer: niente viene caricato in rete e l’originale non cambia.' : 'Aggiungi un salvataggio, anche trascinandolo qui. Urbe ne fa una copia: l’originale non cambia.'}</p><div class="tiles"><button id="pf">${icon('open')}Cartella</button><button id="pz">${icon('archive')}Archivio</button>${app.browse || local ? '' : `<button id="pt" aria-expanded="false">${icon('path')}Percorso</button>`}</div>
    <form class="row" id="pp" style="width:100%" hidden><input id="path" class="grow" aria-label="Percorso del salvataggio su questo Mac" placeholder="~/Library/Application Support/minecraft/saves/…"><button class="main">Aggiungi</button></form><p id="prog" role="status"></p></div>
    ${app.removed?.count ? `<button id="purge" class="red">${icon('trash')}Elimina ${app.removed.count === 1 ? 'il mondo rimosso' : `i ${app.removed.count} mondi rimossi`} (${fmt(Math.round(app.removed.size / 1e6))} MB)</button>` : ''}
    <input type="file" id="ff" webkitdirectory hidden><input type="file" id="fz" accept=".zip,.gz,.tgz,.tar" hidden></div>`;
  if (!d.open) d.showModal();
  $('#cl').onclick = () => d.close(); $('#pf').onclick = () => $('#ff').click(); $('#pz').onclick = () => $('#fz').click();
  if ($('#pt')) $('#pt').onclick = () => { const h = $('#pp').hidden = !$('#pp').hidden; $('#pt').setAttribute('aria-expanded', !h); if (!h) $('#path').focus(); };
  $('#ff').onchange = (e) => bring(null, [...e.target.files].map((f) => ({ path: f.webkitRelativePath, file: f })));
  $('#fz').onchange = (e) => bring(null, null, e.target.files[0]);
  $('#pp').onsubmit = (e) => { e.preventDefault(); guard(e.submitter, () => app.duplicate($('#path').value)); };
  if ($('#purge')) $('#purge').onclick = (e) => guard(e.currentTarget, async () => { if (await ask('Eliminare i mondi rimossi?', 'Spariscono per sempre, con le modifiche fatte in Urbe. I mondi originali non cambiano.', 'Elimina')) { await api('purge', {}); await refresh(); library(); } });
  for (const b of d.querySelectorAll('[data-open]')) b.onclick = () => { d.close(); if (b.dataset.open !== app.world) guard(null, () => openWorld(b.dataset.open)); };
  if ($('#br')) $('#br').onclick = (e) => guard(e.currentTarget, () => browse());
  for (const b of d.querySelectorAll('[data-dup]')) b.onclick = () => guard(b, () => app.duplicate(b.dataset.dup));
  for (const b of d.querySelectorAll('[data-dl]')) b.onclick = () => guard(b, () => download(b.dataset.dl));
  for (const b of d.querySelectorAll('[data-rm]')) b.onclick = () => guard(b, async () => {
    if (!await ask(`Rimuovere ${b.dataset.rm}?`, local ? 'Il mondo esce da Urbe con le modifiche che non hai scaricato. L’originale e i nomi restano.' : `${app.topo.sets ? 'La copia, con le modifiche, esce dall’elenco. La topografia resta.' : 'La copia, con le modifiche e i nomi, esce dall’elenco.'} Occupa ancora spazio finché non elimini i mondi rimossi da qui.`, 'Rimuovi')) return;
    await app.topo.flush(); await api('remove', { w: b.dataset.rm }); if (app.world === b.dataset.rm) app.world = null; await refresh(); library();
  });
}
/** Lo .zip arriva a pezzi e si ricompone qui: così passa anche dalla porta della Torre. */
async function download(w) {
  if (local) { await app.topo.flush(); progress('Preparo lo .zip…'); try { local.save(await local.zip(w), `${w}.zip`); } finally { progress(''); } return; }
  const { token } = await api('export-start', { w }), parts = []; let n = 0;
  try {
    for (let end = false; !end;) { const q = await fetch(`/export-part?token=${token}`); if (!q.ok) throw new Error('Scaricamento non riuscito'); end = !!q.headers.get('X-Fine'); parts.push(await q.blob()); n += parts.at(-1).size; progress(`Preparo lo .zip: ${fmt(Math.round(n / 1e6))} MB`); }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(parts, { type: 'application/zip' })); a.download = `${w}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  } finally { progress(''); }
}
async function send(token, path, file, tick) {
  let at = 0; do { await api(`import-file?${new URLSearchParams({ token, path, at })}`, file.slice(at, at + PART)); at += PART; tick?.(Math.min(at, file.size)); } while (at < file.size);
}
const progress = (t) => { const p = $('#prog'); if (p) p.textContent = t; };
if (local) local.say = (t) => { if ($('#lib').open) progress(t); else toast(t); };
async function done(id) { $('#lib').close(); await refresh(id); toast(`${id} è pronto`); }
const SKIP = /(^|\/)(session\.lock|\.DS_Store|gc-logs|logs)(\/|$)/;
async function bring(btn, files, archive) {
  if (!$('#lib').open) library();
  await guard(btn, async () => {
    if (local) {
      try {
        const id = await local.open(files, archive), n = await local.names(id);
        if (n && (!n.now.length || await ask('Usare i nomi ricordati?', `Per questo mondo il browser ricorda ${fmt(n.saved.length)} nomi, diversi dai ${fmt(n.now.length)} salvati nel mondo.`, 'Usa quelli ricordati'))) await api(`topo?w=${encodeURIComponent(id)}`, { features: n.saved });
        await done(id);
      } finally { progress(''); }
      return;
    }
    if (archive) {
      const { token } = await api('import-start', { name: archive.name, size: archive.size });
      try { await send(token, 'archivio', archive, (n) => progress(`Carico ${archive.name}: ${fmt(Math.round(n / 1e6))} di ${fmt(Math.round(archive.size / 1e6))} MB`)); progress(`Apro ${archive.name}…`); await done((await job('import-end', { token, archive: true })).id); }
      catch (e) { api('import-end', { token, cancel: true }).catch(() => {}); throw e; } finally { progress(''); }
      return;
    }
    files = files.filter((f) => !SKIP.test(f.path)); if (!files.some((f) => /(^|\/)level\.dat$/.test(f.path))) throw new Error('In quella cartella non c’è level.dat: scegli la cartella del salvataggio');
    const { token } = await api('import-start', { name: files[0].path.split('/')[0], size: files.reduce((n, f) => n + f.file.size, 0) }); let i = 0, n = 0;
    try {
      const next = async () => { while (i < files.length) { const f = files[i++]; await send(token, f.path, f.file); progress(`Copio il mondo: ${fmt(++n)} di ${fmt(files.length)} file`); } };
      await Promise.all([next(), next(), next(), next()]);
      await done((await job('import-end', { token })).id);
    } catch (e) { i = files.length; api('import-end', { token, cancel: true }).catch(() => {}); throw e; } finally { progress(''); }
  });
}
async function walk(entry, out, base = '') {
  if (entry.isFile) { out.push({ path: base + entry.name, file: await new Promise((y, n) => entry.file(y, n)) }); return; }
  const r = entry.createReader(); for (;;) { const L = await new Promise((y, n) => r.readEntries(y, n)); if (!L.length) break; for (const e of L) await walk(e, out, `${base}${entry.name}/`); }
}
let over;
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag'); clearTimeout(over); over = setTimeout(() => document.body.classList.remove('drag'), 200); });
addEventListener('drop', async (e) => {
  e.preventDefault(); const en = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean), f = e.dataTransfer.files[0];
  if (en[0]?.isDirectory) { const out = []; await walk(en[0], out); bring(null, out); } else if (f && /\.(zip|tar|gz|tgz)$/i.test(f.name)) bring(null, null, f); else toast('Trascina la cartella di un mondo, un .zip o un .tar.gz');
});
$('#world').onclick = library;
window.urbe = app;
guard(null, () => refresh());
