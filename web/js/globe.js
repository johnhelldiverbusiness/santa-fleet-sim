// The 3D globe: day/night Earth, city lights, local-midnight band along real zone borders, open-window shading,
// homes heat map, country borders. Stage 3+ add aircraft to `globe.scene`.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCRT } from './crt.js';
import { whenScaled, scale } from './ui.js';
import { latLonToXYZ, splitBorders } from './geo.js';
import { COLOR } from './theme.js';
import { frag as colorFrag, addSky, MAP_PALETTE } from './globe_color.js';
import { subsolarPoint } from './sun.js';
import { hhmmToMin } from './timewindow.js';
import { getJSON } from './net.js';

export const DETAIL = 2.7; // nearer than this the map shows weather, hazards and borders in full
const vert = /* glsl */ `
varying vec2 vUv;
varying vec3 vPos;
void main() {
  vUv = uv;
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D nightMap, heatMap, tzMap, rainMap;
uniform vec3 sunDir;
uniform float utcMin, twilight, bandHalf, winStart, winEnd;
uniform float showLights, showBand, showWindow, showHeat, showRain, near;
uniform vec2 texel;
varying vec2 vUv;
varying vec3 vPos;

// The map is drawn as lines on black, like a plotting board: grid, day/night line, and the zones being worked now.
// Coasts and borders are real line geometry (below); nothing is filled except by the optional layers.
void main() {
  vec3 n = normalize(vPos);
  vec2 p = floor(gl_FragCoord.xy), px = fwidth(vUv);
  vec3 dim = vec3(0.3333), mid = vec3(0.6667), col = vec3(0.0);
  float dash = step(mod(p.x + p.y, 4.0), 0.5);
  // grid every 30 degrees, dotted
  vec2 q = abs(fract(vec2(vUv.x * 12.0, vUv.y * 6.0) + 0.5) - 0.5) / vec2(12.0, 6.0);
  float seam = step(0.2, px.x); // the wrap at 180 degrees
  float grid = max(step(q.x, px.x * 0.5) * step(abs(n.y), 0.97), step(q.y, px.y * 0.5)) * (1.0 - seam);
  col = mix(col, dim, grid * dash);
  vec4 h = texture2D(heatMap, vUv);
  if (showHeat > 0.5 && h.a > 0.5) col = h.rgb;
  float off = texture2D(tzMap, vec2(vUv.x, 1.0 - vUv.y)).r;
  float lm = mod(utcMin + off, 1440.0);
  float inWin = winStart > winEnd ? float(lm >= winStart || lm < winEnd) : float(lm >= winStart && lm < winEnd);
  float dots = step(mod(p.y, 6.0), 0.5) * step(mod(p.x + 3.0 * mod(floor(p.y / 6.0), 2.0), 6.0), 0.5);
  col = mix(col, dim, inWin * showWindow * dots * (1.0 - showHeat));
  float rv = floor(texture2D(rainMap, vec2(vUv.x, 1.0 - vUv.y)).r * 255.0 / 40.0 + 0.5) * showRain;
  // satellite rain: hatched light and moderate, solid yellow dots heavy; snow the same in white dots
  if (near < 0.5) { if (rv == 3.0 || rv > 5.5) col = mix(col, dim, step(mod(p.x - p.y, 4.0), 0.5)); } // from far away: only what is heavy, and quietly
  else if (rv > 3.5) col = mix(col, vec3(1.0), step(mod(p.x + 2.0 * mod(p.y, 2.0), 4.0), 0.5) * step(mod(p.y, rv > 4.5 ? 1.0 : 2.0), 0.5));
  else if (rv > 2.5) col = mix(col, vec3(1.0, 1.0, 0.3333), step(mod(p.x + p.y, 2.0), 0.5));
  else if (rv > 0.5) col = mix(col, rv > 1.5 ? mid : dim, step(mod(p.x - p.y, rv > 1.5 ? 3.0 : 4.0), 0.5));
  // town lights, off unless asked for: a spot brighter than its surroundings
  float s0 = dot(n, sunDir) + twilight * 0.5;
  vec3 nt = texture2D(nightMap, vUv).rgb;
  float lights = step(0.07, dot(nt - texture2D(nightMap, vUv, 5.0).rgb, vec3(0.33))) * step(0.03, nt.r - nt.b) * step(abs(n.y), 0.96) * step(s0, 0.0) * showLights * (1.0 - showHeat);
  col = mix(col, dim, lights);
  col = mix(col, mid, step(abs(s0), fwidth(s0) * 0.6) * step(mod(p.x + p.y, 6.0), 2.5)); // day/night line, dashed
  // the edge of the zones at local midnight
  float band = step(min(lm, 1440.0 - lm), bandHalf), edge = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 dir = k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    vec2 uv2 = vec2(vUv.x, 1.0 - vUv.y) + dir * max(texel * 0.75, px);
    float lm2 = mod(utcMin + texture2D(tzMap, vec2(fract(uv2.x), clamp(uv2.y, 0.0, 1.0))).r, 1440.0);
    edge = max(edge, band - step(min(lm2, 1440.0 - lm2), bandHalf));
  }
  col = mix(col, vec3(1.0), edge * showBand);
  gl_FragColor = vec4(col, 1.0);
}`;

