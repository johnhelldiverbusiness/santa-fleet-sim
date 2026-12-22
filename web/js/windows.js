// Windows: the floating ones move (drag the title, or anywhere on a picture) and change size (drag an edge or corner);
// the side panels and the answer window change size at their inner edge. Double-click a title to put one back. The
// layout is kept for the next visit. On a phone everything stays where it is.
import { scale } from './ui.js';

const KEY = 'osn.windows2', FLOAT = { feed: [160, 48], 'cell-info': [160, 28], 'radar-wrap': [66, 80], 'refuel-cam': [120, 80], legend: [80, 28], teletype: [160, 48], 'refuel-info': [120, 28] };
const ANYWHERE = new Set(['radar-wrap', 'refuel-cam', 'legend']), EDGE = 3, CORNER = 9;
const wide = () => innerWidth >= 640;
let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage blocked or damaged */ }
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage blocked */ } };
const $ = (id) => document.getElementById(id), tell = () => dispatchEvent(new Event('resize'));
// keeps a box inside its area: { x, y, w, h (null: as tall as its text) }
export function fit(b, W, H, [mw, mh]) {
  const w = Math.min(W, Math.max(mw, Math.round(b.w))), h = b.h == null ? null : Math.min(H, Math.max(mh, Math.round(b.h)));
  return { w, h, x: Math.max(0, Math.min(W - w, Math.round(b.x))), y: Math.max(0, Math.min(H - (h ?? 14), Math.round(b.y))) };
}
let front = 5;

function floating(el, min) {
  const area = el.offsetParent || el.parentElement, id = el.id;
  const put = (b) => { const f = fit(b, area.clientWidth, area.clientHeight, min); Object.assign(el.style, { left: `${f.x}px`, top: `${f.y}px`, right: 'auto', bottom: 'auto', width: `${f.w}px`, height: f.h == null ? '' : `${f.h}px`, maxWidth: 'none', maxHeight: f.h == null ? '' : 'none' }); return f; };
  const clear = () => { for (const k of ['left', 'top', 'right', 'bottom', 'width', 'height', 'maxWidth', 'maxHeight', 'zIndex']) el.style[k] = ''; };
  const restore = () => { if (!wide() || !saved[id]) clear(); else if (area.clientWidth) put(saved[id]); };
  const box = () => { const r = el.getBoundingClientRect(), a = area.getBoundingClientRect(); return { x: (r.left - a.left) / scale, y: (r.top - a.top) / scale, w: r.width / scale, h: r.height / scale }; };
  // which part of the window is under the pointer: edges as 'n s e w', 'move' for the title, '' for the contents
  const part = (e) => {
    if (!wide() || !el.closest('#globe-wrap, #view-wrap')) return '';
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / scale, y = (e.clientY - r.top) / scale, w = r.width / scale, h = r.height / scale;
    if (e.target.closest('button, a, input')) return '';
    if (el.querySelector('.close') && x > w - 40 && y < 16) return ''; // a near miss of the X does not take hold of the window
    if (x > w - CORNER && y > h - CORNER) return 'se';
    const s = (y < EDGE ? 'n' : y > h - EDGE ? 's' : '') + (x < EDGE ? 'w' : x > w - EDGE ? 'e' : '');
    return s || (ANYWHERE.has(id) || y < 16 ? 'move' : '');
  };
  el.addEventListener('pointermove', (e) => { if (!e.buttons) { const p = part(e); el.style.cursor = p === 'move' ? 'move' : p ? `${p}-resize` : ''; } });
  el.addEventListener('pointerdown', (e) => {
    const p = part(e); if (e.button || !p) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId); el.style.zIndex = ++front;
    const b = box(), x0 = e.clientX, y0 = e.clientY, auto = !el.style.height && id === 'cell-info'; let moved = false;
    const move = (m) => {
      const dx = (m.clientX - x0) / scale, dy = (m.clientY - y0) / scale; if (!moved && Math.hypot(dx, dy) < 2) return; moved = true;
      const n = { ...b };
      if (p === 'move') { n.x += dx; n.y += dy; if (auto) n.h = null; } else {
        if (p.includes('e')) n.w = Math.max(min[0], b.w + dx); if (p.includes('s')) n.h = Math.max(min[1], b.h + dy);
        if (p.includes('w')) { n.w = Math.max(min[0], b.w - dx); n.x = b.x + b.w - n.w; } if (p.includes('n')) { n.h = Math.max(min[1], b.h - dy); n.y = b.y + b.h - n.h; }
      }
      saved[id] = put(n);
    };
    const up = () => { el.removeEventListener('pointermove', move); if (moved) { keep(); tell(); } };
    el.addEventListener('pointermove', move); el.addEventListener('lostpointercapture', up, { once: true });
  });
  el.addEventListener('dblclick', (e) => { if (part(e) === 'move') { delete saved[id]; keep(); clear(); tell(); } });
  return restore;
}

// a panel that is as wide (or tall) as its inner edge is dragged to
function edge(el, side, min, max) {
  const id = el.id, prop = side === 'top' ? 'height' : 'width', name = `--${id}`;
  const near = (e) => { const r = el.getBoundingClientRect(); return wide() && Math.abs(side === 'top' ? e.clientY - r.top : e.clientX - r.left) < 5 * scale && e.target === el; };
  const restore = () => { if (wide() && saved[id]) document.documentElement.style.setProperty(name, `${Math.max(min, Math.min(max(), saved[id]))}px`); else document.documentElement.style.removeProperty(name); };
  el.addEventListener('pointermove', (e) => { if (!e.buttons) el.style.cursor = near(e) ? (side === 'top' ? 'ns-resize' : 'ew-resize') : ''; });
  el.addEventListener('pointerdown', (e) => {
    if (e.button || !near(e)) return; e.preventDefault(); el.setPointerCapture(e.pointerId);
    const b = el.getBoundingClientRect()[prop] / scale, at = side === 'top' ? e.clientY : e.clientX;
    const move = (m) => { saved[id] = Math.round(b - ((side === 'top' ? m.clientY : m.clientX) - at) / scale); restore(); tell(); };
    el.addEventListener('pointermove', move); el.addEventListener('lostpointercapture', () => { el.removeEventListener('pointermove', move); keep(); tell(); }, { once: true });
  });
  el.addEventListener('dblclick', (e) => { if (near(e)) { delete saved[id]; keep(); restore(); tell(); } });
  return restore;
}

export function initWindows() {
  const all = Object.entries(FLOAT).filter(([id]) => $(id)).map(([id, min]) => { $(id).classList.add('win'); return floating($(id), min); });
  const W = () => document.body.clientWidth, H = () => document.body.clientHeight;
  if ($('panel')) all.push(edge($('panel'), 'left', 240, () => W() - 160));
  if ($('board-bases')) all.push(edge($('board-bases'), 'left', 104, () => W() - 320));
  if ($('console')) all.push(edge($('console'), 'top', 29, () => H() - 80));
  const restore = () => all.forEach((f) => f());
  restore(); addEventListener('resize', restore);
  return { reset() { saved = {}; keep(); restore(); tell(); }, restore };
}
