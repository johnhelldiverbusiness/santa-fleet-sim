// Real-world data through serve.py (/live/...): air traffic, weather at the bases, aviation hazards, space weather.
// Everything here is measured or forecast by someone else; the page only shows it, except on Christmas, when real
// weather decides which bases close. Without serve.py or a connection the page works as before and says so.
import { latLonToXYZ } from './geo.js';
import { direct } from './direct.js';

let server = null; // is there a serve.py? The first answer tells
async function load(name, query, ms) {
  if (server === false) return direct(name, query);
  const r = await fetch(`../live/${name}${query}`, { signal: AbortSignal.timeout(ms) });
  if (r.status === 404 || r.status === 405) { server = false; return direct(name, query); }
  server = true; if (!r.ok) throw new Error('NO ANSWER'); return r.json();
}

const WMO = [[0, 'CLEAR'], [1, 'FAIR'], [2, 'PARTLY CLOUDY'], [3, 'OVERCAST'], [45, 'FOG'], [51, 'DRIZZLE'], [56, 'FREEZING DRIZZLE'], [61, 'RAIN'], [66, 'FREEZING RAIN'], [71, 'SNOW'], [80, 'SHOWERS'], [85, 'SNOW SHOWERS'], [95, 'THUNDERSTORM']];
export const wmo = (c) => WMO.filter(([k]) => k <= c).at(-1)?.[1] || '-';
const HAZ = { TS: 'THUNDERSTORMS', TURB: 'TURBULENCE', ICE: 'ICING', VA: 'VOLCANIC ASH', TC: 'TROPICAL CYCLONE', MTW: 'MOUNTAIN WAVE', DS: 'DUST STORM', SS: 'SANDSTORM' };
export const hazardName = (h) => HAZ[h] || h || 'HAZARD';
export const wxLine = (n) => `${Math.round(n.temperature_2m)}C, ${Math.round(n.wind_speed_10m)} KT, ${wmo(n.weather_code)}`;

