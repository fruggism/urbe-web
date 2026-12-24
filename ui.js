export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ICONS = {
  updown: 'm8 9 4-4 4 4M8 15l4 4 4-4',
  layers: 'M12 4 3 9l9 5 9-5zM3 13.5l9 5 9-5',
  map: 'M9 4 3 6.5v13.5L9 17.5l6 2.5 6-2.5V4l-6 2.5zM9 4v13.5M15 6.5V20', copy: 'M9 9h11v11H9zM15 9V4H4v11h5', cut: 'M8.2 8.2 20 20M20 4 8.2 15.8M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  paste: 'M8 5H5v16h14V5h-3M8 3h8v4H8zM12 11v6M9.5 14.5 12 17l2.5-2.5', sign: 'M12 3v18M12 5H5L3 7.5 5 10h7M12 11h7l2 2.5-2 2.5h-7', globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM15.3 15.3 20 20', flat: 'M4 4h16v16H4zM4 12h16M12 4v16', cube: 'M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4', flame: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-3.500 2-4.500 0 2 1 3 2 3 1.500-2 .5-6 2-9.500z', star: 'm12 3 2.600 6 6.400.6-4.800 4.300 1.400 6.400L12 17l-5.600 3.300 1.400-6.400L3 9.600 9.400 9z',
  plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', compass: 'M12 3l4 9-4 9-4-9zM8 12h8', close: 'M6 6l12 12M18 6 6 18', check: 'm5 12.500 4.500 4.500L19 7.500', undo: 'M8 5 4 9l4 4M4 9h10a5.500 5.500 0 0 1 0 11H9', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  down: 'M12 4v11M7.500 10.500 12 15l4.500-4.500M4 20h16', open: 'M3 19V5h6l2 3h10v11z', archive: 'M3 4h18v4H3zM5 8v12h14V8M10 12h4', path: 'm5 7 5 5-5 5M12 18h7', ground: 'M12 3v10M8 9.500l4 4 4-4M3 19h18', home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  columns: 'M5 3h4v18H5zM10 3h4v18h-4zM15 3h4v18h-4z', eye: 'M2.500 12C6 6 18 6 21.500 12 18 18 6 18 2.500 12zM14.500 12a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z', eyeoff: 'M2.500 12C6 6 18 6 21.500 12 18 18 6 18 2.500 12zM4 4l16 16',
  zona: 'M4 8l7-4 9 5-2 10-11 1z', via: 'M8 3 4 21M16 3l4 18M12 4v3M12 10.500v3M12 17v3', palazzo: 'M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3', luogo: 'M12 21c-4-5-7-8-7-11.500a7 7 0 0 1 14 0C19 13 16 16 12 21zM14.500 9.500a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z',
};
Object.assign(ICONS, {
  tools: 'M14.500 6.500a4 4 0 0 0 5 5L11 20a2.100 2.100 0 0 1-3-3l8.500-8.500M14.500 6.500 17 4a4.500 4.500 0 0 0-6 5.500M4 4l5 5', ruler: 'M3 16 16 3l5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9h.01', broom: 'M20 4 12 12M9 11l4 4-3 6H4l1-6zM7 16l-1 5',
  right: 'M20 4v6h-6M20 10a8 8 0 1 0 0 5', left: 'M4 4v6h6M4 10a8 8 0 1 1 0 5', mirrorx: 'M12 3v18M9 7 3 17h6zM15 7l6 10h-6z', mirrorz: 'M3 12h18M7 9 17 3v6zM7 15l10 6v-6z', swap: 'M4 8h14l-3-3M20 16H6l3 3', shelf: 'M4 4h16v16H4zM4 12h16M8 8h4M8 16h4', person: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4 21c0-5 3-7 8-7s8 2 8 7', bed: 'M3 6v13M3 16h18v3M21 16v-4H3M7 9h3v3H7z', chest: 'M4 7h16v12H4zM4 12h16M11 11h2v3h-2z', cage: 'M4 4h16v16H4zM9 4v16M15 4v16M4 9h16M4 15h16', slice: 'M3 12h18M6 8V5h12v3M6 16v3h12v-3', relief: 'M3 19 9 8l4 6 3-4 5 9zM3 5h5', paper: 'M4 5l5-1 6 2 5-1v14l-5 1-6-2-5 1zM8 12l3-2 3 3 3-2',
});
ICONS.back = 'm14.500 5-7 7 7 7'; ICONS.pencil = 'm4 20 1-4L16 5l3 3L8 19zM14 7l3 3';
export const icon = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
/** Pulsante di sola icona: il nome resta leggibile al passaggio e agli screen reader. */
export const ico = (id, i, label, extra = '') => `<button class="ico ${i === 'close' ? 'x' : i === 'trash' ? 'red' : ''}" ${id ? `id="${id}"` : ''} title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${icon(i)}</button>`;
export const fmt = (n) => Number(n).toLocaleString('it-IT');
export async function api(path, body) {
  const r = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', body: body instanceof Blob ? body : JSON.stringify(body) }).catch(() => { throw new Error('Urbe non risponde: riaprila e riprova'); });
  const j = await r.json(); if (!r.ok) throw new Error(j.error); return j;
}
let timer;
export function toast(text, action, fn) {
  const t = $('#toast'); t.textContent = text; if (action) { const b = document.createElement('button'); b.textContent = action; b.onclick = () => { t.classList.remove('on'); fn(); }; t.append(b); }
  t.classList.add('on'); clearTimeout(timer); timer = setTimeout(() => t.classList.remove('on'), action ? 9000 : 5000);
}
/** Avvia un lavoro lungo e ne aspetta il risultato. */
export async function job(path, body, tick) {
  const first = await api(path, body), id = first.job; if (!id) return first; // senza server il risultato è già qui
  for (let ms = 30; ; ms = Math.min(400, ms * 1.5)) { await new Promise((y) => setTimeout(y, ms)); const r = await api(`job?id=${id}`); if (!r.wait) return r; if (r.note) tick?.(r.note); }
}
/** Icona bianca su tessera colorata. */
export const badge = (i, color, big = '') => `<span class="badge ${big}" style="--c:${color}">${icon(i)}</span>`;
/** Azione di un pulsante: lo disattiva finché dura e mostra gli errori. */
export async function guard(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(e.message); } finally { if (btn?.isConnected) btn.disabled = false; }
}
export function ask(title, text, ok) {
  const d = $('#ask'); d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button value="">Annulla</button><button class="main red" value="ok">${esc(ok)}</button></div></form>`;
  d.returnValue = ''; d.showModal(); return new Promise((y) => { d.onclose = () => y(d.returnValue === 'ok'); });
}
/** Chiede un nome; null se si annulla. */
export function askName(title, value, ok) {
  const d = $('#ask'); d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><input id="an" maxlength="80" required aria-label="Nome" value="${esc(value)}"><div class="row"><button type="button" id="ax">Annulla</button><button class="main" value="ok">${esc(ok)}</button></div></form>`;
  $('#ax').onclick = () => d.close(''); d.returnValue = ''; d.showModal(); $('#an').select();
  return new Promise((y) => { d.onclose = () => y(d.returnValue === 'ok' ? $('#an').value.trim() : null); });
}
export function hint(t) { const h = $('#hint'); h.hidden = !t; h.textContent = t || ''; }
