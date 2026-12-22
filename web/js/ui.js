// Screen basics shared by both pages: the character grid, the monitor type, code page 437 text, and chart drawing with
// real pixels. The whole interface is laid out in EGA pixels (8 x 14 characters) and scaled up by a whole number.
import { EGA } from './crt.js';
import { COLOR } from './theme.js';

// the largest whole scale that still leaves EGA's 80 x 25 characters (640 x 350); phones get 1:1
export const gridScale = (w, h) => Math.max(1, Math.floor(Math.min(w / 640, h / 350)));
export const gridSize = (w, h) => { const s = gridScale(w, h); return { scale: s, cols: Math.floor(w / s / 8), rows: Math.floor(h / s / 14) }; };
export const deskCols = (w) => (w >= 760 ? 24 : 20); // characters in the columns beside the globe
// Text is redrawn several times a second. While the mouse button is down on it nothing is, or the button that was pressed
// would be gone before it is let go and the click lost. Dragging the time bar or the globe does not count.
let down = false;
export const pressing = () => down;
if (globalThis.addEventListener) {
  addEventListener('pointerdown', (e) => { down = !e.target.closest?.('canvas, input'); }, true);
  const up = () => setTimeout(() => { down = false; }, 0); // the click itself comes right after
  for (const n of ['pointerup', 'pointercancel', 'blur']) addEventListener(n, up, true);
  addEventListener('pointermove', (e) => { if (down && !e.buttons) down = false; }, true);
}
export let scale = 1;
const onScale = [];
export function initScreen() {
  const set = () => {
    scale = gridScale(innerWidth, innerHeight);
    document.documentElement.style.setProperty('--s', scale); document.documentElement.style.setProperty('--col', `${deskCols(innerWidth / scale) * 8 + 8}px`);
    onScale.forEach((f) => f(scale));
  };
  const tube = document.createElement('div'); tube.id = 'tube'; tube.className = 'flicker'; tube.setAttribute('aria-hidden', 'true');
  document.body.after(tube); // outside the scaled page
  onScale.push((s) => tube.classList.toggle('one', s * (devicePixelRatio || 1) < 2));
  set(); addEventListener('resize', set);
  initMask();
}
export const whenScaled = (f) => { onScale.push(f); f(scale); };

// the dot triads of a shadow-mask tube (IBM 5154), staggered row by row, at device-pixel size
function initMask() {
  const c = document.createElement('canvas'); c.width = 6; c.height = 4;
  const x = c.getContext('2d'), lit = [[255, 196, 196], [196, 255, 196], [196, 196, 255]];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) { x.fillStyle = `rgb(${lit[Math.floor(((i + (j > 1 ? 3 : 0)) % 6) / 2)].join(',')})`; x.fillRect(i, j, 1, 1); }
  const r = document.documentElement.style, d = window.devicePixelRatio || 1;
  r.setProperty('--mask', `url(${c.toDataURL()})`); r.setProperty('--mask-w', `${6 / d}px`); r.setProperty('--mask-h', `${4 / d}px`);
}

// ---- monitor: the colour EGA display, or a one-colour one (green P39 or amber P134 phosphor) with normal and bright text
export const MONITORS = { ega: null, green: { lo: '#00a838', hi: '#5cff7a' }, amber: { lo: '#b06c00', hi: '#ffc040' } };
export const FADE = { ega: 0.35, green: 0.9, amber: 0.6 }; // seconds the phosphor takes to die down: P4, P39, P134
export let monitor = 'ega';
const BRIGHT = new Set(['white', 'yellow', 'lgreen', 'lcyan', 'lred', 'lmagenta', 'lblue']);
// colour of a palette entry on the current monitor
export function ink(name) {
  const m = MONITORS[monitor];
  if (!m) return EGA[LONG[name] || name];
  if (!COLOR && (name === 'yellow' || name === 'lred')) return EGA[LONG[name] || name]; // alerts keep their colour
  return ['black', 'blue', 'red'].includes(name) ? '#000000' : BRIGHT.has(name) ? m.hi : m.lo;
}
export const LONG = { lgrey: 'lightgrey', dgrey: 'darkgrey', lblue: 'lightblue', lgreen: 'lightgreen', lcyan: 'lightcyan', lred: 'lightred', lmagenta: 'lightmagenta' };
export const INKS = ['black', 'blue', 'green', 'cyan', 'red', 'magenta', 'brown', 'lgrey', 'dgrey', 'lblue', 'lgreen', 'lcyan', 'lred', 'lmagenta', 'yellow', 'white'];
export function setMonitor(name) {
  monitor = name in MONITORS ? name : 'ega';
  for (const k of INKS) document.documentElement.style.setProperty(`--${k}`, ink(k));
  document.body.classList.toggle('mono', monitor !== 'ega');
  dispatchEvent(new CustomEvent('monitor', { detail: MONITORS[monitor] && { ...MONITORS[monitor], alerts: !COLOR } }));
}