// the limits that close a base (A51): gusts in knots, visibility in metres, snow in cm an hour, thunderstorm codes
export const LIMITS = { gust_kt: 50, vis_m: 400, snow_cm_h: 2.5, thunder: 95 };
export const cause = (h, i) => (h.weather_code[i] >= LIMITS.thunder ? 'THUNDERSTORM' : h.wind_gusts_10m[i] >= LIMITS.gust_kt ? 'HIGH WIND' : h.snowfall[i] >= LIMITS.snow_cm_h ? 'HEAVY SNOW' : h.visibility[i] != null && h.visibility[i] < LIMITS.vis_m ? 'LOW VISIBILITY' : null);
// hourly weather -> closures: [{ base: code, t0, t1 (minutes of the night), why }]. Bad hours up to an hour apart are one closure.
export function closuresFrom(places, bases, year) {
  const out = [], day0 = Date.UTC(year, 11, 24);
  places.forEach((p, k) => {
    const h = p.hourly; if (!h) return;
    let c = null;
    h.time.forEach((s, i) => {
      const why = cause(h, i), t = (Date.parse(`${s}Z`) - day0) / 60000; if (!why) return;
      if (c && t - c.t1 <= 60) c.t1 = t + 60; else { c = { base: bases[k].code, t0: t, t1: t + 60, why }; out.push(c); }
    });
  });
  return out;
}
// ---- the satellite rain picture: its colours back to amounts. 0 dry; rain 1 light, 2 moderate (1 mm/h), 3 heavy (4 mm/h); snow the same + 3
export function rainLevel(r, g, b, a) {
  if (a < 128) return 0;
  if (b > 60 && b >= g * 0.95) return g >= 120 ? 4 : g >= 55 ? 5 : 6;
  return g >= r ? 1 : g >= 100 ? 2 : 3;
}
// neighbouring wet squares of 2.5 degrees make one storm system: [{ lat, lon, km2, heavy (km2), snow }], the worst first
export function stormSystems(L, w = 720, h = 360) {
  const k = 5, W = w / k, H = h / k, cells = new Array(W * H), px = (180 / h) * 111.2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const la = 90 - ((y + 0.5) * 180) / H, lo = -180 + ((x + 0.5) * 360) / W, a = px * px * Math.cos((la * Math.PI) / 180); let wet = 0, heavy = 0, snow = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const v = L[(y * k + j) * w + x * k + i], m = v > 3 ? v - 3 : v; if (m >= 2) { wet++; if (v > 3) snow++; } if (m === 3) heavy++; }
    cells[y * W + x] = wet >= 6 ? { la, lo, km2: wet * a, heavy: heavy * a, snow: snow * a } : null;
  }
  const out = [];
  for (let s = 0; s < cells.length; s++) {
    if (!cells[s]) continue;
    const q = [s], v = [0, 0, 0], sum = { km2: 0, heavy: 0, snow: 0 }; let c = cells[s]; cells[s] = null; const got = [[s, c]];
    while (q.length) { const i = q.pop(), y = Math.floor(i / W), x = i % W; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, j = yy * W + ((x + dx + W) % W); if (yy < 0 || yy >= H || !cells[j]) continue; got.push([j, cells[j]]); cells[j] = null; q.push(j); } }
    for ([, c] of got) { const p = latLonToXYZ(c.la, c.lo, c.km2); p.forEach((u, i) => { v[i] += u; }); for (const n in sum) sum[n] += c[n]; }
    const n = Math.hypot(...v), [lat, lon] = toLatLon(v.map((u) => u / n));
    out.push({ lat, lon, km2: sum.km2, heavy: sum.heavy, snow: sum.snow > sum.km2 / 2 });
  }
  return out.filter((x) => x.heavy > 5000 || x.km2 > 60000).sort((a, b) => b.heavy - a.heavy || b.km2 - a.km2);
}
const AX = [latLonToXYZ(0, 0, 1), latLonToXYZ(0, 90, 1)];
const toLatLon = (p) => [(Math.asin(p[1]) * 180) / Math.PI, (Math.atan2(p[0] * AX[1][0] + p[2] * AX[1][2], p[0] * AX[0][0] + p[2] * AX[0][2]) * 180) / Math.PI];
export const inRing = (ring, lon, lat) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = ring[i], [d, e] = ring[j]; if (b > lat !== e > lat && lon < ((d - a) * (lat - b)) / (e - b) + a) c = !c; } return c; };
export const kmBetween = (a, b) => { const p = latLonToXYZ(a.lat, a.lon, 1), q = latLonToXYZ(b.lat, b.lon, 1); return Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))) * 6371; };
async function decodeRain(b64) {
  const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob()), c = new OffscreenCanvas(720, 360), x = c.getContext('2d');
  x.drawImage(bmp, 0, 0); const d = x.getImageData(0, 0, 720, 360).data, L = new Uint8Array(720 * 360);
  for (let i = 0; i < L.length; i++) L[i] = rainLevel(d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]);
  return L;
}

// where an aircraft is some seconds after its report, if it holds its course and speed
export function advance([, lat, lon, , speed, track], sec) {
  const d = (speed * sec) / 6371008.8, a = (lat * Math.PI) / 180, b = (track * Math.PI) / 180;
  const la = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(b));
  const lo = (lon * Math.PI) / 180 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(la));
  return [(la * 180) / Math.PI, ((((lo * 180) / Math.PI + 540) % 360) - 180)];
}

