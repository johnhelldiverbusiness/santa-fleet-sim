// A 1980s display for any three.js scene. The scene is drawn into an EGA-sized framebuffer (350 lines, 640 columns
// per 4:3 of width, nearest-neighbour), every pixel is snapped to the 16-colour IBM EGA palette with 4x4 ordered
// (Bayer) dithering, and the result goes through a CRT shader: barrel curvature, a beam profile per scanline, an
// aperture-grille mask, phosphor glow, vignette and a faint flicker. Nothing reaches the screen that an EGA card
// could not have produced; the CRT part only imitates the tube.
import * as THREE from 'three';

// EGA-era colour is just numbers: no colour management, every colour and texture is used as raw sRGB values
THREE.ColorManagement.enabled = false;

// IBM EGA default palette (sRGB, 0x00/0x55/0xAA/0xFF levels)
export const EGA = {
  black: '#000000', blue: '#0000aa', green: '#00aa00', cyan: '#00aaaa', red: '#aa0000', magenta: '#aa00aa', brown: '#aa5500', lightgrey: '#aaaaaa',
  darkgrey: '#555555', lightblue: '#5555ff', lightgreen: '#55ff55', lightcyan: '#55ffff', lightred: '#ff5555', lightmagenta: '#ff55ff', yellow: '#ffff55', white: '#ffffff',
};
const PAL = Object.values(EGA).map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255));

const vert = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
// pass 1, at EGA resolution: framebuffer colour + 4x4 ordered (Bayer) dither, snapped to the 16 EGA colours
const quantFrag = `
uniform sampler2D src;
uniform vec2 srcSize;
uniform float mono;
uniform vec3 pal[16];
varying vec2 vUv;
float m2(vec2 c) { return 2.0 * c.x * (1.0 - c.y) + c.y * (3.0 - 2.0 * c.x); } // [[0, 2], [3, 1]]
float bayer(vec2 p) { // the 4x4 Bayer matrix: 4 M2(p mod 2) + M2(floor(p / 2) mod 2), 0..15 -> -0.47..0.47
  return (4.0 * m2(mod(p, 2.0)) + m2(mod(floor(p / 2.0), 2.0))) / 16.0 - 0.469;
}
void main() {
  vec2 t = floor(vUv * srcSize);
  vec3 c = texture2D(src, (t + 0.5) / srcSize).rgb + bayer(t) * 0.34;
  vec3 best = pal[0]; float bd = 1e9;
  for (int k = 0; k < 16; k++) { vec3 d = c - pal[k]; float e = dot(d * vec3(0.30, 0.59, 0.11), d) + 0.15 * dot(d, d); if (e < bd) { bd = e; best = pal[k]; } }
  if (mono > 0.5) { // a monochrome green screen (night vision): black, green, light green by brightness
    float l = dot(best, vec3(0.30, 0.59, 0.11));
    best = l < 0.12 ? vec3(0.0) : l < 0.5 ? vec3(0.0, 0.667, 0.0) : vec3(0.333, 1.0, 0.333);
  }
  gl_FragColor = vec4(best, 1.0);
}`;
// pass 2, at screen resolution: the tube (curvature, beam, mask, glow, vignette, flicker); it adds no new colours
const frag = `
uniform sampler2D ega;
uniform vec2 srcSize;
uniform float curve, scan, mask, glow, flicker, time, crt;
varying vec2 vUv;
vec3 px(vec2 t) { return texture2D(ega, (floor(t) + 0.5) / srcSize).rgb; }
vec2 barrel(vec2 uv) { vec2 c = uv * 2.0 - 1.0; c *= 1.0 + curve * dot(c, c); return c * 0.5 + 0.5; }
void main() {
  vec2 uv = crt > 0.5 ? barrel(vUv) : vUv;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 t = uv * srcSize;
  vec3 col = px(t);
  if (crt > 0.5) {
    vec3 g = px(t + vec2(1.0, 0.0)) + px(t - vec2(1.0, 0.0)) + px(t + vec2(0.0, 1.0)) + px(t - vec2(0.0, 1.0));
    col += g * 0.25 * glow;                                   // phosphor bleeding into neighbours
    float ph = fract(t.y) - 0.5;
    col *= mix(1.0, 1.25 * exp(-ph * ph * 9.0), scan);        // beam profile across each scanline
    float m = mod(gl_FragCoord.x, 3.0);
    vec3 tri = m < 1.0 ? vec3(1.0, 0.72, 0.72) : m < 2.0 ? vec3(0.72, 1.0, 0.72) : vec3(0.72, 0.72, 1.0);
    col *= mix(vec3(1.0), tri, mask);                         // aperture grille
    vec2 c = uv * 2.0 - 1.0;
    col *= 1.0 - 0.28 * dot(c * c, c * c);                    // vignette
    float corner = length(max(abs(c) - 0.96, 0.0));
    col *= 1.0 - smoothstep(0.0, 0.04, corner);               // rounded tube corners
    col *= 1.0 + flicker * 0.02 * sin(time * 61.0);
  }
  gl_FragColor = vec4(col, 1.0);
}`;

