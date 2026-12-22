// The monitor itself: it warms up, the picture collapses to a dot when it is switched off, and the lines that never
// change have burned in a little. The glass bulges, so its edges bow outward inside a grey frame.
import { scale, whenScaled } from './ui.js';
const calm = () => document.body.classList.contains('reduce-motion') || localStorage.getItem('osn.calm') === '1' || (localStorage.getItem('osn.calm') === null && matchMedia('(prefers-reduced-motion: reduce)').matches);
const CHIN = 14; // the strip under the glass, in text pixels: power light, asset tag, knobs
const cover = document.createElement('div'); cover.id = 'power'; cover.hidden = true;
export function initTube() {
  const burn = document.createElement('div'); burn.id = 'burn'; burn.setAttribute('aria-hidden', 'true');
  burn.innerHTML = '<span>NORAD CMC</span><span>TOP SECRET NOFORN</span><span></span>'; const frame = document.createElement('div'); frame.id = 'bezel'; frame.setAttribute('aria-hidden', 'true');
  document.getElementById('tube').after(burn, reflection('hum'), reflection('glare'), frame, controls(), cover);
  const draw = () => {
    const w = innerWidth, H = innerHeight, k = Math.min(2, Math.max(1, scale)), chin = CHIN * scale, d = 11 * k, m = 2 * k, c = 2 * m - d, r = 8 * k, h = H - chin; // d: inset at the corners, m: in the middle of a side
    const glass = `M${d + r} ${d - 1}Q${w / 2} ${c} ${w - d - r} ${d - 1}Q${w - d} ${d} ${w - d + 1} ${d + r}Q${w - c} ${h / 2} ${w - d + 1} ${h - d - r}Q${w - d} ${h - d} ${w - d - r} ${h - d + 1}Q${w / 2} ${h - c} ${d + r} ${h - d + 1}Q${d} ${h - d} ${d - 1} ${h - d - r}Q${c} ${h / 2} ${d - 1} ${d + r}Q${d} ${d} ${d + r} ${d - 1}Z`;
    frame.innerHTML = `<svg width="${w}" height="${H}"><path fill="#34332f" fill-rule="evenodd" d="M0 0H${w}V${H}H0Z${glass}"/><path fill="none" stroke="#000" stroke-width="${2 * k}" d="${glass}"/><path fill="none" stroke="#5c5a53" stroke-width="1" d="${glass}" transform="translate(${w / 2} ${h / 2}) scale(${1 + (2.6 * k) / w} ${1 + (2.6 * k) / h}) translate(${-w / 2} ${-h / 2})"/></svg>`;
  };
  draw(); addEventListener('resize', draw); whenScaled(draw);
}
function reflection(id) { const e = document.createElement('div'); e.id = id; e.setAttribute('aria-hidden', 'true'); return e; }
// brightness and contrast: drag, wheel or arrow keys; double-click for the middle
export const turn = (v, d) => Math.max(-1, Math.min(1, Math.round((v + d) * 20) / 20));
export const filterOf = (b, c) => (b || c ? `brightness(${(1 + b * (b < 0 ? 0.6 : 0.5)).toFixed(3)}) contrast(${(1 + c * 0.4).toFixed(3)})` : '');
function controls() {
  const box = document.createElement('div'); box.id = 'knobs'; const v = {}; const load = (k) => { const n = Number(localStorage.getItem(`osn.${k}`)); return Number.isFinite(n) ? turn(n, 0) : 0; };
  box.innerHTML = '<span class="tag">CMC 04417<br>ADP EQPT RM 2</span><span class="grow"></span>' + [['bright', 'BRIGHT'], ['contrast', 'CONTRAST']].map(([k, l]) => `<label>${l}</label><i class="knob" data-k="${k}" role="slider" tabindex="0" aria-label="${l}" aria-valuemin="-1" aria-valuemax="1"><b></b></i>`).join('') + '<label>POWER</label><i class="led"></i>';
  const apply = () => { document.body.style.filter = filterOf(v.bright, v.contrast); for (const e of box.querySelectorAll('.knob')) { e.firstChild.style.transform = `rotate(${v[e.dataset.k] * 135}deg)`; e.setAttribute('aria-valuenow', v[e.dataset.k]); } };
  for (const e of box.querySelectorAll('.knob')) {
    const k = e.dataset.k; v[k] = load(k); const set = (n) => { v[k] = n; localStorage.setItem(`osn.${k}`, n); apply(); };
    e.addEventListener('wheel', (w) => { w.preventDefault(); set(turn(v[k], w.deltaY < 0 ? 0.05 : -0.05)); }, { passive: false });
    e.addEventListener('dblclick', () => set(0));
    e.addEventListener('keydown', (q) => { const d = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05 }[q.key]; if (d) { q.preventDefault(); q.stopPropagation(); set(turn(v[k], d)); } });
    e.addEventListener('pointerdown', (p) => { e.setPointerCapture(p.pointerId); const x = p.clientX, y = p.clientY, from = v[k], move = (m) => set(turn(from, (m.clientX - x + y - m.clientY) / 80)); e.addEventListener('pointermove', move); e.addEventListener('lostpointercapture', () => e.removeEventListener('pointermove', move), { once: true }); });
  }
  apply(); return box;
}
export function warmUp() {
  if (calm()) return; cover.hidden = false;
  cover.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 1500, easing: 'steps(9)' }).onfinish = () => { cover.hidden = true; };
}
export async function switchOff() {
  if (!calm()) await document.body.animate([{ transform: 'scale(1, 1)', filter: 'brightness(1)' }, { transform: 'scale(1, 0.004)', filter: 'brightness(3)', offset: 0.45 }, { transform: 'scale(0.004, 0.004)', filter: 'brightness(3)', offset: 0.8 }, { transform: 'scale(0.002, 0.002)', filter: 'brightness(0)' }], { duration: 520, fill: 'forwards', easing: 'linear' }).finished;
  cover.hidden = false; cover.style.opacity = 1; await new Promise((r) => setTimeout(r, 400));
  for (const n of ['keydown', 'pointerdown']) addEventListener(n, (e) => { e.preventDefault(); e.stopImmediatePropagation(); location.reload(); }, { capture: true, once: true });
}
// a new screen comes in from the top down, as fast as the line sends it; any key or click shows the rest at once
let coming = null; for (const n of ['keydown', 'pointerdown']) addEventListener(n, () => coming?.finish(), true);
export function repaint(el, slow = false) {
  coming?.finish(); if (calm()) return; const line = slow && localStorage.getItem('osn.line') !== '0', rows = Math.max(8, Math.round(el.clientHeight / 14));
  coming = el.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: line ? 800 : 260, easing: `steps(${line ? rows : 16})` }); coming.onfinish = () => { coming = null; };
}
