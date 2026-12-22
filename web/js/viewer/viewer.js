// Stage 8: the aircraft viewer. Every aircraft at true scale on one apron with a person, an elf and a reindeer; spec
// cards with the fleet sizes from tonight's simulation; and a refueling view with the boom hooked up.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCRT } from '../crt.js';
import { COLOR } from '../theme.js';
import { initScreen, setMonitor, keepCP437, whenScaled, scale } from '../ui.js';
import { toWire, TYPES, buildAircraft, buildPerson, buildElf, buildReindeer, buildSleigh, buildGlider, measure, setBoom, dims, setUV, setIR, setTilt, setSkis, setRescue, setReceptacle, setFlex } from './models.js';
import { tasFromMach } from '../atmos.js';
import { jetModel } from '../sim/physics.js';
import { fmtBig } from '../units.js';
import { getJSON } from '../net.js';

const $ = (id) => document.getElementById(id);
const v = (o) => o.value;
const FT = 0.3048;
const int = (x) => Math.round(x).toLocaleString('en-US');
const m_ft = (m) => `${Number.isInteger(m) || m >= 100 ? int(m) : m.toFixed(1)} m (${int(m / FT)} ft)`;
const kmh_mph = (k) => `${fmtBig(k)} km/h (${fmtBig(k / 1.609344)} mph)`;
const km_mi = (k) => `${fmtBig(k)} km (${fmtBig(k / 1.609344)} mi)`;
const t_lb = (kg) => `${fmtBig(kg / 1000)} t (${fmtBig(kg / 0.45359237)} lb)`;

const NAMES = {
  sr72s: ['SR-72S Sleighbird', 'Delivery jet'], kc25: ['KC-25 Mistletoe', 'Stealth tanker'], e25: ['E-25 Polaris', 'Airborne command and airspace control'],
  rq24: ['RQ-24 Snowglobe', 'High-altitude weather scout (uncrewed)'], tinsel: ['Tinsel', 'Solar relay drone, secure network'],
  c26: ['C-26S Sleighlifter', 'Heavy cargo and base resupply'], hh28: ['HH-28 Guardian', 'Search and rescue tiltrotor'], c27: ['C-27S Sugarplum', 'Crew shuttle'],
};
// call signs, the same as on the globe page and the alert feed
const CALLSIGN = { sr72s: 'SLEIGH 101..', kc25: 'MISTLETOE 01..', e25: 'POLARIS 1..', rq24: 'SNOWGLOBE 01..', tinsel: 'TINSEL 001..', c26: 'SLEIGHLIFTER 01..', hh28: 'GUARDIAN 01..', c27: 'SUGARPLUM 01..' };
const R = (x) => `<span class="redact">${x}</span>`;

let sc, E = null;
let renderer, crt, scene, camera, controls, apron, refuel, mode = 'apron';
const models = {}, labels = [];