// ---- code page 437: the characters the PC had. Anything else is written the way people did then.
const MAP = { '–': '-', '—': '-', '−': '-', '×': 'x', '…': '...', 'Δ': 'δ', 'γ': 'k', '⅛': '1/8', '¾': '3/4', '⅓': '1/3', '’': "'", '‘': "'", '“': '"', '”': '"', '≠': '<>', '†': '+', '³': '^3', '⁻': '-' };
const RX = new RegExp(`[${Object.keys(MAP).join('')}]`, 'g');
export const cp437 = (s) => s.replace(RX, (c) => MAP[c]);
export function keepCP437(root) {
  const fix = (n) => { if (n.nodeType === 3) { RX.lastIndex = 0; if (RX.test(n.data)) { RX.lastIndex = 0; n.data = cp437(n.data); } } else if (n.nodeType === 1) n.childNodes.forEach(fix); };
  fix(root);
  new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') fix(m.target); else m.addedNodes.forEach(fix); } }).observe(root, { childList: true, characterData: true, subtree: true });
}

// tooltip in screen (EGA) pixels, kept on the screen
export function placeTip(tip, e) {
  tip.style.left = `${Math.min(e.clientX / scale + 10, innerWidth / scale - tip.offsetWidth - 4)}px`;
  tip.style.top = `${Math.min(e.clientY / scale + 10, innerHeight / scale - tip.offsetHeight - 4)}px`;
}

// ---- charts
// The same three series styles everywhere: colour plus a line pattern, so they also work on a one-colour monitor.
export const CH = COLOR ? { a: { color: 'var(--lcyan)' }, b: { color: 'var(--yellow)', dash: '6 2' }, c: { color: 'var(--lgreen)', dash: '2 2' }, ref: { color: 'var(--lgrey)', dash: '1 3' } } : { a: { color: 'var(--white)' }, b: { color: 'var(--lgrey)', dash: '6 2' }, c: { color: 'var(--lgrey)', dash: '2 2' }, ref: { color: 'var(--dgrey)', dash: '1 3' } };
export const BAR = COLOR ? 'var(--lcyan)' : 'var(--lgrey)';
// legend drawn from the series themselves, so it cannot disagree with the chart
export function legend(id, items, { swatch = false } = {}) {
  const el = document.querySelector(`[data-legend="${id}"]`);
  if (el) el.innerHTML = items.map((s) => `<span class="lg-item">${swatch ? `<i class="swatch" style="background:${s.color}"></i>`
    : `<svg class="key" width="16" height="6" viewBox="0 0 16 6"><line x1="0" x2="16" y1="3" y2="3" stroke="${s.color}" stroke-width="2"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/></svg>`}${s.name}</span>`).join('');
}

