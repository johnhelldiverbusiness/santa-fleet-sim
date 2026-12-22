// The monitor itself: it warms up, the picture collapses to a dot when it is switched off, and the lines that never
// change have burned in a little. The glass bulges, so its edges bow outward inside a grey frame.
import { scale, whenScaled } from './ui.js';
const calm = () => document.body.classList.contains('reduce-motion') || localStorage.getItem('osn.calm') === '1' || (localStorage.getItem('osn.calm') === null && matchMedia('(prefers-reduced-motion: reduce)').matches);
const cover = document.createElement('div'); cover.id = 'power'; cover.hidden = true;
export function initTube() {
  const burn = document.createElement('div'); burn.id = 'burn'; burn.setAttribute('aria-hidden', 'true');
  burn.innerHTML = '<span>NORAD CMC</span><span>TOP SECRET NOFORN</span><span></span>'; const frame = document.createElement('div'); frame.id = 'bezel'; frame.setAttribute('aria-hidden', 'true');
  document.getElementById('tube').after(burn, frame, cover);
  const draw = () => {
    const w = innerWidth, h = innerHeight, k = Math.min(2, Math.max(1, scale)), d = 11 * k, m = 2 * k, c = 2 * m - d, r = 8 * k; // d: inset at the corners, m: in the middle of a side
    const glass = `M${d + r} ${d - 1}Q${w / 2} ${c} ${w - d - r} ${d - 1}Q${w - d} ${d} ${w - d + 1} ${d + r}Q${w - c} ${h / 2} ${w - d + 1} ${h - d - r}Q${w - d} ${h - d} ${w - d - r} ${h - d + 1}Q${w / 2} ${h - c} ${d + r} ${h - d + 1}Q${d} ${h - d} ${d - 1} ${h - d - r}Q${c} ${h / 2} ${d - 1} ${d + r}Q${d} ${d} ${d + r} ${d - 1}Z`;
    frame.innerHTML = `<svg width="${w}" height="${h}"><path fill="#34332f" fill-rule="evenodd" d="M0 0H${w}V${h}H0Z${glass}"/><path fill="none" stroke="#000" stroke-width="${2 * k}" d="${glass}"/><path fill="none" stroke="#5c5a53" stroke-width="1" d="${glass}" transform="translate(${w / 2} ${h / 2}) scale(${1 + (2.6 * k) / w} ${1 + (2.6 * k) / h}) translate(${-w / 2} ${-h / 2})"/></svg>`;
  };
  draw(); addEventListener('resize', draw); whenScaled(draw);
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
// a new screen is painted from the top down, as fast as the line could send it
export function repaint(el) { if (!calm()) el.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 260, easing: 'steps(16)' }); }
