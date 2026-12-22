// The night on the globe, drawn from an engine result (web/js/sim/engine.js): SR-72S jets flying their timelines,
// spares, KC-25 tankers on racetracks, bases, and the ceremonial sleigh.
import * as THREE from 'three';
import { latLonToXYZ, inFront } from './geo.js';
import { COLOR } from './theme.js';
import { slerpXYZ, pathPoint } from './routes.js';

const R_JET = 1.004, R_TANKER = 1.0018, R_BASE = 1.0012;
const TRAIL_N = 10, NEAR = 2.2;

function sprite(shape) {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.beginPath();
  if (shape === 'square') x.rect(6, 6, 20, 20);
  else if (shape === 'box') { x.rect(2, 2, 28, 28); x.rect(7, 7, 18, 18); x.fill('evenodd'); const b = new THREE.CanvasTexture(c); b.magFilter = b.minFilter = THREE.NearestFilter; b.generateMipmaps = false; return b; }
  else if (shape === 'hex' || shape === 'hexring') {
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; x[k ? 'lineTo' : 'moveTo'](16 + 13 * Math.cos(a), 16 + 13 * Math.sin(a)); }
    x.closePath();
    if (shape === 'hexring') { x.strokeStyle = '#fff'; x.lineWidth = 3; x.stroke(); return new THREE.CanvasTexture(c); }
  }
  else if (shape === 'diamond') { x.moveTo(16, 3); x.lineTo(29, 16); x.lineTo(16, 29); x.lineTo(3, 16); x.closePath(); }
  else if (shape === 'star') {
    for (let k = 0; k < 10; k++) {
      const r = k % 2 ? 6 : 14, a = (k * Math.PI) / 5 - Math.PI / 2;
      x[k ? 'lineTo' : 'moveTo'](16 + r * Math.cos(a), 16 + r * Math.sin(a));
    }
    x.closePath();
  } else x.arc(16, 16, 13, 0, Math.PI * 2);
  x.fill();
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  return t;
}

function pointsLayer(n, shape, size) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(Math.max(1, n) * 3), col = new Float32Array(Math.max(1, n) * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(geo, inFront(new THREE.PointsMaterial({
    size, sizeAttenuation: false, map: sprite(shape), transparent: true, alphaTest: 0.3, vertexColors: true,
  })));
  return { geo, pos, col, pts };
}

