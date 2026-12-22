// The color look of the globe: painted land and sea, city lights, stars, atmosphere and aurora. Used only when COLOR is on.
import * as THREE from 'three';
import { EGA } from './crt.js';

// An EGA card shows any 16 of 64 colours in its 350-line mode. The map swaps magenta for dark green, for land at night.
export const MAP_PALETTE = Object.values({ ...EGA, magenta: '#005500' });

export const frag = /* glsl */ `
uniform sampler2D dayMap, nightMap, heatMap, tzMap, rainMap;
uniform vec3 sunDir;
uniform float utcMin, twilight, bandHalf, winStart, winEnd;
uniform float showLights, showBand, showWindow, showHeat, showRain, near;
uniform vec2 texel;
varying vec2 vUv;
varying vec3 vPos;

// 1980s map: flat palette colours and fill patterns on the pixel grid, as a paint program of the time would fill them.
// The photo textures are read as data only: a land/sea mask and where the city lights are.
void main() {
  vec3 n = normalize(vPos);
  float day = step(-twilight * 0.5, dot(n, sunDir));  // a hard terminator
  vec3 tex = texture2D(dayMap, vUv).rgb;
  float land = step(0.0, (tex.r + tex.g) * 0.5 - tex.b * 0.85 + 0.015);
  float ice = step(0.62, min(tex.r, min(tex.g, tex.b))) * land;
  vec2 p = floor(gl_FragCoord.xy);
  vec3 col = mix(mix(vec3(0.0), vec3(0.0, 0.0, 0.6667), day), mix(vec3(0.0, 0.3333, 0.0), vec3(0.0, 0.6667, 0.0), day), land);
  col = mix(col, vec3(mix(0.3333, 0.6667, day)), ice);

  vec4 h = texture2D(heatMap, vUv);
  if (showHeat > 0.5) col = h.a > 0.5 ? h.rgb : mix(vec3(0.0), vec3(0.3333), land * step(mod(p.x + p.y, 2.0), 0.5)); // levels on a grey map

  float off = texture2D(tzMap, vec2(vUv.x, 1.0 - vUv.y)).r;
  float lm = mod(utcMin + off, 1440.0);
  float inWin = winStart > winEnd ? float(lm >= winStart || lm < winEnd) : float(lm >= winStart && lm < winEnd);
  float gap = near > 0.5 ? 3.0 : 6.0, dots = step(mod(p.y, gap), 0.5) * step(mod(p.x + 3.0 * mod(floor(p.y / gap), 2.0), gap > 4.0 ? 6.0 : 4.0), 0.5);
  col = mix(col, vec3(0.0, 0.6667, 0.6667), inWin * showWindow * dots);

  // a light is a spot brighter than its surroundings (a blurred copy); bright desert and ice are not
  // and warm: snow is bluish in the photo
  vec3 nt = texture2D(nightMap, vUv).rgb;
  float lights = step(0.07, dot(nt - texture2D(nightMap, vUv, 5.0).rgb, vec3(0.33))) * step(0.03, nt.r - nt.b) * step(abs(n.y), 0.96) * (1.0 - day) * showLights * (1.0 - showHeat);
  col = mix(col, vec3(1.0, 1.0, 0.3333), lights);

  float band = step(min(lm, 1440.0 - lm), bandHalf);
  float edge = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 dir = k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    vec2 uv2 = vec2(vUv.x, 1.0 - vUv.y) + dir * texel * 1.5;
    float lm2 = mod(utcMin + texture2D(tzMap, vec2(fract(uv2.x), clamp(uv2.y, 0.0, 1.0))).r, 1440.0);
    edge = max(edge, band - step(min(lm2, 1440.0 - lm2), bandHalf));
  }
  col = mix(col, vec3(0.6667, 0.3333, 0.0), band * showBand * step(mod(p.x + p.y, 4.0), 0.5)); // brown hatching
  col = mix(col, vec3(1.0, 1.0, 0.3333), edge * showBand);                                   // yellow outline on the zone borders
  float rv = floor(texture2D(rainMap, vec2(vUv.x, 1.0 - vUv.y)).r * 255.0 / 40.0 + 0.5) * showRain;
  if (near < 0.5 && rv != 3.0 && rv < 5.5) rv = 0.0; // from far away only what is heavy
  // satellite rain in the colours of an early weather radar: cyan, yellow, red; snow white
  if (rv > 3.5) col = mix(col, vec3(1.0), step(mod(p.x + p.y, rv > 4.5 ? 2.0 : 3.0), 0.5));
  else if (rv > 0.5) col = mix(col, rv > 2.5 ? vec3(1.0, 0.3333, 0.3333) : rv > 1.5 ? vec3(1.0, 1.0, 0.3333) : vec3(0.3333, 1.0, 1.0), step(mod(p.x + p.y, rv > 1.5 ? 2.0 : 3.0), 0.5));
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

// returns the aurora's clock
export function addSky(scene) {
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
    scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xaaaaaa, size: 0.12, sizeAttenuation: true })));
  }

  // aurora: a ring of green curtains around the north pole (about 67° N), drifting slowly
  const time = { value: 0 }, aurora = { time, mesh: null };
  {
    const lat = 67 * Math.PI / 180, r0 = Math.cos(lat) * 1.004, y0 = Math.sin(lat) * 1.004;
    const g = new THREE.CylinderGeometry(r0 * 0.93, r0, 0.07, 192, 1, true);
    g.translate(0, y0 + 0.035, 0);
    const m = new THREE.ShaderMaterial({
      uniforms: { time }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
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
    aurora.mesh = new THREE.Mesh(g, m); scene.add(aurora.mesh);
  }
  return aurora;
}