export function createCRT(renderer, { lines = 350 } = {}) {
  const opt = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const rt = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: true });
  const rq = new THREE.WebGLRenderTarget(4, 4, { ...opt, depthBuffer: false });
  const srcSize = { value: new THREE.Vector2(4, 4) };
  const uq = { src: { value: rt.texture }, srcSize, mono: { value: 0 }, pal: { value: PAL.map((p) => new THREE.Vector3(...p)) } };
  const u = {
    ega: { value: rq.texture }, srcSize, outSize: { value: new THREE.Vector2(4, 4) },
    curve: { value: 0.045 }, scan: { value: 0.55 }, mask: { value: 0.35 }, glow: { value: 0.35 }, flicker: { value: 1 }, time: { value: 0 }, crt: { value: 1 },
    mono: uq.mono,
  };
  const mk = (uniforms, fragmentShader) => { const sc = new THREE.Scene(); sc.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader, depthTest: false, depthWrite: false }))); return sc; };
  const quantScene = mk(uq, quantFrag), post = mk(u, frag);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let w0 = 0, h0 = 0;
  const api = {
    lines,
    // EGA width: 640 columns for a 4:3 picture, more for a wider window (the pixels keep EGA's tall shape)
    size() {
      const s = renderer.getSize(new THREE.Vector2());
      const w = Math.max(64, Math.round(640 * (s.x / s.y) / (4 / 3))), h = lines;
      if (w !== w0 || h !== h0) { rt.setSize(w, h); rq.setSize(w, h); srcSize.value.set(w, h); w0 = w; h0 = h; }
      u.outSize.value.set(s.x * renderer.getPixelRatio(), s.y * renderer.getPixelRatio());
    },
    render(scene, camera, now = performance.now()) {
      api.size();
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.setRenderTarget(rq);
      renderer.render(quantScene, cam);
      renderer.setRenderTarget(null);
      u.time.value = now / 1000;
      renderer.render(post, cam);
    },
    set(opts) { for (const [k, v] of Object.entries(opts)) if (u[k]) u[k].value = v; },
    get crtOn() { return u.crt.value > 0.5; },
    // the curvature: where on the scene (0-1 uv, y down) the tube shows the point at screen uv
    toScene(x, y) {
      if (u.crt.value < 0.5) return [x, y];
      const cx = x * 2 - 1, cy = y * 2 - 1, k = 1 + u.curve.value * (cx * cx + cy * cy);
      return [(cx * k + 1) / 2, (cy * k + 1) / 2];
    },
    // the inverse: where on the screen a scene point appears (a few fixed-point steps)
    toScreen(x, y) {
      if (u.crt.value < 0.5) return [x, y];
      let sx = x, sy = y;
      for (let i = 0; i < 6; i++) { const [a, b] = api.toScene(sx, sy); sx += x - a; sy += y - b; }
      return [sx, sy];
    },
  };
  return api;
}
// map a pointer event on `canvas` through the tube's curvature to client coordinates on the flat scene
export function pointerToScene(crt, canvas, clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  const [x, y] = crt.toScene((clientX - r.left) / r.width, (clientY - r.top) / r.height);
  return [r.left + x * r.width, r.top + y * r.height];
}
