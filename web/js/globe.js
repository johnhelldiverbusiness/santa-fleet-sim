// The 3D globe: day/night Earth, city lights, local-midnight band along real zone borders, open-window shading,
// homes heat map, country borders. Stage 3+ add aircraft to `globe.scene`.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCRT, pointerToScene } from './crt.js';
import { latLonToXYZ } from './geo.js';
import { subsolarPoint } from './sun.js';
import { hhmmToMin } from './timewindow.js';

const vert = /* glsl */ `
varying vec2 vUv;
varying vec3 vPos;
void main() {
  vUv = uv;
  vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D dayMap, nightMap, heatMap, tzMap;
uniform vec3 sunDir;
uniform float utcMin, twilight, bandHalf, winStart, winEnd, lightsGain, heatOpacity;
uniform float showLights, showBand, showWindow, showHeat;
uniform vec2 texel;
varying vec2 vUv;
varying vec3 vPos;

// 1980s map: flat colours only (the CRT pass snaps them to the EGA palette and dithers the in-betweens).
// The photo textures are read as data only: a land/sea mask and where the city lights are.
vec3 lin(vec3 c) { return c; } // colours are raw sRGB (crt.js turns colour management off)
void main() {
  vec3 n = normalize(vPos);
  float s = dot(n, sunDir);
  float day = step(-twilight * 0.5, s);              // a hard terminator, as a period map would draw it
  vec3 tex = texture2D(dayMap, vUv).rgb;
  float land = step(0.0, (tex.r + tex.g) * 0.5 - tex.b * 0.85 + 0.015);
  float ice = step(0.62, min(tex.r, min(tex.g, tex.b)));
  vec3 seaDay = lin(vec3(0.0, 0.0, 0.667)), landDay = lin(vec3(0.0, 0.667, 0.0)), iceC = lin(vec3(0.667));
  vec3 seaNight = vec3(0.0), landNight = lin(vec3(0.0, 0.333, 0.0));
  vec3 col = mix(mix(seaNight, seaDay * 0.55, day), mix(landNight, landDay, day), land);
  col = mix(col, iceC * mix(0.35, 1.0, day), ice * land);
  float lights = step(0.32, dot(texture2D(nightMap, vUv).rgb, vec3(0.33))) * (1.0 - day) * showLights;
  col = mix(col, lin(vec3(1.0, 1.0, 0.333)), lights);

  float off = texture2D(tzMap, vec2(vUv.x, 1.0 - vUv.y)).r;
  float lm = mod(utcMin + off, 1440.0);
  float inWin = winStart > winEnd ? float(lm >= winStart || lm < winEnd) : float(lm >= winStart && lm < winEnd);
  col = mix(col, lin(vec3(0.0, 0.667, 0.667)), inWin * showWindow * 0.45);

  float d = min(lm, 1440.0 - lm);
  float band = step(d, bandHalf);
  float edge = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 dir = k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    vec2 uv2 = vec2(vUv.x, 1.0 - vUv.y) + dir * texel * 1.5;
    float o2 = texture2D(tzMap, vec2(fract(uv2.x), clamp(uv2.y, 0.0, 1.0))).r;
    float lm2 = mod(utcMin + o2, 1440.0);
    edge = max(edge, band - step(min(lm2, 1440.0 - lm2), bandHalf));
  }
  col = mix(col, lin(vec3(0.667, 0.333, 0.0)), band * 0.5 * showBand);   // brown fill, dithered
  col = mix(col, lin(vec3(1.0, 1.0, 0.333)), edge * showBand);           // yellow outline on the zone borders

  vec4 h = texture2D(heatMap, vUv);
  col = mix(col, h.rgb, h.a * heatOpacity * showHeat);
  gl_FragColor = vec4(col, 1.0);
}`;