// what tankers keep away from: heavy rain systems, and thunderstorm or cyclone areas that reach the refueling level
export function stormCells(st, nowMs = Date.now()) {
  const s = nowMs / 1000, out = (st.rain?.storms || []).filter((x) => x.heavy > 15000).map((x) => ({ lat: x.lat, lon: x.lon, km: Math.min(500, Math.sqrt(x.km2 / Math.PI)) }));
  for (const h of st.hazards?.hazards || []) {
    if (!/^(TS|TC)$/.test(h.hazard) || h.from > s || h.to <= s || (h.top_ft && h.top_ft < 25000) || h.ring.length < 3) continue;
    const v = [0, 0, 0]; h.ring.slice(0, -1).forEach(([lon, lat]) => latLonToXYZ(lat, lon, 1).forEach((u, i) => { v[i] += u; })); const n = Math.hypot(...v), [lat, lon] = toLatLon(v.map((u) => u / n));
    const d = h.ring.map(([o, a]) => kmBetween({ lat, lon }, { lat: a, lon: o })); out.push({ lat, lon, km: Math.min(500, d.reduce((a, b) => a + b, 0) / d.length) });
  }
  return out;
}

export function createLive({ onChange }) {
  let bases = [], started = false;
  const st = { traffic: null, hazards: null, space: null, weather: null, rain: null, alerts: null, spot: null, error: {} };
  let codes = [];
  const ask = async (name, query = '', ms = 25000) => {
    const asked = bases.map((b) => b.code);
    try {
      const d = await load(name, query, ms); if (name === 'rain') { d.levels = await decodeRain(d.png); delete d.png; d.storms = stormSystems(d.levels); } st[name] = d; if (name === 'weather') codes = asked; delete st.error[name];
    } catch (e) { st.error[name] = /ONLINE|ANSWER/.test(e.message) ? e.message : 'NO CONNECTION'; }
    onChange(name); return st[name];
  };
  const place = () => `?lat=${bases.map((b) => b.lat.toFixed(2)).join()}&lon=${bases.map((b) => b.lon.toFixed(2)).join()}`, day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), next = () => {
    const a = day(0), y = a.slice(0, 4), eve = a >= `${y}-12-20` && a <= `${y}-12-26`; // the same days serve.py asks for ahead of time (span)
    return eve ? `&start=${a < `${y}-12-23` ? a : `${y}-12-23`}&end=${y}-12-26` : `&start=${a}&end=${day(1)}`;
  };
  return {
    st, get started() { return started; },
    at: (code) => st.weather?.places[codes.indexOf(code)] || null, // weather at a base
    // hourly: { year } also asks for the hours of 23-26 December
    async weather(list, hourly = null) { bases = list; return ask('weather', `${place()}${hourly ? `&start=${hourly.year}-12-23&end=${hourly.year}-12-26` : next()}`, 25000); },
    // the forecast at one place, to a tenth of a degree (about 10 km)
    spot: (p) => ask('spot', `?lat=${p.lat.toFixed(1)}&lon=${p.lon.toFixed(1)}${next()}`),
    prime: () => Promise.race([Promise.all([ask('rain', '', 6000), ask('hazards', '', 6000)]), new Promise((r) => setTimeout(r, 6500))]), // before the first plan
    start() {
      if (started) return; started = true;
      const every = (min, f) => { f(); setInterval(() => { if (!document.hidden) f(); }, min * 60000); };
      every(15, () => ask('traffic')); every(10, () => ask('hazards')); every(30, () => ask('space')); every(20, () => ask('rain')); every(15, () => ask('alerts')); setInterval(() => { if (!document.hidden && bases.length) ask('weather', place() + next()); }, 15 * 60000);
    },
    hazards(nowMs = Date.now()) { const s = nowMs / 1000; return (st.hazards?.hazards || []).filter((h) => h.from <= s && h.to > s); }, // in force now
    rainAt(lat, lon) { const L = st.rain?.levels; return L ? L[Math.min(359, Math.floor((90 - lat) * 2)) * 720 + (Math.floor((lon + 180) * 2) % 720)] : null; },
    // real aircraft now: [{ a: report, lat, lon }]; reports older than half an hour are left out
    aircraft(nowMs = Date.now()) {
      return (st.traffic?.aircraft || []).map((a) => { const s = nowMs / 1000 - a[7]; if (s > 1800) return null; const [lat, lon] = advance(a, Math.max(0, s)); return { a, lat, lon }; }).filter(Boolean);
    },
  };
}