async function main() {
  initScreen(); keepCP437(document.body); setMonitor(localStorage.getItem('osn.monitor') || 'ega');
  const pref = (k) => localStorage.getItem(`osn.${k}`);
  document.body.classList.toggle('glow', pref('glow') !== '0');
  document.body.classList.toggle('reduce-motion', pref('calm') === '1');
  sc = await getJSON('../scenario.json');
  applyUrlRealism();
  initScene();
  buildApron();
  buildRefuel();
  renderCards();
  setMode(new URLSearchParams(location.search).get('view') === 'refuel' ? 'refuel' : 'apron');
  $('loading').textContent = 'Running the night for fleet sizes...';
  const worker = new Worker(new URL('../sim/worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    if (e.data.type !== 'result') { if (e.data.type === 'error') $('loading').textContent = `Simulation failed: ${e.data.message.split('\n')[0]}`; return; }
    E = e.data.result;
    renderCards();
    $('loading').remove();
    worker.terminate();
  };
  worker.postMessage({ type: 'run', id: 1, sc });
  $('btn-apron').addEventListener('click', () => { setMode('apron'); apronCamera(true); });
  $('btn-refuel').addEventListener('click', () => setMode('refuel'));
  $('nvg').addEventListener('change', (e) => setNVG(e.target.checked));
  const tog = (id, f) => $(id).addEventListener('click', () => { const on = $(id).getAttribute('aria-pressed') !== 'true'; $(id).setAttribute('aria-pressed', String(on)); f(on); });
  tog('btn-uv', (on) => { for (const g of [kc, srj, ...Object.values(models)]) setUV(g, on); $('view').classList.toggle('uv', on); });
  tog('btn-tilt', (on) => { tiltWant = on ? 0 : 90; });
  tog('btn-skis', (on) => setSkis(models.c26.children[0], on));
  tog('btn-rescue', (on) => setRescue(models.hh28.children[0], on));
  tog('btn-fx', (on) => { document.body.classList.toggle('no-fx', !on); localStorage.setItem('osn.scan', on ? '1' : '0'); });
  if (pref('scan') === '0') $('btn-fx').click();
  loop();
}
function applyUrlRealism() {
  const q = new URLSearchParams(location.search);
  if (q.has('realism')) {
    const on = new Set(q.get('realism').split(','));
    for (const L of sc.layers.order.value) sc.layers[L].enabled.value = on.has('all') || on.has(L);
  }
  if (q.get('boom')) sc.layers.sonic_boom.mode.value = q.get('boom');
}

function initScene() {
  const canvas = $('view');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  crt = createCRT(renderer, { grey: !COLOR });
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(35, 1, 0.5, 5000);
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.495;
  scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x3a3f44, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(120, 200, 80);
  scene.add(sun);
  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    crt.resize(w, h, scale * (devicePixelRatio || 1));
    controls.rotateSpeed = 1 / scale;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  whenScaled(resize);
  canvas.addEventListener('click', onPick);
}

// ------------------------------------------------------------------------ apron: true scale, side by side
function buildApron() {
  apron = new THREE.Group();
  scene.add(apron);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000), new THREE.MeshBasicMaterial({ color: 0x000000, polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 }));
  ground.rotation.x = -Math.PI / 2;
  apron.add(ground);
  const grid = new THREE.GridHelper(1000, 100, COLOR ? 0x00aa00 : 0x555555, COLOR ? 0x00aa00 : 0x555555); // 10 m squares
  grid.position.y = 0.05;
  apron.add(grid);
  // parked wingtip to wingtip, biggest span first, 8 m apart, noses towards +x
  const order = TYPES.slice().sort((a, b) => dims(sc, b).S - dims(sc, a).S);
  const total = order.reduce((a, t) => a + dims(sc, t).S, 0) + 8 * (order.length - 1);
  let z = total / 2;
  for (const t of order) {
    const g = toWire(buildAircraft(sc, t)), d = dims(sc, t);
    z -= d.S / 2;
    g.position.set(0, 0, z);
    z -= d.S / 2 + 8;
    apron.add(g);
    models[t] = g;
    labels.push({ obj: g, h: d.H + 2, text: `${NAMES[t][0]} · ${CALLSIGN[t].replace('..', '')}`, type: t });
  }
  // a person, an elf and a reindeer by the SR-72S nose, and Rudolph
  const sr = models.sr72s, nose = new THREE.Vector3(dims(sc, 'sr72s').L / 2 + 3, 0, sr.position.z);
  const p = toWire(buildPerson(sc), { threshold: 40 }); p.position.copy(nose).add(new THREE.Vector3(0, 0, 1.5)); apron.add(p);
  const e = toWire(buildElf(sc), { threshold: 40 }); e.position.copy(nose).add(new THREE.Vector3(0, 0, 0.3)); apron.add(e);
  const r = toWire(buildReindeer(sc, true), { threshold: 40 }); r.position.copy(nose).add(new THREE.Vector3(0.5, 0, -1.8)); r.rotation.y = Math.PI / 2; apron.add(r);
  labels.push({ obj: p, h: 3.2, text: `PERSON ${sc.viewer.person_height_m.value} M · ELF · REINDEER`, type: 'scale', small: true });
  // shoebox gliders laid out by the SR-72S sack bay, wings unfolded
  for (let i = 0; i < 4; i++) { const gl = toWire(buildGlider(true)); gl.position.set(-4.5 - i * 1.0, 0, sr.position.z + 5 + (i % 2) * 1.8); apron.add(gl); }
  // the original sleigh and its nine reindeer, parked in front of the line
  const sl = toWire(buildSleigh(sc), { threshold: 40 }); sl.position.set(dims(sc, 'sr72s').L / 2 + 14, 0, sr.position.z - 10); apron.add(sl);
  labels.push({ obj: sl, h: 3, text: 'ORIGINAL SLEIGH · 9 REINDEER', type: 'scale', small: true });
  apron.userData.span = total;
}
function apronCamera(whole = false) {
  const span = apron.userData.span;
  // the whole line: from the small end, looking along the noses, so the row fills the picture instead of a thin strip
  const w = Math.max(1, 1.5 / camera.aspect);
  if (whole) { camera.position.set(80 * w, 36 * w, -span / 2 - 62 * w); controls.target.set(8, 0, -span * 0.2); }
  else { const z = models.sr72s.position.z, k = dims(sc, 'sr72s').L; camera.position.set(k * 1.25, k * 0.42, z + k * 0.8); controls.target.set(k * 0.12, 2, z); }
  controls.minDistance = 5; controls.maxDistance = 900;
}

