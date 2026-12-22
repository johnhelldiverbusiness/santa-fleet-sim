// A 1980s display for any three.js scene. The scene is drawn into an EGA framebuffer on the page's own pixel grid (one
// pixel of the picture is one pixel of the text, see ui.js), and every pixel becomes one of the 16 colours on screen:
// colours that are already in the palette stay flat, the rest get 4x4 ordered (Bayer) dithering. The second pass only
// scales the pixels up and lets bright ones bleed a little; the glass (scanlines, dot mask) is #tube, over the whole page.
import * as THREE from 'three';

// EGA-era colour is just numbers: no colour management, every colour and texture is used as raw sRGB values
THREE.ColorManagement.enabled = false;

// IBM EGA default palette (sRGB, 0x00/0x55/0xAA/0xFF levels)
export const EGA = {
  black: '#000000', blue: '#0000aa', green: '#00aa00', cyan: '#00aaaa', red: '#aa0000', magenta: '#aa00aa', brown: '#aa5500', lightgrey: '#aaaaaa',
  darkgrey: '#555555', lightblue: '#5555ff', lightgreen: '#55ff55', lightcyan: '#55ffff', lightred: '#ff5555', lightmagenta: '#ff55ff', yellow: '#ffff55', white: '#ffffff',
};
const rgb = (list) => list.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));

const vert = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
// pass 1, at EGA resolution: snap to the palette, dithering only what is not already a palette colour
const quantFrag = `
uniform sampler2D src;
uniform vec2 srcSize;
uniform float mono, grey, alerts;
uniform vec3 pal[16], monoLo, monoHi;
varying vec2 vUv;
float m2(vec2 c) { return 2.0 * c.x * (1.0 - c.y) + c.y * (3.0 - 2.0 * c.x); } // [[0, 2], [3, 1]]
float bayer(vec2 p) { // the 4x4 Bayer matrix: 4 M2(p mod 2) + M2(floor(p / 2) mod 2), 0..15 -> -0.47..0.47
  return (4.0 * m2(mod(p, 2.0)) + m2(mod(floor(p / 2.0), 2.0))) / 16.0 - 0.469;
}
vec3 nearest(vec3 c, out float bd) {
  vec3 best = pal[0]; bd = 1e9;
  for (int k = 0; k < 16; k++) { vec3 d = c - pal[k]; float e = dot(d * vec3(0.30, 0.59, 0.11), d) + 0.15 * dot(d, d); if (e < bd) { bd = e; best = pal[k]; } }
  return best;
}
void main() {
  vec2 t = floor(vUv * srcSize);
  vec3 c = texture2D(src, (t + 0.5) / srcSize).rgb;
  float d; vec3 best = nearest(c, d);
  if (d > 0.0004) best = nearest(c + bayer(t) * 0.34, d);
  if (alerts > 0.5 && (distance(best, vec3(1.0, 1.0, 0.3333)) < 0.02 || distance(best, vec3(1.0, 0.3333, 0.3333)) < 0.02)) {} // yellow and red alerts stay as they are
  else if (mono > 0.5) { // a one-colour monitor: off, normal and bright, by brightness
    float l = dot(best, vec3(0.30, 0.59, 0.11));
    best = l < 0.22 ? vec3(0.0) : l < 0.62 ? monoLo : monoHi;
  }
  else if (grey > 0.5) { float l = dot(best, vec3(0.30, 0.59, 0.11)); best = vec3(l < 0.1 ? 0.0 : l < 0.36 ? 0.3333 : l < 0.72 ? 0.6667 : 1.0); }
  gl_FragColor = vec4(best, 1.0);
}`;
// the phosphor: what was lit a moment ago is still dying down
const fadeFrag = `
uniform sampler2D now, before;
uniform float keep;
varying vec2 vUv;
void main() { gl_FragColor = vec4(max(texture2D(now, vUv).rgb, max(vec3(0.0), texture2D(before, vUv).rgb * keep - 0.006)), 1.0); }`;
// pass 2, at screen resolution: square pixels, plus light bleeding from bright neighbours near a pixel's edge
const frag = `
uniform sampler2D ega, ghost;
uniform vec2 srcSize;
uniform float glow, trail;
varying vec2 vUv;
vec3 px(vec2 t) { return texture2D(ega, (floor(t) + 0.5) / srcSize).rgb; }
void main() {
  vec2 t = vUv * srcSize, f = fract(t);
  vec3 col = px(t);
  if (trail > 0.0) col = max(col, texture2D(ghost, (floor(t) + 0.5) / srcSize).rgb * trail);
  if (glow > 0.0) col += glow * (px(t + vec2(1.0, 0.0)) * f.x + px(t - vec2(1.0, 0.0)) * (1.0 - f.x) + px(t + vec2(0.0, 1.0)) * f.y + px(t - vec2(0.0, 1.0)) * (1.0 - f.y)) * 0.5;
  gl_FragColor = vec4(col / max(1.0, max(col.r, max(col.g, col.b))), 1.0); // brighter, but never another hue
}`;