// real aircraft on the globe: a dot each, from close by a small cross; moved along their course every few seconds
export function createTrafficLayer(THREE, globe, inFront, color) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 5; const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(2, 0, 1, 5); x.fillRect(0, 2, 5, 1);
  const cross = new THREE.CanvasTexture(cv); cross.magFilter = cross.minFilter = THREE.NearestFilter; cross.generateMipmaps = false;
  const mats = [{ size: 1 }, { size: 5, map: cross, transparent: true, alphaTest: 0.5 }].map((o) => inFront(new THREE.PointsMaterial({ ...o, sizeAttenuation: false, color })));
  const geo = new THREE.BufferGeometry(), pts = new THREE.Points(geo, mats[0]); pts.frustumCulled = false; globe.scene.add(pts);
  globe.onFrame(() => { pts.material = mats[globe.camera.position.length() < 2.2 ? 1 : 0]; });
  let list = [];
  return {
    set(l) { list = l; const p = new Float32Array(l.length * 3); l.forEach((o, i) => p.set(latLonToXYZ(o.lat, o.lon, 1.003), i * 3)); geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); },
    show(on) { pts.visible = on; },
    pick(cx, cy) {
      if (!pts.visible) return null;
      const r = globe.renderer.domElement.getBoundingClientRect(), cam = globe.camera, d = cam.position.clone().normalize(), v = new THREE.Vector3(), min = 1 / cam.position.length();
      let best = null, bd = 9;
      for (const o of list) { v.set(...latLonToXYZ(o.lat, o.lon, 1)); if (v.dot(d) < min) continue; v.project(cam); const q = Math.hypot(r.left + ((v.x + 1) / 2) * r.width - cx, r.top + ((1 - v.y) / 2) * r.height - cy); if (q < bd) { bd = q; best = o; } }
      return best && { kind: 'traffic', obj: best };
    },
  };
}
// outlines of the hazard areas in force, and a ring round each tropical cyclone
export function createHazardLayer(THREE, globe, colorOf) {
  const g = new THREE.Group(); globe.scene.add(g);
  globe.onFrame(() => { const near = globe.camera.position.length() < 2.7; for (const o of g.children) o.material.color.setHex(near ? o.userData.color : 0x555555); }); // quiet from far away
  return {
    show(on) { g.visible = on; },
    set(hazards, cyclones) {
      for (const o of [...g.children]) { o.geometry.dispose(); o.material.dispose(); g.remove(o); }
      const by = new Map(), add = (c, ring) => { if (!by.has(c)) by.set(c, []); const a = by.get(c);
        for (let i = 0; i + 1 < ring.length; i++) { const [x0, y0] = ring[i], [x1, y1] = ring[i + 1], dx = ((x1 - x0 + 540) % 360) - 180, n = Math.max(1, Math.ceil(Math.hypot(dx, y1 - y0) / 2)); for (let k = 0; k < n; k++) a.push(...latLonToXYZ(y0 + ((y1 - y0) * k) / n, x0 + (dx * k) / n, 1.002), ...latLonToXYZ(y0 + ((y1 - y0) * (k + 1)) / n, x0 + (dx * (k + 1)) / n, 1.002)); } };
      for (const h of hazards) if (h.ring.length > 2) add(colorOf(h.hazard), h.ring);
      for (const c of cyclones) add(colorOf('TC'), Array.from({ length: 25 }, (_, k) => { const t = (k * Math.PI) / 12; return [c.lon + (3 * Math.cos(t)) / Math.max(0.2, Math.cos((c.lat * Math.PI) / 180)), c.lat + 3 * Math.sin(t)]; }));
      for (const [c, a] of by) { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); const o = new THREE.LineSegments(q, new THREE.LineBasicMaterial({ color: c })); o.userData.color = c; g.add(o); }
    },
  };
}