const atmoFrag = /* glsl */ `
varying vec3 vN;
varying vec3 vView;
void main() {
  float f = pow(1.0 - abs(dot(normalize(vN), normalize(vView))), 3.0);
  gl_FragColor = vec4(0.35, 0.6, 1.0, 1.0) * f * 0.9;
}`;
const atmoVert = /* glsl */ `
varying vec3 vN;
varying vec3 vView;
void main() {
  vN = normalMatrix * normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

export function createGlobe({ canvas, sc, tzGrid, heatCanvas, timeBaseMs }) {
  const g = sc.globe;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 200);
  camera.position.set(...latLonToXYZ(25, 10, 4.2));
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 1.15;
  controls.maxDistance = 9;
  controls.rotateSpeed = 0.45;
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
  heatTex.magFilter = THREE.NearestFilter;

  const dw = sc.delivery_window;
  const uniforms = {
    dayMap: { value: tex('./textures/earth-blue-marble.jpg') },
    nightMap: { value: tex('./textures/earth-night.jpg') },
    heatMap: { value: heatTex },
    tzMap: { value: tzTex },
    sunDir: { value: new THREE.Vector3(1, 0, 0) },
    utcMin: { value: 0 },
    twilight: { value: Math.sin((g.twilight_deg.value * Math.PI) / 180) },
    bandHalf: { value: g.midnight_band_half_width_min.value },
    winStart: { value: hhmmToMin(dw.local_start.value) },
    winEnd: { value: hhmmToMin(dw.local_end.value) },
    lightsGain: { value: g.city_lights_gain.value },
    heatOpacity: { value: g.heat_opacity.value },
    texel: { value: new THREE.Vector2(1 / n_cols, 1 / n_rows) },
    showLights: { value: 1 }, showBand: { value: 1 }, showWindow: { value: 1 }, showHeat: { value: 0 },
  };
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128),
    new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag }));
  scene.add(earth);

  const atmo = new THREE.Mesh(new THREE.SphereGeometry(1.025, 96, 48), new THREE.ShaderMaterial({
    vertexShader: atmoVert, fragmentShader: atmoFrag, side: THREE.BackSide,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  scene.add(atmo);

  // stars
  {
    const pts = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2500; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = 60;
      const s = Math.sqrt(1 - u * u);
      pts.push(r * s * Math.cos(th), r * u, r * s * Math.sin(th));
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x9aa7bd, size: 0.12, sizeAttenuation: true })));
  }

  // aurora: a ring of green curtains around the north pole (about 67° N), drifting slowly
  const aurora = { time: { value: 0 } };
  {
    const lat = 67 * Math.PI / 180, r0 = Math.cos(lat) * 1.004, y0 = Math.sin(lat) * 1.004;
    const g = new THREE.CylinderGeometry(r0 * 0.93, r0, 0.07, 192, 1, true);
    g.translate(0, y0 + 0.035, 0);
    const m = new THREE.ShaderMaterial({
      uniforms: aurora, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float time; varying vec2 vUv;
        float h(float x) { return fract(sin(x * 127.1) * 43758.5453); }
        float n(float x) { float i = floor(x), f = fract(x); return mix(h(i), h(i + 1.0), smoothstep(0.0, 1.0, f)); }
        void main() {
          float a = vUv.x * 60.0;
          float c = n(a + time * 0.35) * 0.6 + n(a * 2.3 - time * 0.5) * 0.4;
          float curtain = smoothstep(0.35, 0.9, c);
          float v = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
          vec3 col = mix(vec3(0.1, 0.95, 0.45), vec3(0.35, 0.55, 1.0), vUv.y);
          gl_FragColor = vec4(col * curtain * v * 0.55, 1.0);
        }`,
    });
    scene.add(new THREE.Mesh(g, m));
  }

  const borders = new THREE.Group();
  scene.add(borders);
  fetch('./data/borders.json').then((r) => r.json()).then((rings) => {
    const pts = [];
    for (const ring of rings) {
      for (let i = 0; i + 3 < ring.length; i += 2) {
        pts.push(...latLonToXYZ(ring[i + 1], ring[i], 1.0008), ...latLonToXYZ(ring[i + 3], ring[i + 2], 1.0008));
      }
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    borders.add(new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: 0x555555 }))); // EGA dark grey
  });

  // the 1980s display: EGA framebuffer + palette + CRT tube
  const crt = createCRT(renderer);
  let auroraAnim = true;
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  // picking: a click (not a drag) on the Earth reports lat/lon
  const pickHandlers = [];
  const ray = new THREE.Raycaster();
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (ev) => {
    if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 4) return;
    const [cx, cy] = pointerToScene(crt, canvas, ev.clientX, ev.clientY); // what the tube shows under the pointer
    const e = { clientX: cx, clientY: cy };
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObject(earth)[0];
    if (hit) {
      const lat = 90 - (1 - hit.uv.y) * 180, lon = hit.uv.x * 360 - 180;
      pickHandlers.forEach((f) => f({ lat, lon, uv: hit.uv, clientX: e.clientX, clientY: e.clientY }));
    }
  });

  const frameHandlers = [];
  (function loop(now) {
    requestAnimationFrame(loop); // first, so one bad frame can never stop the globe
    for (const f of frameHandlers) {
      try { f(now); } catch (err) { console.error(err); }
    }
    controls.update();
    if (auroraAnim) aurora.time.value = now / 1000;
    crt.render(scene, camera, now);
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
      const key = { lights: 'showLights', band: 'showBand', window: 'showWindow', heat: 'showHeat' }[name];
      uniforms[key].value = on ? 1 : 0;
    },
    heatUpdated() { heatTex.needsUpdate = true; },
    setGlow(on) { crt.set({ glow: on ? 0.35 : 0 }); },
    setCRT(on) { crt.set({ crt: on ? 1 : 0 }); },
    setFlicker(on) { crt.set({ flicker: on ? 1 : 0 }); },
    crt,
    setAuroraMotion(on) { auroraAnim = on; },
    onPick(f) { pickHandlers.push(f); },
    onFrame(f) { frameHandlers.push(f); },
    flyTo(lat, lon, dist = 3.2) { camera.position.set(...latLonToXYZ(lat, lon, dist)); },
  };
}