const NVG = { lo: '#00aa00', hi: '#55ff55' };
let pair = null; // the page's one-colour monitor, if it is one
const all = new Set();
if (typeof window !== 'undefined') window.addEventListener('monitor', (e) => { pair = e.detail; all.forEach((c) => c.set({})); });

export function createCRT(renderer, { palette = Object.values(EGA), grey = false } = {}) {
  const opt = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const rt = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: true });
  const rq = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: false });
  const fades = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: false })); let tau = 0, lastMs = 0, moving = false;
  const srcSize = { value: new THREE.Vector2(4, 4) };
  const uq = { src: { value: rt.texture }, srcSize, mono: { value: 0 }, alerts: { value: 0 }, grey: { value: grey ? 1 : 0 }, monoLo: { value: new THREE.Vector3() }, monoHi: { value: new THREE.Vector3() }, pal: { value: rgb(palette).map((p) => new THREE.Vector3(...p)) } };
  const u = { ega: { value: rq.texture }, srcSize, glow: { value: 0.3 }, ghost: { value: null }, trail: { value: 0 } }, uf = { now: { value: rq.texture }, before: { value: null }, keep: { value: 0 } };
  const mk = (uniforms, fragmentShader) => { const sc = new THREE.Scene(); sc.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader, depthTest: false, depthWrite: false }))); return sc; };
  const quantScene = mk(uq, quantFrag), post = mk(u, frag), fade = mk(uf, fadeFrag);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let nvg = false;
  const api = {
    // w x h EGA pixels, each drawn as k x k device pixels
    resize(w, h, k) {
      w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
      renderer.setPixelRatio(1); renderer.setSize(Math.round(w * k), Math.round(h * k), false);
      rt.setSize(w, h); rq.setSize(w, h); fades.forEach((f) => f.setSize(w, h)); srcSize.value.set(w, h);
    },
    get size() { return [srcSize.value.x, srcSize.value.y]; },
    render(scene, camera) {
      renderer.setRenderTarget(rt); renderer.render(scene, camera);
      renderer.setRenderTarget(rq); renderer.render(quantScene, cam);
      const ms = performance.now(), dt = Math.min(0.2, (ms - lastMs) / 1000); lastMs = ms; u.trail.value = tau ? 0.55 : 0;
      if (tau) { // a turning globe would smear, so then it dies down at once
        uf.before.value = fades[0].texture; uf.keep.value = Math.exp(-dt / (moving ? 0.05 : tau)); renderer.setRenderTarget(fades[1]); renderer.render(fade, cam); fades.reverse(); u.ghost.value = fades[0].texture;
      }
      renderer.setRenderTarget(null); renderer.render(post, cam);
    },
    set(o) {
      if ('glow' in o) u.glow.value = o.glow;
      if ('fade' in o) tau = o.fade; if ('moving' in o) moving = o.moving;
      if ('nvg' in o) nvg = o.nvg; // night-vision goggles: a green picture on any monitor
      const p = nvg ? NVG : pair;
      uq.mono.value = p ? 1 : 0; uq.alerts.value = !nvg && p?.alerts ? 1 : 0;
      if (p) { const [a, b] = rgb([p.lo, p.hi]); uq.monoLo.value.set(...a); uq.monoHi.value.set(...b); }
    },
  };
  all.add(api); api.set({});
  return api;
}