// ------------------------------------------------------------------------ refueling view
let kc, srj, clouds, rig;
function buildRefuel() {
  refuel = new THREE.Group();
  scene.add(refuel);
  rig = new THREE.Group(); // tanker + receiver, fly together
  refuel.add(rig);
  kc = toWire(buildAircraft(sc, 'kc25'));
  srj = toWire(buildAircraft(sc, 'sr72s'));
  rig.add(kc, srj);
  kc.position.set(0, 0, 0);
  setReceptacle(srj, true); // cover slides back for the boom
  hookUp();
  // a cloud deck far below, drifting aft
  clouds = new THREE.Group();
  const cm = new THREE.MeshStandardMaterial({ color: 0xf3f5f8, flatShading: true, roughness: 1 });
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) {
    const c = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 0), cm);
    c.scale.set(40 + rnd() * 80, 8 + rnd() * 10, 30 + rnd() * 60);
    c.position.set(-600 + rnd() * 1200, -160 - rnd() * 30, -500 + rnd() * 1000);
    clouds.add(c);
  }
  toWire(clouds, { threshold: 1 });
  refuel.add(clouds);
}
// put the SR-72S where its receptacle meets the boom nozzle
function hookUp(t = 0) {
  const a = v(sc.viewer.boom_angle_deg) + Math.sin(t * 0.7) * 0.6, L = v(sc.viewer.boom_length_m);
  setBoom(kc, a, L);
  rig.updateMatrixWorld(true);
  const tip = rig.worldToLocal(kc.userData.boomTip());
  const rec = rig.worldToLocal(srj.getObjectByName('receptacle').getWorldPosition(new THREE.Vector3()));
  srj.position.add(tip.sub(rec));
}
function refuelCamera() {
  const k = Math.max(1, 1.9 / camera.aspect); // both aircraft in the picture, above the text window
  camera.position.set(-6 + 40 * k, 2 + 4 * k, 40 * k);
  controls.target.set(-6, -14 * k, 0);
  controls.minDistance = 8; controls.maxDistance = 400;
}
function refuelInfo() {
  const m = jetModel(sc), c = m.cycle, r = sc.refuel;
  const tas = tasFromMach(v(r.mach), v(r.alt_m)) * 3.6;
  $('refuel-info').innerHTML = `<h2>On the boom</h2>
    <p>The SR-72S slows from Mach ${v(sc.fleet.sr72s.cruise_mach)} to Mach ${v(r.mach)} at ${m_ft(v(r.alt_m))}: ${kmh_mph(tas)} true air speed. The KC-25's bay doors open and its boom operator, flying by camera from the flight deck, swings the ${m_ft(v(sc.viewer.boom_length_m))} boom down to ${v(sc.viewer.boom_angle_deg)}° and into the SR-72S's receptacle, whose cover has slid back.</p>
    <table class="spec"><tbody>
      <tr><td>Glide down from cruise</td><td>${(c.descent_s / 60).toFixed(1)} min, ${km_mi(c.descent_km)}</td></tr>
      <tr><td>Join the tanker</td><td>${(c.join_s / 60).toFixed(0)} min</td></tr>
      <tr><td>Hooked up (at least ${v(r.hookup_min)} min)</td><td>${(c.contact_s / 60).toFixed(1)} min at ${fmtBig(v(r.boom_rate_kg_min))} kg/min</td></tr>
      <tr><td>Fuel passed</td><td>${t_lb(c.transfer_kg)}</td></tr>
      <tr><td>Climb back to Mach ${v(sc.fleet.sr72s.cruise_mach)}</td><td>${(c.climb_s / 60).toFixed(1)} min, ${t_lb(c.climb_kg)} burned</td></tr>
      <tr><td><b>Whole cycle</b></td><td><b>${(c.total_s / 60).toFixed(1)} min</b></td></tr>
    </tbody></table>
    <p class="hint">The red "Rudolph" beacon on the boom tip is infrared: switch on night-vision goggles to see it.</p>`;
}
function setNVG(on) {
  crt.set({ nvg: on }); // a monochrome green screen
  for (const g of [kc, srj, ...Object.values(models)]) setIR(g, on);
  scene.background = new THREE.Color(0x000000);
}