export function createGlobe({ canvas, sc, tzGrid, heatCanvas, timeBaseMs }) {
  const g = sc.globe;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 200);
  camera.position.set(...latLonToXYZ(25, 10, 3.75));
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 1.15;
  controls.maxDistance = 9;
  whenScaled((k) => { controls.rotateSpeed = 0.45 / k; }); // pointer moves arrive in screen pixels
  controls.zoomSpeed = 0.8;

  const loader = new THREE.TextureLoader();
  const tex = (url) => {
    const t = loader.load(url);
    t.colorSpace = THREE.NoColorSpace; // raw values: read as data by the map shader
    t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  };

  // UTC offset grid -> float texture, south row first (DataTexture is not flipped)
  const { n_rows, n_cols } = tzGrid;
  const tzF = new Float32Array(n_rows * n_cols);
  for (let r = 0; r < n_rows; r++) {
    for (let c = 0; c < n_cols; c++) tzF[(n_rows - 1 - r) * n_cols + c] = tzGrid.data[r * n_cols + c];
  }
  const tzTex = new THREE.DataTexture(tzF, n_cols, n_rows, THREE.RedFormat, THREE.FloatType);
  tzTex.magFilter = tzTex.minFilter = THREE.NearestFilter;
  tzTex.needsUpdate = true;

  const heatTex = new THREE.CanvasTexture(heatCanvas);
  heatTex.colorSpace = THREE.NoColorSpace;
  heatTex.magFilter = heatTex.minFilter = THREE.NearestFilter; heatTex.generateMipmaps = false; // no blended levels

  const rainTex = new THREE.DataTexture(new Uint8Array(720 * 360), 720, 360, THREE.RedFormat); rainTex.wrapS = THREE.RepeatWrapping; rainTex.needsUpdate = true;

  const dw = sc.delivery_window;
  const uniforms = {
    ...(COLOR ? { dayMap: { value: tex('./textures/earth-blue-marble.jpg') } } : {}),
    nightMap: { value: tex('./textures/earth-night.jpg') },
    heatMap: { value: heatTex }, rainMap: { value: rainTex }, showRain: { value: 1 },
    tzMap: { value: tzTex },
    sunDir: { value: new THREE.Vector3(1, 0, 0) },
    utcMin: { value: 0 },
    twilight: { value: Math.sin((g.twilight_deg.value * Math.PI) / 180) },
    bandHalf: { value: g.midnight_band_half_width_min.value },
    winStart: { value: hhmmToMin(dw.local_start.value) },
    winEnd: { value: hhmmToMin(dw.local_end.value) },
    texel: { value: new THREE.Vector2(1 / n_cols, 1 / n_rows) },
    showLights: { value: 0 }, showBand: { value: 1 }, showWindow: { value: 1 }, showHeat: { value: 0 }, near: { value: 0 },
  };
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128),
    new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: COLOR ? colorFrag : frag }));
  scene.add(earth);
  const aurora = COLOR ? addSky(scene) : null;

  // the edge of the Earth: one thin line
  if (!COLOR) scene.add(new THREE.Mesh(new THREE.SphereGeometry(1.004, 192, 96), new THREE.MeshBasicMaterial({ color: 0xaaaaaa, side: THREE.BackSide })));

  const borders = new THREE.Group(), inland = new THREE.Group();
  scene.add(borders); borders.add(inland);
  const drawn = []; let drawT = null; const DRAW_MS = 1800; // the outlines are drawn in, line after line
  getJSON('./data/borders.json').then((rings) => {
    const { coast: c0, inland: i0 } = splitBorders(rings), up = (l) => l.flatMap(([a, b, c, d]) => [...latLonToXYZ(b, a, 1.0008), ...latLonToXYZ(d, c, 1.0008)]);
    const coast = up(c0);
    for (const [pts, color, group] of [[up(i0), 0x555555, inland], [coast, COLOR ? 0x555555 : 0xaaaaaa, COLOR ? borders : scene]]) {
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      group.add(new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color }))); drawn.push(bg);
    }
  });

  // the 1980s display: EGA framebuffer + palette + CRT tube
  const crt = createCRT(renderer, COLOR ? { palette: MAP_PALETTE } : {});
  let framed = false;
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    crt.resize(w, h, scale * (window.devicePixelRatio || 1));
    camera.aspect = w / h;
    if (!framed) { framed = true; if (w < h) camera.position.multiplyScalar(h / w * 0.95); } // tall screens: stand back until the whole Earth fits
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  whenScaled(resize);

  // picking: a click (not a drag) on the Earth reports lat/lon
  const pickHandlers = [];
  const ray = new THREE.Raycaster();
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (ev) => {
    if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 4) return;
    const e = ev;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObject(earth)[0];
    if (hit) {
      const lat = 90 - (1 - hit.uv.y) * 180, lon = hit.uv.x * 360 - 180;
      pickHandlers.forEach((f) => f({ lat, lon, uv: hit.uv, clientX: e.clientX, clientY: e.clientY }));
    }
  });

  const frameHandlers = [], lastCam = new THREE.Vector3();
  (function loop(now) {
    requestAnimationFrame(loop); // first, so one bad frame can never stop the globe
    for (const f of frameHandlers) {
      try { f(now); } catch (err) { console.error(err); }
    }
    controls.update();
    const close = camera.position.length() < DETAIL; uniforms.near.value = close ? 1 : 0; inland.visible = COLOR || close;
    if (aurora && !document.body.classList.contains('reduce-motion')) aurora.time.value = now / 1000;
    if (drawT !== null && drawn.length) { drawT ||= now; const u = (now - drawT) / DRAW_MS; for (const g of drawn) g.setDrawRange(0, u >= 1 ? Infinity : 2 * Math.floor((u * g.attributes.position.count) / 2)); if (u >= 1) drawT = null; }
    crt.set({ moving: lastCam.distanceToSquared(camera.position) > 1e-8 }); lastCam.copy(camera.position);
    crt.render(scene, camera);
  })(performance.now());

  return {
    scene, camera, controls, renderer,
    setTime(ms) {
      const sub = subsolarPoint(ms);
      uniforms.sunDir.value.set(...latLonToXYZ(sub.lat, sub.lon)).normalize();
      uniforms.utcMin.value = (ms - timeBaseMs) / 60000;
      return sub;
    },
    setLayer(name, on) {
      if (name === 'borders') { borders.visible = on; return; }
      const key = { lights: 'showLights', band: 'showBand', window: 'showWindow', heat: 'showHeat', rain: 'showRain' }[name];
      uniforms[key].value = on ? 1 : 0;
    },
    setRain(L) { rainTex.image.data.set(L.map((v) => v * 40)); rainTex.needsUpdate = true; },
    realAurora() { if (aurora) aurora.mesh.visible = false; }, // the painted one makes way for NOAA's
    drawIn() { if (!document.body.classList.contains('reduce-motion')) drawT = 0; },
    heatUpdated() { heatTex.needsUpdate = true; },
    setGlow(on) { crt.set({ glow: on ? 0.3 : 0 }); },
    crt,
    onPick(f) { pickHandlers.push(f); },
    onFrame(f) { frameHandlers.push(f); },
    flyTo(lat, lon, dist = 3.2) { camera.position.set(...latLonToXYZ(lat, lon, dist)); },
  };
}