// outlines seen from above, nose to the right, drawn in whole pixels at 16 headings side by side
const SHAPES = { jet: [[1, 0], [-0.9, 0.75], [-0.45, 0], [-0.9, -0.75]], tanker: [[0.7, 0], [-0.55, 1], [-0.95, 1], [-0.25, 0], [-0.95, -1], [-0.55, -1]] };
function headings(shape, size) {
  const c = document.createElement('canvas'); c.width = size * 16; c.height = size; const x = c.getContext('2d'); x.fillStyle = '#fff';
  const P = SHAPES[shape], inside = (u, w) => { let q = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > w) !== (P[j][1] > w) && u < ((P[j][0] - P[i][0]) * (w - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) q = !q; return q; };
  for (let k = 0; k < 16; k++) for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const a = (k * Math.PI) / 8; let n = 0;
    for (let v = 0; v < 4; v++) for (let h = 0; h < 4; h++) { const px = ((i + (h + 0.5) / 4) / size) * 2 - 1, py = 1 - ((j + (v + 0.5) / 4) / size) * 2; if (inside(px * Math.cos(a) + py * Math.sin(a), -px * Math.sin(a) + py * Math.cos(a))) n++; }
    if (n >= 7) x.fillRect(k * size + i, j, 1, 1);
  }
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; return t;
}
// like pointsLayer, turned to the heading on the screen: far away 5 pixels, close up 9
function craftLayer(n, shape, globe) {
  const L = pointsLayer(n, 'dot', 5), ahead = new Float32Array(Math.max(1, n) * 3), maps = [headings(shape, 5), headings(shape, 9)], m = L.pts.material, res = { value: new THREE.Vector2(1, 1) };
  L.geo.setAttribute('ahead', new THREE.BufferAttribute(ahead, 3)); m.map.dispose(); m.map = maps[0]; inFront(m); const base = m.onBeforeCompile;
  m.onBeforeCompile = (s) => {
    base(s); s.uniforms.res = res;
    s.vertexShader = `attribute vec3 ahead;\nuniform vec2 res;\nvarying float turn;\n${s.vertexShader}`.replace('#include <fog_vertex>', `#include <fog_vertex>
  vec4 fore = projectionMatrix * modelViewMatrix * vec4(ahead, 1.0); vec2 at = gl_Position.xy / gl_Position.w, way = (fore.xy / fore.w - at) * res;
  turn = dot(way, way) > 0.0 ? mod(floor(atan(way.y, way.x) / 6.2831853 * 16.0 + 16.5), 16.0) : 0.0;
  gl_Position.xy = ((floor((at * 0.5 + 0.5) * res) + 0.5) / res * 2.0 - 1.0) * gl_Position.w; // on a whole pixel`);
    s.fragmentShader = `varying float turn;\n${s.fragmentShader}`.replace('#include <map_particle_fragment>', 'diffuseColor *= texture2D(map, vec2((gl_PointCoord.x + floor(turn + 0.5)) / 16.0, 1.0 - gl_PointCoord.y));');
  };
  m.customProgramCacheKey = () => 'craft';
  const frame = () => { const near = globe.camera.position.length() < NEAR; m.map = maps[near ? 1 : 0]; m.size = near ? 9 : 5; res.value.set(...globe.crt.size); };
  return { ...L, ahead, frame };
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
// Grey by default. Color is a status: yellow = caution, red = out of action.
export const COLORS = COLOR ? {
  deliver: hex('#ffffff'), quiet: hex('#aaaaaa'), refuel: hex('#55ffff'), transit: hex('#5555ff'), spare: hex('#ff55ff'),
  tanker: hex('#55ff55'), base: hex('#ffffff'), hq: hex('#ffff55'), track: hex('#00aa00'), trackOn: hex('#55ff55'),
  trackBad: hex('#aa5500'), trackCare: hex('#ffff55'), reindeer: hex('#ffff55'), closed: hex('#ff5555'),
} : {
  deliver: hex('#ffffff'), quiet: hex('#ffffff'), refuel: hex('#ffffff'), transit: hex('#aaaaaa'), spare: hex('#ffffff'), tanker: hex('#aaaaaa'), base: hex('#aaaaaa'), hq: hex('#ffffff'),
  track: hex('#555555'), trackOn: hex('#aaaaaa'), trackBad: hex('#555555'), trackCare: hex('#ffff55'), reindeer: hex('#aaaaaa'), closed: hex('#ff5555'),
};

export function createFleetLayer(globe, routes, R, sc) {
  const added = [];
  const add = (o) => { globe.scene.add(o); added.push(o); return o; };
  const vJet = (R.perf.tas_ms * 60) / 1000; // km/min
  const vT = R.tanker_tas_kmh / 60;
  const bases = R.bases.map((b) => ({ ...b, kind: 'base', xyz: latLonToXYZ(b.lat, b.lon, 1) }));
  const tracks = R.tracks.map((t) => ({ ...t, xyz: latLonToXYZ(t.lat, t.lon, 1) }));
  const sectors = R.sectors;
  const reqBySector = new Map();
  R.requests.forEach((r) => { if (!reqBySector.has(r.sector)) reqBySector.set(r.sector, []); reqBySector.get(r.sector).push(r); });
  const cycOf = (m) => R.models[m].cycle;
  const nodeXYZ = (n) => latLonToXYZ(routes.cols.lat[n], routes.cols.lon[n], 1);
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const leg = (a, b) => (t, t0, t1) => slerpXYZ(a, b, clamp01((t - t0) / Math.max(1e-9, t1 - t0)));
  const excursion = (p, trk, m, contactMin) => {
    const c = cycOf(m), dj = (c.descent_s + c.join_s) / 60, cm = contactMin ?? c.contact_s / 60;
    return (t, t0, t1) => {
      const a = t0 + dj, b = a + cm;
      if (t < a) return slerpXYZ(p, trk, (t - t0) / dj);
      if (t < b) return trk;
      return slerpXYZ(trk, p, (t - b) / Math.max(1e-9, t1 - b));
    };
  };

  // ---- jets: timelines of {t0, t1, phase, label, pos(t)}
  const jets = R.jets.map((j) => ({ id: j.id, kind: 'jet', home: j.home, items: [] }));
  const byId = new Map(jets.map((j) => [j.id, j]));
  sectors.forEach((s) => {
    if (s.failed?.grounded) return; // held at a closed base; a spare flies this sector
    const jet = byId.get(s.jet), g = s.group;
    const p0 = pathPoint(routes, g, s.x_start), p1 = pathPoint(routes, g, s.x_end);
    const B0 = bases[s.base_dep].xyz, B1 = bases[s.base_arr].xyz;
    const reqs = (reqBySector.get(s.id) || []).slice().sort((a, b) => a.t - b.t);
    const cut = s.failed ? s.failed.t : Infinity;
    const push = (it) => { if (it.t0 < cut) jet.items.push({ ...it, t1: Math.min(it.t1, cut) }); };
    push({ t0: s.t_depart, t1: s.t_start, phase: 'transit', label: `take-off from ${bases[s.base_dep].code}`, pos: leg(B0, p0), s });
    for (const sg of s.segs) {
      if (sg.k === 'path') {
        const quiet = sg.m === R.quiet_mode;
        push({ t0: sg.t0, t1: sg.t1, m: sg.m, phase: quiet ? 'quiet' : 'deliver', label: quiet ? `delivering, boom-free at Mach ${R.models[sg.m].mach}` : 'delivering', s,
          pos: (t) => pathPoint(routes, g, sg.x0 + clamp01((t - sg.t0) / Math.max(1e-9, sg.t1 - sg.t0)) * (sg.x1 - sg.x0)) });
      } else if (sg.k === 'change') {
        const p = pathPoint(routes, g, sg.x);
        push({ t0: sg.t0, t1: sg.t1, phase: 'transit', label: `changing to Mach ${R.models[sg.m].mach} at ${(R.models[sg.m].alt_m / 1000).toFixed(1)} km`, s, pos: () => p });
      } else {
        const c = cycOf(sg.m), r = reqs.find((q) => q.kind === 'route' && Math.abs(q.t - (sg.t0 + (c.descent_s + c.join_s) / 60)) < 0.01);
        const tr = r ? tracks[r.track] : null;
        push({ t0: sg.t0, t1: sg.t1, phase: 'refuel', label: `refueling at track ${tr ? tr.name : '?'}`, s, req: r,
          pos: excursion(pathPoint(routes, g, sg.x), tr ? tr.xyz : pathPoint(routes, g, sg.x), sg.m, sg.ct) });
      }
    }
    if (s.failed?.ejected) return; // the jet is lost where it failed
    if (s.failed) {
      const pf = nodeXYZ(s.failed.node), Bf = bases[s.failed.abort_base].xyz;
      jet.items.push({ t0: s.failed.t, t1: s.failed.t_land, phase: 'transit', label: `out of the mission, returning to ${bases[s.failed.abort_base].code}`, pos: leg(pf, Bf), s, failed: true });
      return;
    }
    let t = s.t_end, pE = p1;
    if (s.again) { // back to the point that was held
      pE = nodeXYZ(s.again.node); push({ t0: t, t1: s.again.t, phase: 'transit', label: 'back for a held delivery', pos: leg(p1, pE), s }); t = s.again.t;
    }
    if (s.post) {
      const r = reqs.find((q) => q.kind === 'post');
      const tr = r ? tracks[r.track] : null;
      push({ t0: t, t1: s.t_back, phase: 'refuel', label: 'refueling to get home', s, req: r, pos: excursion(p1, tr ? tr.xyz : p1, 0) });
      t = s.t_back;
    }
    if (s.divert) { // the base closed: part of the way there, then on to the nearest open one
      const d = s.divert, at = latLonToXYZ(d.lat, d.lon, 1);
      if (d.t > t) push({ t0: t, t1: d.t, phase: 'transit', label: `returning to ${bases[d.from_base].code}`, pos: leg(p1, at), s });
      push({ t0: Math.max(t, d.t), t1: s.t_land, phase: 'transit', label: `diverting to ${bases[s.base_arr].code}, ${bases[d.from_base].code} is closed`, pos: leg(at, B1), s });
    } else push({ t0: t, t1: s.t_land, phase: 'transit', label: `returning to ${bases[s.base_arr].code}`, pos: leg(pE, B1), s });
  });
  for (const f of R.jet_ferries) {
    byId.get(f.ac).items.push({ t0: f.t_dep, t1: f.t_arr, phase: 'transit', label: `repositioning ${bases[f.from].code} → ${bases[f.to].code}`,
      pos: leg(bases[f.from].xyz, bases[f.to].xyz) });
  }
  // spares: out to the join point, then the nodes they took over (at their visit times), then home
  R.spare_flights.forEach((f, i) => {
    const sp = { id: `S${i + 1}`, kind: 'spare', home: f.base, items: [] };
    const nodes = [];
    if (f.reverse) { for (let n = f.from_node; n >= f.to_node; n--) if (Number.isFinite(R.visit[n])) nodes.push(n); }
    else { for (let n = f.from_node + 1; n <= f.to_node; n++) if (Number.isFinite(R.visit[n])) nodes.push(n); }
    const startXYZ = nodeXYZ(f.from_node);
    sp.items.push({ t0: f.t_launch, t1: f.t_join, phase: 'transit', label: `spare from ${bases[f.base].code} for sector ${f.sector + 1}`, pos: leg(bases[f.base].xyz, startXYZ) });
    let prevXYZ = startXYZ, prevT = f.t_join;
    for (const n of nodes) {
      const q = nodeXYZ(n), tt = R.visit[n];
      if (tt > prevT) sp.items.push({ t0: prevT, t1: tt, phase: 'spare', label: `spare covering sector ${f.sector + 1}`, pos: leg(prevXYZ, q) });
      prevXYZ = q; prevT = Math.max(prevT, tt);
    }
    sp.items.push({ t0: prevT, t1: f.t_land, phase: 'transit', label: `spare returning to ${bases[f.land_base].code}`, pos: leg(prevXYZ, bases[f.land_base].xyz) });
    jets.push(sp);
  });
  jets.forEach((j) => j.items.sort((a, b) => a.t0 - b.t0));

  // ---- tankers
  const tankers = R.tankers.map((tk) => ({ id: tk.id, kind: 'tanker', home: tk.home, items: [] }));
  const tById = new Map(tankers.map((t) => [t.id, t]));
  const rtLen = sc.tankers.kc25.racetrack_length_km.value, rtR = 25;
  const rtPer = 2 * rtLen + 2 * Math.PI * rtR;
  function racetrack(c, t) {
    const up = new THREE.Vector3(...c);
    const east = new THREE.Vector3(0, 1, 0).cross(up);
    if (east.lengthSq() < 1e-9) east.set(1, 0, 0);
    east.normalize();
    const north = up.clone().cross(east).normalize();
    let d = ((t * vT) % rtPer + rtPer) % rtPer;
    let u, w;
    if (d < rtLen) { u = -rtLen / 2 + d; w = rtR; } else if ((d -= rtLen) < Math.PI * rtR) {
      const a = d / rtR; u = rtLen / 2 + rtR * Math.sin(a); w = rtR * Math.cos(a);
    } else if ((d -= Math.PI * rtR) < rtLen) { u = rtLen / 2 - d; w = -rtR; } else {
      d -= rtLen; const a = d / rtR; u = -rtLen / 2 - rtR * Math.sin(a); w = -rtR * Math.cos(a);
    }
    const Re = 6371;
    return up.clone().add(east.multiplyScalar(u / Re)).add(north.multiplyScalar(w / Re)).normalize().toArray();
  }
  R.sorties.forEach((so, i) => {
    const tk = tById.get(so.ac), B = bases[so.base].xyz, T = tracks[so.track].xyz, nm = tracks[so.track].name;
    tk.items.push({ t0: so.depart, t1: so.arrive, phase: 'out', label: `outbound to track ${nm}`, pos: leg(B, T), so, i });
    tk.items.push({ t0: so.arrive, t1: so.leave, phase: 'station', label: `on station, track ${nm}`, pos: (t) => racetrack(T, t), so, i });
    const H = bases[so.land_base].xyz;
    if (so.divert) {
      const d = so.divert, at = latLonToXYZ(d.lat, d.lon, 1);
      if (d.t > so.leave) tk.items.push({ t0: so.leave, t1: d.t, phase: 'back', label: `returning to ${bases[d.from_base].code}`, pos: leg(T, at), so, i });
      tk.items.push({ t0: d.t, t1: so.home, phase: 'back', label: `diverting to ${bases[so.land_base].code}`, pos: leg(at, H), so, i });
    } else tk.items.push({ t0: so.leave, t1: so.home, phase: 'back', label: `returning to ${bases[so.land_base].code}`, pos: leg(T, H), so, i });
  });
  for (const f of R.tanker_ferries) {
    tById.get(f.ac).items.push({ t0: f.t_dep, t1: f.t_arr, phase: 'out', label: `repositioning ${bases[f.from].code} → ${bases[f.to].code}`,
      pos: leg(bases[f.from].xyz, bases[f.to].xyz) });
  }
  tankers.forEach((t) => t.items.sort((a, b) => a.t0 - b.t0));

  const current = (ac, t) => {
    let lo = 0, hi = ac.items.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1, it = ac.items[m];
      if (t < it.t0) hi = m - 1; else if (t >= it.t1) lo = m + 1; else return it;
    }
    return null;
  };

  // ---- scene objects
  const J = craftLayer(jets.length, 'jet', globe);
  const T = craftLayer(tankers.length, 'tanker', globe);
  const Bp = pointsLayer(bases.length, 'box', 9);
  const moves = bases.map(() => []);
  for (const sx of sectors) { if (sx.failed?.grounded) continue; moves[sx.base_dep].push(sx.t_depart); moves[sx.base_arr].push(sx.failed ? sx.failed.t_land : sx.t_land); }
  for (const so of R.sorties) { moves[so.base].push(so.depart); moves[so.land_base].push(so.home); }
  moves.forEach((m) => m.sort((a, b) => a - b));
  const countNear = (m, t, w) => {
    let lo = 0, hi = m.length; while (lo < hi) { const md = (lo + hi) >> 1; if (m[md] < t - w) lo = md + 1; else hi = md; }
    let c = 0; for (let i = lo; i < m.length && m[i] <= t + w; i++) c++; return c;
  };
  // refuel arcs (tanker to receiver while in contact) and crew shuttle arcs (C-27 flights)
  const arcN = 12;
  const arcPos = new Float32Array(jets.length * arcN * 6), arcCol = new Float32Array(arcPos.length);
  const arcGeo = new THREE.BufferGeometry();
  arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPos, 3));
  arcGeo.setAttribute('color', new THREE.BufferAttribute(arcCol, 3));
  const arcs = add(new THREE.LineSegments(arcGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  arcs.frustumCulled = false;
  const shuttles = R.support?.c27?.flights || [];
  const shPos = new Float32Array(Math.max(1, shuttles.length) * arcN * 6), shCol = new Float32Array(shPos.length);
  const shGeo = new THREE.BufferGeometry();
  shGeo.setAttribute('position', new THREE.BufferAttribute(shPos, 3));
  shGeo.setAttribute('color', new THREE.BufferAttribute(shCol, 3));
  const shLines = add(new THREE.LineSegments(shGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  shLines.frustumCulled = false;
  const SHUTTLE = hex(COLOR ? '#ffff55' : '#555555');
  const arcPoint = (a, b, u, lift) => { const p = slerpXYZ(a, b, u), h = 1 + lift * Math.sin(Math.PI * u); return [p[0] * h, p[1] * h, p[2] * h]; };
  const Rd = pointsLayer(1, 'star', 9);
  bases.forEach((b, i) => { Bp.pos.set(b.xyz.map((x) => x * R_BASE), i * 3); Bp.col.set(b.hq ? COLORS.hq : COLORS.base, i * 3); });
  Bp.geo.attributes.position.needsUpdate = true; Bp.geo.attributes.color.needsUpdate = true;
  Bp.geo.computeBoundingSphere();
  Rd.col.set(COLORS.reindeer, 0);
  [J.pts, T.pts, Bp.pts, Rd.pts].forEach(add);

  const trailPos = new Float32Array(jets.length * TRAIL_N * 6), trailCol = new Float32Array(trailPos.length);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  const trails = add(new THREE.LineSegments(trailGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })));
  const trailMin = sc.globe.jet_trail_km.value / vJet;

  const RT_N = 40;
  const rtPos = [];
  tracks.forEach((tr) => {
    const ring = [];
    for (let k = 0; k < RT_N; k++) ring.push(racetrack(tr.xyz, (k / RT_N) * (rtPer / vT)).map((x) => x * R_TANKER));
    for (let k = 0; k < RT_N; k++) rtPos.push(...ring[k], ...ring[(k + 1) % RT_N]);
  });
  const rtGeo = new THREE.BufferGeometry();
  rtGeo.setAttribute('position', new THREE.Float32BufferAttribute(rtPos, 3));
  const rtCol = new Float32Array(Math.max(3, rtPos.length));
  rtGeo.setAttribute('color', new THREE.BufferAttribute(rtCol, 3));
  const rtLines = add(new THREE.LineSegments(rtGeo, new THREE.LineBasicMaterial({ vertexColors: true })));

  // the ceremonial sleigh: its path and a marker
  let rdLine = null;
  const rdPts = R.reindeer ? R.reindeer.points : null;
  if (rdPts) {
    const p = [];
    for (let i = 1; i < rdPts.length; i++) p.push(...latLonToXYZ(rdPts[i - 1][1], rdPts[i - 1][2], 1.006), ...latLonToXYZ(rdPts[i][1], rdPts[i][2], 1.006));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    rdLine = add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COLOR ? 0xaa5500 : 0x555555 })));
  }
  const reindeerAt = (t) => {
    if (!rdPts || t < rdPts[0][0] || t > rdPts.at(-1)[0]) return null;
    const dt = rdPts[1][0] - rdPts[0][0];
    const i = Math.min(rdPts.length - 2, Math.floor((t - rdPts[0][0]) / dt));
    const a = rdPts[i], b = rdPts[i + 1];
    return slerpXYZ(latLonToXYZ(a[1], a[2], 1), latLonToXYZ(b[1], b[2], 1), clamp01((t - a[0]) / (b[0] - a[0])));
  };

  // ---- deliveries over time: when the presents land (engine 'delivered' times; NaN = missed)
  const n = routes.n, del = R.delivered;
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => Number.isFinite(del[i])).sort((a, b) => del[a] - del[b]);
  const vt = Float64Array.from(order, (i) => del[i]);
  let cumHomes = new Float64Array(order.length), nodeHomes = new Float64Array(n);
  function setHomes(recordHomes) {
    nodeHomes = new Float64Array(n);
    for (let r = 0; r < recordHomes.length; r++) nodeHomes[routes.cols.record_node[r]] += recordHomes[r];
    cumHomes = new Float64Array(order.length);
    let s = 0;
    order.forEach((i, k) => { s += nodeHomes[i]; cumHomes[k] = s; });
  }
  function deliveredBy(t) {
    let lo = 0, hi = vt.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (vt[m] <= t) lo = m + 1; else hi = m; }
    return lo ? cumHomes[lo - 1] : 0;
  }
  const missedHomes = () => { let s = 0; for (let i = 0; i < n; i++) if (!Number.isFinite(del[i])) s += nodeHomes[i]; return s; };
  const reqSorted = R.requests.filter((r) => !r.off).sort((a, b) => a.t - b.t);
  function transferredBy(t) {
    let kg = 0;
    for (const r of reqSorted) { if (r.t >= t) break; kg += r.kg * Math.min(1, (t - r.t) / r.dur); }
    return kg;
  }

  const vis = { jets: true, tankers: true, bases: true, reindeer: true };
  const busy = new Float32Array(bases.length);
  const arcTankerIndex = new Map(tankers.map((tk, i) => [tk.id, i]));
  const state = {};
  let gone = false; globe.onFrame(() => { if (!gone) { J.frame(); T.frame(); } });
  // a point a little way on in the direction of flight; standing still it keeps the last one
  const D = 0.4;
  function aim(L, o, it, t) {
    const a = it.pos(Math.max(it.t0, t - D), it.t0, it.t1), b = it.pos(Math.min(it.t1, t + D), it.t0, it.t1), d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], n = Math.hypot(...d); if (n < 1e-7) return;
    for (let i = 0; i < 3; i++) L.ahead[o + i] = L.pos[o + i] + (d[i] / n) * 0.02;
  }
  let lastTrackKey = null;
  function update(t) {
    const st = { deliver: 0, quiet: 0, refuel: 0, transit: 0, spare: 0, ground: 0, tAir: 0, tStation: 0 };
    jets.forEach((j, k) => {
      const it = current(j, t), o = k * 3;
      if (!it || (j.kind === 'jet' && lostNow(j.id, t))) { J.pos.fill(0, o, o + 3); if (it) st[it.phase]++; else if (j.kind === 'jet') st.ground++; trailPos.fill(0, k * TRAIL_N * 6, (k + 1) * TRAIL_N * 6); return; }
      st[it.phase]++;
      J.pos.set(it.pos(t, it.t0, it.t1).map((x) => x * R_JET), o);
      J.col.set(COLORS[it.phase], o); aim(J, o, it, t);
      for (let s = 0; s < TRAIL_N; s++) {
        const q = (k * TRAIL_N + s) * 6;
        const ta = t - (trailMin * s) / TRAIL_N, tb = t - (trailMin * (s + 1)) / TRAIL_N;
        if (tb < it.t0) { trailPos.fill(0, q, q + 6); continue; }
        trailPos.set(it.pos(ta, it.t0, it.t1).map((x) => x * R_JET), q);
        trailPos.set(it.pos(tb, it.t0, it.t1).map((x) => x * R_JET), q + 3);
        const f0 = 1 - s / TRAIL_N, f1 = 1 - (s + 1) / TRAIL_N, c = COLORS[it.phase];
        trailCol.set(c.map((x) => x * f0), q);
        trailCol.set(c.map((x) => x * f1), q + 3);
      }
    });
    // refuel arcs: from the tanker on station to the jet in contact
    arcPos.fill(0); arcCol.fill(0);
    const tIdx = arcTankerIndex;
    jets.forEach((j, k) => {
      const it = current(j, t);
      if (!it || it.phase !== 'refuel' || !it.req) return;
      const so = R.sorties[it.req.sortie]; if (!so) return;
      const ti = tIdx.get(so.ac); if (ti == null) return;
      const tit = current(tankers[ti], t); if (!tit) return;
      const a = it.pos(t, it.t0, it.t1), b = tit.pos(t, tit.t0, tit.t1);
      for (let s2 = 0; s2 < arcN; s2++) {
        const q = (k * arcN + s2) * 6;
        arcPos.set(arcPoint(a, b, s2 / arcN, 0.01).map((x) => x * R_JET), q);
        arcPos.set(arcPoint(a, b, (s2 + 1) / arcN, 0.01).map((x) => x * R_JET), q + 3);
        arcCol.set(COLORS.refuel, q); arcCol.set(COLORS.refuel, q + 3);
      }
    });
    arcGeo.attributes.position.needsUpdate = true; arcGeo.attributes.color.needsUpdate = true;
    shPos.fill(0); shCol.fill(0);
    shuttles.forEach((f, k) => {
      if (t < f.dep || t > f.dep + f.ride) return;
      const a = bases[f.from].xyz, b = bases[f.to].xyz, u = (t - f.dep) / Math.max(1e-9, f.ride);
      const lift = 0.02 + 0.06 * Math.min(1, Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))));
      for (let s2 = 0; s2 < arcN; s2++) {
        const q = (k * arcN + s2) * 6, u0 = s2 / arcN, u1 = (s2 + 1) / arcN;
        const w0 = u0 <= u ? 1 : 0.25, w1 = u1 <= u ? 1 : 0.25; // flown part bright, the rest faint
        shPos.set(arcPoint(a, b, u0, lift).map((x) => x * R_JET), q); shPos.set(arcPoint(a, b, u1, lift).map((x) => x * R_JET), q + 3);
        shCol.set(SHUTTLE.map((x) => x * w0), q); shCol.set(SHUTTLE.map((x) => x * w1), q + 3);
      }
    });
    shGeo.attributes.position.needsUpdate = true; shGeo.attributes.color.needsUpdate = true;
    // busy bases: aircraft movements within ±10 min
    bases.forEach((b, i) => { busy[i] = Math.min(1, countNear(moves[i], t, 10) / 6); });
    const onTrack = new Set();
    tankers.forEach((tk, k) => {
      const it = current(tk, t), o = k * 3;
      if (!it) { T.pos.fill(0, o, o + 3); return; }
      st.tAir++;
      if (it.phase === 'station') { st.tStation++; onTrack.add(it.so.track); }
      T.pos.set(it.pos(t, it.t0, it.t1).map((x) => x * R_TANKER), o);
      T.col.set(COLORS.tanker, o); aim(T, o, it, t);
    });
    const key = [...onTrack].sort().join(',');
    if (key !== lastTrackKey) {
      lastTrackKey = key;
      tracks.forEach((tr, i) => {
        const on = onTrack.has(i), bad = tr.storm || tr.turbulence;
        const c = bad ? (on ? COLORS.trackCare : COLORS.trackBad) : on ? COLORS.trackOn : COLORS.track;
        for (let q = i * RT_N * 2; q < (i + 1) * RT_N * 2; q++) rtCol.set(c, q * 3);
      });
      rtGeo.attributes.color.needsUpdate = true;
    }
    const rp = reindeerAt(t);
    if (rp) Rd.pos.set(rp.map((x) => x * 1.006), 0); else Rd.pos.fill(0);
    for (const L of [J, T, Rd]) {
      L.geo.attributes.position.needsUpdate = true;
      L.geo.attributes.color.needsUpdate = true; if (L.ahead) L.geo.attributes.ahead.needsUpdate = true;
      L.geo.computeBoundingSphere();
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;
    st.reindeer = rp;
    Object.assign(state, st);
    return state;
  }

  function pick(clientX, clientY) {
    const r = globe.renderer.domElement.getBoundingClientRect();
    const camDir = globe.camera.position.clone().normalize();
    let best = null, bestD = 12;
    const test = (arr, pos, visible) => {
      if (!visible) return;
      arr.forEach((obj, k) => {
        const p = new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
        if (p.lengthSq() < 0.5 || p.clone().normalize().dot(camDir) < 0.05) return;
        p.project(globe.camera);
        const d = Math.hypot(r.left + ((p.x + 1) / 2) * r.width - clientX, r.top + ((1 - p.y) / 2) * r.height - clientY);
        if (d < bestD) { bestD = d; best = { kind: obj.kind, obj }; }
      });
    };
    test(jets, J.pos, vis.jets);
    test(tankers, T.pos, vis.tankers);
    test(bases, Bp.pos, vis.bases);
    test([{ kind: 'reindeer' }], Rd.pos, vis.reindeer && !!rdPts);
    return best;
  }

  // a silent jet is off the plot; where the plan has it is the middle of the search
  function lostNow(id, t) { return (R.lost || []).find((l) => l.jet === id && t >= l.t0 && t < l.t1) || null; }
  function search(t) {
    const l = (R.lost || []).find((x) => t >= x.t0 && t < x.t1), j = l && byId.get(l.jet), it = j && current(j, t); if (!it) return null;
    return { jet: l.jet, min: t - l.t0, km: 10 + (t - l.t0) * sc.events.tonight.search_growth_km_min.value, at: it.pos(t, it.t0, it.t1) };
  }
  function jetStatus(j, t) {
    const it = current(j, t);
    const ids = new Set(j.items.filter((x) => x.s).map((x) => x.s.id));
    const done = new Set(j.items.filter((x) => x.s && x.t1 <= t).map((x) => x.s.id));
    return { it, sectorsFlown: done.size, sectors: ids.size };
  }
  const tankerStatus = (tk, t) => ({ it: current(tk, t), sorties: tk.items.filter((x) => x.phase === 'station').length });

  return {
    positions: { jets: J.pos, tankers: T.pos, bases: Bp.pos },
    lostNow, search, jets, tankers, bases, tracks, state, update, setHomes, current, busy, nodeHomes: () => nodeHomes, deliveredBy, transferredBy, missedHomes, pick, jetStatus, tankerStatus,
    // colour each base marker ([r, g, b] 0-1 per base), or back to the default colours with null
    setBaseColors(cols) {
      bases.forEach((b, i) => Bp.col.set(cols?.[i] || (b.hq ? COLORS.hq : COLORS.base), i * 3));
      Bp.geo.attributes.color.needsUpdate = true;
    },
    setVisible(name, on) {
      vis[name] = on;
      if (name === 'jets') { J.pts.visible = on; trails.visible = on; }
      if (name === 'tankers') { T.pts.visible = on; rtLines.visible = on; arcs.visible = on; }
      if (name === 'bases') { Bp.pts.visible = on; }
      if (name === 'reindeer') { Rd.pts.visible = on; if (rdLine) rdLine.visible = on; }
    },
    dispose() { gone = true;
      for (const o of added) {
        globe.scene.remove(o);
        o.geometry?.dispose();
        o.material?.map?.dispose();
        o.material?.dispose();
      }
    },
    timeseries() {
      const t0 = Math.min(...sectors.map((s) => s.t_depart)), t1 = Math.max(...sectors.map((s) => s.t_land));
      const ts = [], ja = [], jr = [], ta = [];
      for (let t = Math.floor(t0 / 10) * 10; t <= t1; t += 10) {
        let a = 0, rf = 0, tk = 0;
        for (const j of jets) { const it = current(j, t); if (it) { a++; if (it.phase === 'refuel') rf++; } }
        for (const x of tankers) if (current(x, t)) tk++;
        ts.push(t); ja.push(a); jr.push(rf); ta.push(tk);
      }
      return { t: ts, jets: ja, refuel: jr, tankers: ta };
    },
  };
}