function setMode(m) {
  mode = m;
  apron.visible = m === 'apron';
  refuel.visible = m === 'refuel';
  $('btn-apron').setAttribute('aria-pressed', String(m === 'apron'));
  $('btn-refuel').setAttribute('aria-pressed', String(m === 'refuel'));
  $('refuel-info').hidden = m !== 'refuel';
  $('nvg-wrap').hidden = m !== 'refuel';
  $('labels').hidden = m !== 'apron';
  $('scale-note').hidden = m !== 'apron';
  if (m === 'apron') { apronCamera(); scene.background = new THREE.Color(0x000000); scene.fog = null; $('nvg').checked = false; setNVG(false); }
  else { refuelCamera(); scene.background = new THREE.Color(COLOR ? 0x0000aa : 0x000000); scene.fog = null; refuelInfo(); }
}

// ------------------------------------------------------------------------ cards
function fleetOf(t) {
  if (!E) return null;
  const S = E.support, Lg = E.logistics, T = E.totals;
  switch (t) {
    case 'sr72s': return [T.jets_scheduled, T.jet_spares];
    case 'kc25': return [T.tankers + (Lg ? Lg.supply.support_tankers : 0), T.tanker_spares];
    case 'e25': return S && [S.e25.aircraft, S.e25.spares];
    case 'rq24': return S && [S.rq24.drones, S.rq24.spares];
    case 'tinsel': return S && [S.tinsel.relays, S.tinsel.spares];
    case 'c26': { // Stage 7 refines the C-26 fleet; spares keep Stage 6's share
      if (!S) return null;
      const n = Lg ? Lg.supply.c26_total : S.c26.aircraft;
      return [n, Math.ceil((n * S.c26.spares) / Math.max(1, S.c26.aircraft))];
    }
    case 'hh28': return S && [S.hh28.aircraft, S.hh28.spares];
    case 'c27': return S && [S.c27.aircraft, S.c27.spares];
  }
  return null;
}
function specs(t) {
  const s = sc.support, f = sc.fleet.sr72s, k = sc.tankers.kc25, cr = sc.layers.crew;
  const jm = jetModel(sc);
  switch (t) {
    case 'sr72s': {
      const tas = jm.v * 3.6, rangeKm = ((v(f.usable_fuel_kg) - jm.bingo) / jm.burn) * jm.v / 1000;
      return { job: 'Flies a sector of homes at Mach 6, releasing guided present gliders; refuels from KC-25s every few thousand km.',
        speed: `Mach ${v(f.cruise_mach)} at ${m_ft(v(f.cruise_alt_m))}: ${kmh_mph(tas)}`, range: `${km_mi(rangeKm)} between refuels (cruise, tank to bingo)`,
        crew: `${v(f.crew)} elves (pilot and drop-systems officer)`, why: 'Chined, flat-bottomed cranked delta; one wide belly inlet with a movable ramp feeds the turbine-based combined-cycle engines; grey ceramic nose and leading edges take the Mach 6 heat; two tails canted inward; the receptacle has a sliding cover and the gliders drop from a small belly bay.' };
    }
    case 'kc25': return { job: 'Holds racetrack patterns along the routes and passes special fuel to SR-72S jets (and support aircraft) through one boom.',
      speed: `Mach ${v(k.cruise_mach)} at ${m_ft(v(k.cruise_alt_m))}: ${kmh_mph(tasFromMach(v(k.cruise_mach), v(k.cruise_alt_m)) * 3.6)}`,
      range: `${v(k.endurance_h)} h endurance, ${t_lb(v(k.transferable_fuel_kg))} to give`, crew: `${v(cr.tanker_crew)} elves`,
      why: 'Tailless flying wing, 35° sweep; every sawtooth trailing-edge segment parallel to a leading edge; four buried engines with S-shaped inlets on top and flat exhausts in channels; split drag rudders at the tips instead of a fin; the boom folds into a belly bay with doors and is flown by camera (no operator window).' };
    case 'e25': return { job: 'Tracks every aircraft in its region, assigns altitudes, sends jets to tankers, reroutes around weather; one shared picture for NORAD.',
      speed: kmh_mph(v(s.e25.cruise_kmh)), range: `${v(s.e25.on_station_h)} h on station, ${v(s.e25.unrefuelled_h)} h without refueling`,
      crew: `${v(s.e25.flight_crew)} flight + ${v(s.e25.mission_crew)} mission elves`, why: 'Radar panels built into the leading edges instead of a rotating dish, which would wreck its stealth.' };
    case 'rq24': return { job: 'Flies ahead of the midnight band measuring winds, turbulence, icing and storms; checks tanker areas before the tankers arrive.',
      speed: `${kmh_mph(v(s.rq24.cruise_kmh))} at ${m_ft(v(s.rq24.alt_m))}`, range: `${v(s.rq24.endurance_h)} h`, crew: `Uncrewed, ${v(s.rq24.operators_per_drone)} operators on the ground`,
      why: 'Long thin straight wing like a Global Hawk for endurance; V-tail and one engine on top at the back; radome nose with a laser wind sensor; air-data probes at the wingtips.' };
    case 'tinsel': return { job: 'A private relay network linking every aircraft, base and the North Pole without public satellites.',
      speed: 'Slow (station-keeping)', range: `Weeks aloft at ${m_ft(v(s.tinsel.alt_m))}, links ${fmtBig(v(s.tinsel.link_radius_km))} km`, crew: 'Uncrewed',
      why: 'All wing, no body: solar cells across the top, 8 props on the leading edge, two pods with skids; the light wing flexes upward in flight (like the Airbus Zephyr), so it stays up for weeks.' };
    case 'c26': return { job: 'Moves fuel, parts, equipment, food and crews to the forward bases before Christmas Eve; emergency top-ups during the night.',
      speed: kmh_mph(v(s.c26.cruise_kmh)), range: `${t_lb(v(s.c26.payload_kg))} of cargo, ${m_ft(v(s.c26.runway_m))} of runway`, crew: `${v(sc.logistics.people.c26_crew)} elves`,
      why: 'Blended wing body for cargo room and efficiency; three engines on top at the back, clear of snow and gravel and hidden from below; twin tails at the corners; wide rear ramp; rough-field gear, or skis for ice runways (like the LC-130).' };
    case 'hh28': return { job: 'Picks up any crew that ejects, over oceans and polar ice, and flies medical evacuations.',
      speed: kmh_mph(v(s.hh28.cruise_kmh)), range: `Anywhere on a route within ${v(s.hh28.response_h)} h; longer with air refueling`, crew: `${v(s.hh28.crew)} elves`,
      why: `Tiltrotor like the V-22 with ${v(sc.viewer.hh28.rotor_m)} m rotors: nacelles tilt up to land anywhere, forward to cruise; nose refueling probe, hoist over the door, infrared sensor ball under the nose, a small medical bay; hi-vis panels only during a rescue.` };
    case 'c27': return { job: 'Moves elf crews between bases for second duties and brings spare crews to wherever a jet needs one.',
      speed: kmh_mph(v(s.c27.cruise_kmh)), range: `${km_mi(v(s.c27.range_km))}, ${v(s.c27.seats)} seats`, crew: `${v(s.c27.crew)} elves`,
      why: 'Quiet business jet: engines on the rear fuselage, T-tail, big flaps and sturdy gear for short, rough runways.' };
  }
}
let focused = null, tiltNow = 90, tiltWant = 90;
function renderCards() {
  $('cards').innerHTML = TYPES.map((t) => {
    const d = dims(sc, t), sp = specs(t), fl = fleetOf(t), [name, role] = NAMES[t];
    return `<article class="card${focused === t ? ' on' : ''}" data-type="${t}" tabindex="0">
      <span class="stamp">TOP SECRET</span><h3>${name}</h3><div class="role">${role} · CALL SIGN ${CALLSIGN[t]}</div>
      <div class="fleet">${fl ? `<b>${fmtBig(fl[0])}</b> in tonight's fleet${fl[1] ? ` + ${fmtBig(fl[1])} spares` : ''}` : E ? '—' : 'fleet: simulating...'}</div>
      <p>${sp.job}</p>
      <table class="spec"><tbody>
        <tr><td>Size</td><td>${m_ft(d.L)} long, ${m_ft(d.S)} span, ${m_ft(d.H)} high</td></tr>
        <tr><td>Speed</td><td>${R(sp.speed)}</td></tr>
        <tr><td>Range</td><td>${R(sp.range)}</td></tr>
        <tr><td>Crew</td><td>${R(sp.crew)}</td></tr>
      </tbody></table>
      <p class="hint">${sp.why}</p>
    </article>`;
  }).join('');
  $('cards').querySelectorAll('.card').forEach((c) => {
    const go = () => focus(c.dataset.type);
    c.addEventListener('click', go);
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}
function focus(t) {
  focused = t;
  if (mode !== 'apron') setMode('apron');
  const g = models[t], d = dims(sc, t);
  const target = g.position.clone().add(new THREE.Vector3(0, d.H / 2, 0));
  const dist = Math.max(d.L, d.S) * 1.6 + 10;
  tween(target, target.clone().add(new THREE.Vector3(dist * 0.75, dist * 0.35, dist * 0.55)));
  document.querySelectorAll('.card').forEach((c) => c.classList.toggle('on', c.dataset.type === t));
  document.querySelector(`.card[data-type="${t}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
let tw = null;
function tween(target, pos) { tw = { t0: performance.now(), a: controls.target.clone(), b: target, pa: camera.position.clone(), pb: pos }; }
function onPick(ev) {
  if (mode !== 'apron') return;
  const r = ev.target.getBoundingClientRect();
  const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(Object.values(models), true);
  if (!hits.length) return;
  let o = hits[0].object; while (o && !o.userData.type) o = o.parent;
  if (o && models[o.userData.type]) focus(o.userData.type);
}

// ------------------------------------------------------------------------ loop
function loop(now = 0) {
  requestAnimationFrame(loop);
  try {
    const t = now / 1000;
    if (tw) {
      const k = Math.min(1, (now - tw.t0) / 900), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      controls.target.lerpVectors(tw.a, tw.b, e); camera.position.lerpVectors(tw.pa, tw.pb, e);
      if (k >= 1) tw = null;
    }
    if (mode === 'apron') {
      for (const h of models.hh28?.userData.rotors || []) h.rotation.y = t * 0.6;
      if (models.hh28) { tiltNow += (tiltWant - tiltNow) * 0.05; setTilt(models.hh28.children[0], tiltNow); }
      placeLabels();
    } else {
      rig.position.y = Math.sin(t * 0.5) * 0.8;
      rig.rotation.z = Math.sin(t * 0.33) * 0.01;
      hookUp(t);
      for (const c of clouds.children) { c.position.x -= 0.6; if (c.position.x < -600) c.position.x += 1200; }
      const on = $('nvg').checked;
      setIR(kc, on, Math.sin(t * 6) > 0 ? 1 : 0.3); setIR(srj, on);
    }
    controls.update();
    crt.render(scene, camera);
  } catch (err) { console.error(err); }
}
function placeLabels() {
  const el = $('labels'), cv = renderer.domElement, W = cv.clientWidth, H = cv.clientHeight, used = [];
  if (!el.children.length) el.innerHTML = labels.map((l) => `<div class="lbl${l.small ? ' small' : ''}">${l.text}</div>`).join('');
  labels.map((l, i) => { const p = l.obj.position.clone(); p.y += l.h; return { l, i, far: p.distanceTo(camera.position) + (l.type === focused ? -1e6 : 0), p: p.project(camera) }; }).sort((a, b) => a.far - b.far).forEach(({ l, i, p }) => {
    const d = el.children[i], w = l.text.length * 8, y = Math.round(((1 - p.y) / 2) * H - 14);
    const mid = ((p.x + 1) / 2) * W, x = Math.max(0, Math.min(W - w, Math.round(mid - w / 2))); // whole label stays on screen
    const ok = p.z < 1 && mid > 0 && mid < W && y > 14 && y < H - 28 && !used.some(([a, b, c]) => x < a + c + 4 && a < x + w + 4 && Math.abs(y - b) < 15);
    d.style.visibility = ok ? '' : 'hidden'; if (!ok) return;
    used.push([x, y, w]); d.style.transform = `translate(${x}px, ${y}px)`;
  });
}

window.__viewer = { get E() { return E; }, models, setMode, focus, measure, get mode() { return mode; }, get kc() { return kc; }, get srj() { return srj; } };
main().catch((err) => { $('loading').textContent = `Failed: ${err.message}`; console.error(err); });