// Draw an SVG chart's shapes on a canvas one EGA pixel at a time (Bresenham lines, no anti-aliasing); its text and the
// moving markers stay as they are. Understands what the charts use: line, rect, and M/L/H/V paths.
export function linePixels(x0, y0, x1, y1, put) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  if (![x0, y0, x1, y1].every(Number.isFinite)) { console.error('chart point is not a number'); return; } // would never reach its end
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let e = dx + dy;
  for (;;) {
    put(x0, y0);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * e;
    if (e2 >= dy) { e += dy; x0 += sx; }
    if (e2 <= dx) { e += dx; y0 += sy; }
  }
}
export function pathPoints(d) {
  const out = []; let x = 0, y = 0;
  for (const m of d.matchAll(/([MLHV])\s*(-?[\d.e+-]+)(?:[ ,]+(-?[\d.e+-]+))?/g)) {
    if (m[1] === 'H') x = +m[2]; else if (m[1] === 'V') y = +m[2]; else { x = +m[2]; y = +m[3]; }
    out.push([x, y]);
  }
  return out;
}
export function pixelate(el) {
  const svg = el.querySelector('svg'); if (!svg) return;
  const [, , W, H] = svg.getAttribute('viewBox').split(' ').map(Number);
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 'px-chart';
  svg.before(cv); el.classList.add('px-host');
  const items = [];
  for (const n of svg.querySelectorAll('line, rect, path')) {
    if (n.matches('.now, .hover, .hit') || n.getAttribute('fill') === 'transparent') continue;
    const g = (k) => +n.getAttribute(k);
    const stroke = n.getAttribute('stroke') || (n.closest('.grid') ? 'var(--dgrey)' : null), fill = n.getAttribute('fill') || (n.matches('.bar') ? BAR : null);
    const dash = (n.getAttribute('stroke-dasharray') || (n.closest('.grid') ? '1 3' : '')).split(' ').map(Number).filter(Boolean);
    const w = Math.max(1, Math.round(parseFloat(n.getAttribute('stroke-width') || 1)));
    if (n.tagName === 'rect') items.push({ r: [g('x'), g('y'), g('width'), g('height')], c: fill });
    else items.push({ p: n.tagName === 'line' ? [[g('x1'), g('y1')], [g('x2'), g('y2')]] : pathPoints(n.getAttribute('d')), c: stroke, dash, w });
    n.style.visibility = 'hidden';
  }
  const draw = () => {
    const x = cv.getContext('2d'); x.clearRect(0, 0, W, H);
    const col = (c) => (c?.startsWith('var(--') ? ink(c.slice(6, -1)) : c);
    for (const it of items) {
      x.fillStyle = col(it.c);
      if (it.r) { const [a, b, w, h] = it.r; x.fillRect(Math.round(a), Math.round(b), Math.max(1, Math.round(w)), Math.max(1, Math.round(b + h) - Math.round(b))); continue; }
      let k = 0; const on = it.dash[0] || 1, per = it.dash.length ? on + it.dash[1] : 1;
      for (let i = 1; i < it.p.length; i++) linePixels(...it.p[i - 1], ...it.p[i], (px, py) => { if (k++ % per < on) x.fillRect(px, py, 1, it.w); });
    }
  };
  draw(); el._redraw = draw;
}
if (typeof window !== 'undefined') addEventListener('monitor', () => document.querySelectorAll('.px-host').forEach((e) => e._redraw?.()));

// a select shown as  ◄ value ►  (the browser's own pop-up list would be modern)
export function cycler(sel) {
  if (sel.dataset.cycler) return; sel.dataset.cycler = '1';
  const w = document.createElement('span'); w.className = 'cycler';
  w.innerHTML = '<button type="button" aria-label="Previous">◄</button><span class="cy-v" aria-live="polite"></span><button type="button" aria-label="Next">►</button>';
  sel.before(w); sel.hidden = true;
  const [a, b] = w.querySelectorAll('button'), show = () => { w.querySelector('.cy-v').textContent = sel.selectedOptions[0]?.textContent || ''; };
  const go = (d) => { const n = sel.options.length; if (!n) return; sel.selectedIndex = (sel.selectedIndex + d + n) % n; show(); sel.dispatchEvent(new Event('change')); };
  a.addEventListener('click', () => go(-1)); b.addEventListener('click', () => go(1));
  sel.addEventListener('refresh', show); new MutationObserver(show).observe(sel, { childList: true }); show();
}
