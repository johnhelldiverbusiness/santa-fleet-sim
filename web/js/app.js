import { loadScenario, loadRecords, computeHomes, checkStage1, val, visitShare, kidsPerHome } from './data.js';
import { createGlobe } from './globe.js';
import { loadRoutes, createRouteLayer } from './routes.js';
import { createFleetLayer } from './fleet.js';
import { createSupportLayer, SUPPORT_COLORS } from './support_layer.js';
import { renderLogistics, renderMonteCarlo, logisticsChecks, logisticsHandChecks } from './logistics_panel.js';
import { validateScenario, upgradeScenario } from './scenario_io.js';
import { createHud } from './hud.js';
import * as THREE from 'three';
import { startBoot } from './boot.js';
import { speaker, setSound } from './sound.js';
import { BAR, initScreen, setMonitor, monitor, keepCP437, placeTip, pixelate, legend, cycler, CH, deskCols, scale, pressing, ink } from './ui.js';
import { COLOR, setStyle } from './theme.js';
import { createBoard } from './board.js';
import { buildTraffic, messageLines, checklist, authCodes, dtg } from './ops.js';
import { createConsole } from './console.js';
import { LAYERS as MAP_LAYERS } from './commands.js';
import { findPlaces, trackPlace } from './tracker.js';
import { cacheKey, load as cacheLoad, save as cacheSave } from './result_cache.js';
import { latLonToXYZ, inFront } from './geo.js';
import { callSign, zulu, fmt } from './feed.js';
import { wmo, createLive, createTrafficLayer, createHazardLayer, closuresFrom, stormCells, wxLine, hazardName, inRing } from './live.js';
import { chooseNight, drawNight, setNight, seedsOf, setSeeds } from './night.js';
import { boardRows, briefLines, homeForecast, sourceText, ceilText, visText, CLS } from './wx.js';
import { createWinds } from './winds.js';
import { windSampler } from './sim/engine.js';
import { table, weatherHTML, airHTML, RAIN, overLimit } from './world_panel.js';
import { initWindows } from './windows.js';
import { planEscorts, escortAt, escortEvents, escortSign } from './escort.js';
import { nearTraffic } from './advisory.js';
import { createRadio } from './radio.js';
import { morningReport } from './report.js';
import { createMarks } from './marks.js';
import { dataBlock, statusRows, nextRows, lastDown, standDownLines } from './desk.js';
import { initLinks } from './links.js';
import { HOUR, launchT, counting, countdownRows, countdownEvents } from './countdown.js';
import { drawMap, mapLines } from './aftermap.js';
import { createRoom } from './room.js';
import { createSearch } from './rings.js';
import { sheetLines } from './sheet.js';
import { SITES, seen as tracksSeen, rowsOf, drawScope } from './station.js';
import * as paper from './paperlog.js';
import { answer } from './phone.js';
import { splitBorders } from './geo.js';
import { initTube, warmUp, switchOff, repaint } from './tube.js';
import { createAuroraLayer, relayNet, hf } from './space.js';
import { createTeletype, COLS } from './teletype.js';
import { clocks, briefing, AWAY_MS } from './watch.js';
import { LAYER_NAMES } from './sim/engine.js';
import { PSF } from './sim/physics.js';
import { fmtBig } from './units.js';
import { fmtOffset, hhmmToMin, localClock, realTime } from './timewindow.js';
import { getJSON, getBuffer } from './net.js';

// Five steps, dark to light, for amounts on the map: flat palette colours, so no dithering is needed.
const LEVELS = COLOR ? ['#0000aa', '#5555ff', '#00aaaa', '#55ffff', '#ffffff'] : ['#555555', '#aaaaaa', '#ffffff'];
const levelRGB = LEVELS.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
const levelOf = (t) => Math.max(0, Math.min(LEVELS.length - 1, Math.floor(t * LEVELS.length)));

const $ = (id) => document.getElementById(id);
let supportLayer = null, booting = null, con = null;
let hud = null, sc, data, result, routes, routes3, routesLanes, routeLayer, fleetLayer, E = null, selected = null, breakdown = null, mc = null;
// two workers: the long studies (Monte Carlo, layer breakdown) must not hold up a new night or a commander's order
let nightWorker = null, studyWorker = null;
let jobId = 0;
const pending = new Map();
const startWorker = () => { const w = new Worker(new URL('./sim/worker.js', import.meta.url), { type: 'module' }); w.onmessage = onWorker; return w; };
const onWorker = (e) => {
  const m = e.data, p = pending.get(m.id);
  if (!p) return;
  if (m.type === 'progress' || m.type === 'mcprogress') { p.progress?.(m.k, m.n, m.phase); return; }
  pending.delete(m.id);
  if (m.type === 'error') p.reject(new Error(m.message)); else p.resolve(m.result);
};
function engine(type, scn, progress) {
  const id = ++jobId, w = type === 'run' ? (nightWorker ??= startWorker()) : (studyWorker ??= startWorker());
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject, progress }); w.postMessage({ type, id, sc: scn }); });
}

async function main() {
  initScreen(); initTube(); keepCP437(document.body);
  setMonitor(new URLSearchParams(location.search).get('monitor') || localStorage.getItem('osn.monitor') || 'ega');
  const bootMode = new URLSearchParams(location.search).get('boot'); if (bootMode !== '0' && !sessionStorage.getItem('osn.skip')) warmUp();
  booting = startBoot({ mode: bootMode });
  if (booting.gate) { $('auth-text').textContent = 'TOP SECRET NOFORN\n\nLOADING'; gate(true); }
  const num = (x) => Number(x).toLocaleString('en-US');
  const FACT = { records: (d) => `${num(d.meta.count)} RECORDS  ${d.meta.zones.length - 1} TIME ZONES`, routes: ([a, b]) => `${num(a.cols.lat.length)} DELIVERY POINTS  ${num(b.cols.lat.length)} RELEASE LANE POINTS`,
    engine: (r) => `${r.sectors.length} SECTORS  ${r.totals.jets_scheduled} JETS  ${r.totals.tankers + (r.logistics?.supply.support_tankers || 0)} TANKERS  ${r.bases.length} BASES` };
  const step = (k, p) => p.then((x) => { booting.step(k, FACT[k]?.(x)); return x; }, (e) => { booting.fail(k); throw e; });
  [sc, data, [routes3, routesLanes]] = await Promise.all([step('scenario', loadScenario().then((x) => { booting.scenario(x); return x; })), step('records', loadRecords()), step('routes', Promise.all([loadRoutes('routes'), loadRoutes('routes_lanes')]))]);
  routes = routes3;
  $('s-mult').value = sc.households.santa_visit_share_global_multiplier.value;
  applyUrlRealism(); pickNight(); const primed = primeStorms();
  $('loading').textContent = 'Running the night...';
  await step('map', initGlobe());
  hud = createHud({
    globe, sc, data,
    fleet: () => fleetLayer, support: () => supportLayer, routes: () => routes, E: () => E,
    select: (s) => { selected = s; lastPick = null; showSelected(); }, selected: () => selected,
    simMin: () => simMin(), setSimMin: (m) => { live = false; simMs = Math.min(t1, Math.max(t0, Date.parse(data.meta.time_base_utc) + m * 60e3)); tick(); },
    speed: () => speed, block, extra: () => [...countdownEvents(E), ...homeEvents(), ...escortEvents(escorts, E.reindeer?.points)], onFeed: (ev) => radio.call(ev),
    playing: () => playing, live: () => live, traffic: () => (layerBox('airtraffic').checked ? realTraffic : []),
  });
  buildPages();
  applyResult(await step('engine', primed.then(() => engine('run', sc)).then(withActualWeather)));
  startWorld();
  buildRealismControls();
  requestBreakdown().then(requestMonteCarlo);
  recompute();
  tick();
  $('loading').remove();
  const run = new URLSearchParams(location.search).get('play') !== '0';
  renderSource();
  if (booting.gate) booting.finished.then(() => authorize(run)); // nothing of the program shows until both codes are in
  else if (liveWanted) goLive();
  document.querySelectorAll('select').forEach(cycler);
  $('s-mult').addEventListener('input', () => {
    sc.households.santa_visit_share_global_multiplier.value = Number($('s-mult').value);
    recompute();
  });
  document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const t = $(b.dataset.toggle); t.hidden = !t.hidden;
    b.textContent = t.hidden ? 'Show table' : 'Hide table';
  }));
  $('b-save').addEventListener('click', saveScenario);
  $('b-load').addEventListener('change', (e) => { if (e.target.files[0]) loadScenarioFile(e.target.files[0]); e.target.value = ''; });
  $('b-reset').addEventListener('click', async () => useScenario(await loadScenario(), 'Back to the default scenario.'));
  $('b-export').addEventListener('click', exportSummary);
  $('toggle-table').addEventListener('click', (e) => {
    const t = $('offset-table'); t.hidden = !t.hidden;
    e.target.textContent = t.hidden ? 'Show table' : 'Hide table';
    e.target.setAttribute('aria-pressed', String(!t.hidden));
  });
}

function recompute() {
  result = computeHomes(data, sc);
  lastPanel = 0;
  fleetLayer.setHomes(result.homes);
  renderRoutes();
  renderFleet();
  renderRealism();
  renderSupport();
  renderLogisticsPanel();
  renderMission();
  $('o-mult').textContent = `${Number($('s-mult').value).toFixed(2)}x`;
  drawHeat();
  renderTiles();
  renderOffsetChart();
  renderTopCountries();
  renderHandChecks();
  renderChecks();
  // the clock runs until the last aircraft is down
  const end = Date.parse(data.meta.time_base_utc) + (lastDown(E) + 30) * 60e3; if (t1 && end > t1) { t1 = end; $('t-slider').max = Math.round((t1 - t0) / 60e3); }
  endT = null; stoodDown = false; deskKey = '';
  hud?.setNight(E, fleetLayer);
  renderEvents(); renderTrack();
}

// ---------------- globe + time
let globe, heatCanvas, tzGrid, t0, t1, simMs, playing = true, speed, lastFrame = null;

async function initGlobe() {
  const [tzMeta, tzBuf] = await Promise.all([
    getJSON('./data/tz_grid.json'),
    getBuffer('./data/tz_grid.bin'),
  ]);
  tzGrid = { ...tzMeta, data: new Int16Array(tzBuf) };
  heatCanvas = document.createElement('canvas');
  heatCanvas.width = data.meta.n_cols; heatCanvas.height = data.meta.n_rows;
  const timeBaseMs = Date.parse(data.meta.time_base_utc);
  globe = createGlobe({ canvas: $('globe'), sc, tzGrid, heatCanvas, timeBaseMs });

  // timeline: padded around the computed delivery window
  const w = data.summary.window, pad = val(sc, 'globe.timeline_padding_h') * 3600e3;
  t0 = timeBaseMs + w.start_min * 60e3 - pad;
  t1 = timeBaseMs + w.end_min * 60e3 + pad;
  simMs = t0;
  speed = val(sc, 'globe.default_speed');

  const slider = $('t-slider');
  slider.min = 0; slider.max = Math.round((t1 - t0) / 60e3); slider.value = 0;
  slider.addEventListener('input', () => { live = false; simMs = t0 + Number(slider.value) * 60e3; tick(); });
  $('play').addEventListener('click', () => setPlaying(!playing));
  // URL options: ?t=2026-12-24T23:00Z  &play=0  &speed=100  &layers=heat,band
  const q = new URLSearchParams(location.search);
  if (q.get('t')) { const v = Date.parse(q.get('t')); if (v) simMs = Math.min(t1, Math.max(t0, v)); }
  liveWanted = !q.get('t') && !q.get('speed') && q.get('play') !== '0';
  if (liveWanted && liveNow() !== null) followReal(liveNow());
  if (q.get('speed')) speed = Number(q.get('speed')) || speed;
  if (q.get('layers')) {
    const on = new Set(q.get('layers').split(','));
    document.querySelectorAll('#layers input').forEach((cb) => { cb.checked = on.has(cb.name); });
  }
  if (COLOR && !q.get('layers')) for (const n of ['lights', 'rq24']) layerBox(n).checked = true;
  document.querySelectorAll('#layers input').forEach((cb) => {
    applyLayer(cb);
    cb.addEventListener('change', () => applyLayer(cb));
  });
  window.addEventListener('keydown', (e) => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && !/^(range)$/.test(e.target.type)) return;
    if (e.code === 'Space' && !/^(BUTTON|A)$/.test(e.target.tagName)) { e.preventDefault(); setPlaying(!playing); }
  });

  const sp = $('speeds');
  sp.innerHTML = val(sc, 'globe.speeds').map((v) =>
    `<button data-speed="${v}" aria-pressed="${v === speed}">${v}x</button>`).join('');
  sp.addEventListener('click', (e) => {
    const v = Number(e.target.dataset.speed);
    if (!v) return;
    setSpeed(v);
  });
  globe.onFrame((now) => {
    if (lastFrame !== null && playing) {
      const real = live ? liveNow() : null; if (real === null) live = false;
      if (live) followReal(real); else simMs += (now - lastFrame) * speed;
      if (simMs >= t1) { simMs = t1; setPlaying(false); }
      tick();
    }
    lastFrame = now;
  });
  globe.onPick((p) => {
    const hit = fleetLayer.pick(p.clientX, p.clientY, simMin()) || supportLayer?.pick(p.clientX, p.clientY) || trafficLayer?.pick(p.clientX, p.clientY);
    if (hit) { selected = hit; lastPick = null; showSelected(); } else { selected = null; showCell({ ...p }); }
  });
  setPlaying(q.get('play') !== '0' && !booting.gate); // the clock waits for the launch authorization
  if (q.get('lat')) globe.flyTo(Number(q.get('lat')), Number(q.get('lon') || 0), Number(q.get('dist') || 3.2));
}

// ---- which night this is (night.js), and the real world (live.js)
let night = null, standardSeeds = null, realTraffic = [], trafficLayer = null, hazardLayer = null, windows = null, actualNote = '';
const world = createLive({ onChange: (name) => { if (name === 'traffic') plotTraffic(); if (name === 'rain' && world.st.rain) globe?.setRain(world.st.rain.levels); if (name === 'hazards' || name === 'alerts') plotHazards(); if (name === 'space') plotSpace(); if (name === 'weather') onWeather(); if (name === 'spot' && E && hud?.ledger()) renderHome(simMin()); if (page === 13 || page === 14) renderWorld(); } });
const query = (k) => new URLSearchParams(location.search).get(k);
const isChristmas = () => { const d = new Date(Date.now() + nowShift); return d.getMonth() === 11 && (d.getDate() === 24 || d.getDate() === 25); };
function pickNight() {
  standardSeeds = seedsOf(sc);
  let kept = 0; try { kept = booting.styleChange ? Number(sessionStorage.getItem('osn.night')) : 0; } catch { /* storage blocked */ }
  night = chooseNight({ seed: Math.floor(Number(query('seed'))) || 0, christmas: isChristmas(), standard: query('boot') === '0', kept });
  if (night.n) useNight(night.n);
}
// real storms go into the plan before the first run, so the tanker tracks start clear of them (not for the test night)
async function primeStorms() {
  if (query('live') === '0' || (night.mode === 'standard' && query('live') !== '1')) return;
  await world.prime(); sc.events.tonight.storms_now = stormCells(world.st);
}
function useNight(n) { night = { mode: 'random', n }; setNight(sc, n); try { sessionStorage.setItem('osn.night', n); } catch { /* storage blocked */ } }
// on Christmas: where the bases are is known after the first run, then their real weather decides which of them close
async function withActualWeather(res) {
  if (night.mode !== 'actual' || query('live') === '0') return res;
  const year = new Date(Date.now() + nowShift).getUTCFullYear(), w = await world.weather(res.bases, { year });
  if (!w?.places?.[0]?.hourly || world.st.error.weather) { actualNote = 'NO WEATHER DATA. STANDARD NIGHT'; return res; }
  sc.events.tonight.actual = closuresFrom(w.places, res.bases, year);
  actualNote = `ACTUAL WEATHER${w.saved ? `, SAVED ${Math.max(1, Math.round((Date.now() / 1000 - w.as_of) / 3600))} H AGO` : w.source === 'MET NORWAY' ? ', MET NORWAY' : ''}`;
  return engine('run', sc);
}
// the long studies are about any night, not this one, so they keep the standard seeds and their saved results stay valid
function studyScenario() {
  const s = structuredClone(sc); if (s.events?.tonight) { delete s.events.tonight.actual; delete s.events.tonight.storms_now; }
  if (night?.n && s.events.tonight.seed.value === night.n) setSeeds(s, standardSeeds);
  return s;
}
function renderSource() { $('ev-source').textContent = sc.events.tonight.actual ? actualNote : night.n && sc.events.tonight.seed.value === night.n ? `NIGHT ${night.n}` : actualNote || 'STANDARD NIGHT'; }
function startWorld() {
  if (query('live') === '0') { world.st.error = Object.fromEntries(['weather', 'traffic', 'hazards', 'space', 'rain', 'alerts'].map((k) => [k, 'OFF'])); return; }
  trafficLayer = createTrafficLayer(THREE, globe, inFront, 0x555555); trafficLayer.show(layerBox('airtraffic').checked);
  hazardLayer = createHazardLayer(THREE, globe, (h) => (COLOR ? { TS: 0xffff55, TC: 0xff5555, VA: 0xff5555 }[h] || 0x55ffff : /TS|TC/.test(h) ? 0xffff55 : 0x555555)); hazardLayer.show(layerBox('hazards').checked);
  auroraLayer = createAuroraLayer(THREE, globe, inFront, COLOR ? [0x00aa00, 0x55ff55] : [0x555555, 0xaaaaaa]); auroraLayer.show(layerBox('aurora').checked);
  if (world.st.rain) globe.setRain(world.st.rain.levels); // asked for before there was a globe
  world.start(); if (!world.st.weather) world.weather(E.bases);
  setInterval(() => { if (!document.hidden) plotTraffic(); if (page === 13 || page === 14) renderWorld(); renderWx(); }, 5000); askHome();
}
// ---- space weather: the aurora, the relay network under it, HF radio
let auroraLayer = null, net = null, netKey = '', spaceSaid = '';
function relays() {
  const S = world.st.space, T = E?.support?.tinsel; if (!S || !T) return null;
  const key = `${S.as_of}|${T.sites.length}|${T.sites[0]}`; if (key !== netKey) { netKey = key; net = relayNet(T, E.bases, S); } return net;
}
function plotSpace() { const a = world.st.space?.aurora; if (a && auroraLayer) { auroraLayer.set(a); globe.realAurora(); } }
function spaceLines(cols) {
  const S = world.st.space, n = relays(); if (!S || !n) return [];
  const h = hf(S.scales), z = `${new Date(S.as_of * 1000).toISOString().slice(11, 16)}Z`, row = (a, b, c, d) => `${a.padEnd(17)}${b.padStart(12)}  ${c.padEnd(cols < 54 ? 13 : 16)}${d.padStart(7)}`.slice(0, cols);
  return [S.aurora && row('RELAY NET', `${n.total - n.degraded}`, `OF ${n.total}`, z), S.scales && row('HF RADIO', h.day, `POLAR ${h.polar}`, z)].filter(Boolean);
}
// told once for each change, in the feed
function adviseSpace(t) {
  const S = world.st.space, n = relays(); if (!playing || !S || !n) return;
  const h = hf(S.scales), said = `${n.degraded > 0}|${n.short.length}|${h.day}|${h.polar}`; if (said === spaceSaid) return; spaceSaid = said;
  const tell = (text) => hud.note({ t, level: 'caution', kind: 'space', text, target: null });
  if (n.degraded) tell(`${n.degraded} RELAYS DEGRADED, AURORA${n.short.length ? `. ${n.short.length} BASE${n.short.length > 1 ? "S" : ""} SHORT` : ''}`);
  if (h.polar !== 'NORMAL') tell(`HF RADIO ${h.polar}, POLAR`); if (h.day !== 'NORMAL') tell(`HF RADIO ${h.day}, DAY SIDE`);
}
// ---- the teletype
let teletype = null, ttLast = null; const printed = new Set();
const ttPref = () => { try { return localStorage.getItem('osn.teletype') !== '0'; } catch { return true; } };
function runTeletype(t) {
  teletype ??= createTeletype({ box: $('teletype'), out: $('tt-out'), sound: speaker, calm: () => document.body.classList.contains('reduce-motion') }); if (teletype.on !== ttPref()) teletype.set(ttPref());
  const from = ttLast; ttLast = t; if (!playing || replay || from === null || t < from || t - from > 90) return; // a jump in time prints nothing
  for (const m of messages()) if (m.t >= from && m.t <= t && (m.prec === 'O' || m.ack) && !printed.has(m.key)) { printed.add(m.key); teletype.print(messageLines(m, E.time_base_utc, COLS)); }
}
function toggleTeletype() { const on = !ttPref(); try { localStorage.setItem('osn.teletype', on ? '1' : '0'); } catch { /* storage blocked */ } teletype?.set(on); $('b-teletype').setAttribute('aria-pressed', String(on)); return `TELETYPE ${on ? 'ON' : 'OFF'}`; }
// ---- the columns beside the globe
const deskHTML = (rows) => rows.map((x) => (x.cls ? `<span class="${x.cls}">${esc(x.text)}</span>` : esc(x.text))).join('\n');
let deskKey = '';
function renderDesk(t) {
  if (page !== 1 || innerWidth < 640) return; const a = $('desk-status'), b = $('desk-next'), w = deskCols(innerWidth / scale), rows = (el) => Math.max(3, Math.floor(el.clientHeight / 14));
  const h = homeR && { name: home.name, sky: homeSky().slice(10), t: homeR.t, left: homeR.t == null ? 'MISSED' : homeR.t > t ? `T-${clockDiff(homeR.t - t)}` : 'DELIVERED' };
  const left = deskHTML(counting(E, t) ? countdownRows(E, t, w, rows(a)) : statusRows(E, t, { st: fleetLayer.state, delivered: hud.ledger().deliveredBy(t), waiting: waiting(t).length, urgent: waiting(t).some((m) => m.alert), escorts, home: h }, w, rows(a)));
  const right = `<b>NEXT</b>\n${deskHTML(nextRows(E, t, { escorts, home: h, last: hud.ledger().tLast }, w, rows(b) - 1))}`, key = left + right; if (key === deskKey) return; deskKey = key; a.innerHTML = left; b.innerHTML = right;
}
// ---- links: any call sign, base, sector or track in the text
function openRef(ref) {
  if (!E || !fleetLayer) return; const t = simMin(); let sel = null, at = null;
  if (ref.kind === 'reindeer') { sel = { kind: 'reindeer', obj: { kind: 'reindeer' } }; const p = fleetLayer.state.reindeer; if (p) at = [...p]; }
  else if (ref.kind === 'hunter') { const p = fighters(t).find((f) => f.label === `H${pad2(ref.n)}`) || escorts[ref.n - 1]?.site; if (p) at = latLonDir(p); }
  else if (ref.kind === 'track') { const k = E.tracks.find((x) => x.name.toUpperCase() === ref.name); if (k) at = latLonDir(k); }
  else if (ref.kind === 'sector') { const x = E.sectors[ref.n - 1]; if (!x) return; const o = fleetLayer.jets.find((j) => j.kind === 'jet' && j.id === x.jet); if (o) sel = { kind: 'jet', obj: o }; at = [x.n0, x.n1].map((n) => latLonDir({ lat: routes.cols.lat[n], lon: routes.cols.lon[n] }))[t < x.t_end ? 0 : 1]; }
  else { sel = resolve(ref); if (sel) at = hud.posOf(hud.asTarget(sel), t) || (sel.obj.home != null ? latLonDir(E.bases[sel.obj.home]) : null); } // on the ground: its home base
  if (sel) { selected = sel; } if (!at && !sel) return;
  if (page === 11 && at) { const n = Math.hypot(...at); board.focus((Math.asin(at[1] / n) * 180) / Math.PI, (Math.atan2(-at[2], at[0]) * 180) / Math.PI); return; }
  if (page === 12 || page === 11) setPage(1); if (sel) showSelected(); if (at) hud.flyDir(at, 1.9);
}
// ---- the end of the night: the last delivery, everyone home, stand down
let endT = null, stoodDown = false;
function runEnding(t) {
  const from = endT; endT = t; if (!playing || replay || from === null || t <= from || t - from > 90) return;
  const last = hud.ledger().tLast; if (from < last && t >= last && page === 1) { hud.setCam('free'); hud.flyDir(globe.camera.position.clone().normalize().toArray(), 3.75); } // back out, to see them all come home
  if (!stoodDown && from < lastDown(E) && t >= lastDown(E)) standDown();
}
async function standDown() {
  stoodDown = true; if (!live) setPlaying(false); if (wall) { hud.note({ t: simMin(), level: 'info', kind: 'report', text: 'STAND DOWN', target: null }); return; }
  const L = hud.ledger(), lines = ['TOP SECRET NOFORN', '', ...standDownLines(E, { delivered: L.deliveredBy(Infinity), last: L.tLast })], out = $('sd-text'), b = $('b-sd'), quick = document.body.classList.contains('reduce-motion');
  cover('standdown', true); b.hidden = true; out.textContent = ''; speaker.bell(); let hurry = quick;
  const key = (e) => { if (e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); e.stopImmediatePropagation(); if (!['Enter', 'Escape', ' '].includes(e.key) || e.repeat) return; if (b.hidden) hurry = true; else done(); };
  const done = () => { removeEventListener('keydown', key, true); b.onclick = null; cover('standdown', false); setPage(15); };
  addEventListener('keydown', key, true); b.onclick = done;
  for (const l of lines) { out.textContent += `${l}\n`; if (!hurry) { if (l) speaker.head(); await new Promise((r) => setTimeout(r, l ? 220 : 90)); } }
  b.hidden = false; b.focus();
}
// ---- the watch: where it was left, and the briefing on return
let lastWatch = (() => { try { return JSON.parse(localStorage.getItem('osn.watch')); } catch { return null; } })(), hiddenAt = null;
const nightName = () => (night.n ? `NIGHT ${night.n}` : night.mode === 'actual' ? `CHRISTMAS ${new Date(Date.parse(E.time_base_utc)).getUTCFullYear()}` : 'STANDARD NIGHT');
function watchNow() {
  const w = world.st, t = simMin(), air = w.traffic ? world.aircraft().length : 0;
  return { at: Date.now(), night: nightName(), live: live || (liveWanted && liveNow() !== null), t, delivered: hud.ledger().deliveredBy(t), real: { storms: w.rain?.storms?.length ?? null, aircraft: air || null, below: w.weather ? w.weather.places.filter((p) => overLimit(p.now)).length : null, kp: w.space?.kp.at(-1)?.[1] ?? null } };
}
const onWatch = () => E && hud?.ledger() && query('boot') !== '0' && $('boot').hidden && $('auth').hidden && $('brief').hidden;
function saveWatch() { if (!onWatch()) return; lastWatch = watchNow(); try { localStorage.setItem('osn.watch', JSON.stringify(lastWatch)); } catch { /* storage blocked */ } }
setInterval(() => { if (!document.hidden) saveWatch(); }, 15000); addEventListener('pagehide', () => { if (!document.hidden) saveWatch(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { saveWatch(); hiddenAt = Date.now(); return; }
  if (live && onWatch() && hiddenAt && Date.now() - hiddenAt >= AWAY_MS) { followReal(liveNow() ?? simMs); showBrief(lastWatch, () => {}); } hiddenAt = null;
});
function showBrief(prev, then) {
  const el = $('brief'), draw = () => { const n = watchNow(); if (n.live && liveNow() !== null) { followReal(liveNow()); n.t = simMin(); n.delivered = hud.ledger().deliveredBy(n.t); }
    $('brief-text').textContent = ['TOP SECRET NOFORN', '', ...briefing(E, prev, n, { home: homeR && { name: home.name, t: homeR.t }, waiting: waiting(n.t).length })].join('\n'); };
  cover('brief', true); draw(); $('b-watch').focus(); const timer = setInterval(draw, 1000);
  const key = (e) => { if (e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); e.stopImmediatePropagation(); if (['Enter', 'Escape', ' '].includes(e.key) && !e.repeat) done(); };
  const done = () => { clearInterval(timer); removeEventListener('keydown', key, true); $('b-watch').onclick = null; cover('brief', false); saveWatch(); then(); };
  addEventListener('keydown', key, true); $('b-watch').onclick = done;
}
// ---- home, fighters, traffic advisories, radio, replay, wall display, morning report
let home = (() => { try { return JSON.parse(localStorage.getItem('osn.home')); } catch { return null; } })(), homeR = null, escorts = [], marks = null, replay = null, wall = null, reported = false;
const radio = createRadio({ bases: () => E?.bases || [] });
function setHome(p) { home = p; try { if (p) localStorage.setItem('osn.home', JSON.stringify(p)); else localStorage.removeItem('osn.home'); } catch { /* storage blocked */ } hud.setNight(E, fleetLayer); renderEvents(); renderTrack(); askHome(); renderHome(simMin()); }
function homeEvents() {
  escorts = planEscorts(E); reported = false; advised.clear(); spaceSaid = '';
  homeR = home && result ? trackPlace(home, { data, homes: result.homes, routes, E }) : null; if (!homeR) return [];
  const target = { kind: 'point', lat: home.lat, lon: home.lon }, name = home.name.toUpperCase();
  if (homeR.t == null) return [{ t: homeR.close, level: 'warning', kind: 'home', text: `HOME ${name} MISSED`, target }];
  return [{ t: homeR.t - 10, level: 'caution', kind: 'home', text: `HOME ${name}: ${homeR.who} 10 MIN OUT`, target }, { t: homeR.t, level: 'info', kind: 'home', text: `HOME ${name} DELIVERED, ${homeR.who}`, target }];
}
const clockDiff = (d) => { const x = Math.max(0, Math.floor(Math.abs(d) * 60)); return `${pad2(Math.floor(x / 3600))}:${pad2(Math.floor(x / 60) % 60)}:${pad2(x % 60)}`; };
function renderHome(t) {
  const el = $('home-line'); el.hidden = !homeR;
  if (homeR) el.textContent = `HOME ${home.name.toUpperCase().slice(0, 16)}  ${homeR.t == null ? 'MISSED' : homeR.t > t ? `${homeR.who}  T-${clockDiff(homeR.t - t)}` : `DELIVERED ${zulu(E.time_base_utc, homeR.t).slice(7)}`}${homeSky()}`;
  marks ??= createMarks(THREE, globe, inFront);
  marks.set(homeR && home, fighters(t));
}
const homeSky = () => { const f = homeR?.t != null && homeForecast(world.st.spot, Date.parse(E.time_base_utc) + homeR.t * 6e4); return f ? `\nFORECAST ${f}` : ''; };
const fighters = (t) => escorts.map((e) => { const p = escortAt(e, E.reindeer.points, t); return p && { ...p, lon: p.lon + 0.6, label: escortSign(e).replace('HUNTER ', 'H') }; }).filter(Boolean);
// one advisory for each tanker and aircraft; too fast a clock would only make false ones
const advised = new Set();
function advise(t) {
  if (!playing || speed > 1000 || !realTraffic.length) return;
  const P = fleetLayer.positions.tankers, air = fleetLayer.tankers.flatMap((k, i) => { const p = P.slice(i * 3, i * 3 + 3), n = Math.hypot(...p); if (n < 0.5) return []; return [{ id: k.id, lat: (Math.asin(p[1] / n) * 180) / Math.PI, lon: (Math.atan2(-p[2], p[0]) * 180) / Math.PI }]; });
  for (const h of nearTraffic(air, realTraffic)) { const key = `${h.id}|${h.x.a[0]}`; if (advised.has(key)) continue; advised.add(key); hud.note({ t, level: 'caution', kind: 'traffic', text: `TRAFFIC ${callSign.tanker(h.id)}, ${h.x.a[0] || 'CIVIL'} ${(h.km / 1.852).toFixed(0)} NM, ${Math.round(h.m / 30.48) * 100} FT`, target: { kind: 'tanker', id: h.id } }); }
}
function startReplay() {
  const a = Math.min(...E.sectors.map((x) => x.t_depart)), b = lastDown(E) + 1, ms = (m) => Date.parse(data.meta.time_base_utc) + m * 6e4;
  setPage(1); live = false; simMs = ms(a); setSpeed(b - a); replay = { end: b }; setPlaying(true); // b - a minutes in 60 seconds
}
function endReplay() { replay = null; setPlaying(false); setSpeed(val(sc, 'globe.default_speed')); standDown(); }
function startWall() {
  if (wall) return; const order = [1, 11, 13, 14, 12]; let k = 0; const was = page;
  con?.close(); document.body.classList.add('wall'); setPage(order[0]); document.documentElement.requestFullscreen?.().catch(() => {});
  let lock = null; navigator.wakeLock?.request('screen').then((l) => { lock = l; if (!wall) l.release(); }).catch(() => {});
  const timer = setInterval(() => { k = (k + 1) % order.length; setPage(order[k]); }, 20000), from = performance.now();
  const end = (e) => { if (performance.now() - from < 500) return; e.preventDefault(); e.stopPropagation(); clearInterval(timer); wall = null; for (const n of ['keydown', 'pointerdown']) removeEventListener(n, end, true); document.body.classList.remove('wall'); if (document.fullscreenElement) document.exitFullscreen(); lock?.release(); setPage(was); dispatchEvent(new Event('resize')); };
  wall = { timer }; for (const n of ['keydown', 'pointerdown']) addEventListener(n, end, true); dispatchEvent(new Event('resize'));
}
function renderReport(t) {
  const L = hud?.ledger(); if (!L) return;
  if (t >= L.tLast && !reported) { reported = true; if (playing && !replay) hud.note({ t, level: 'info', kind: 'report', text: 'MORNING REPORT READY', target: null }); }
  if (page !== 15) return;
  const txt = morningReport(E, t, { delivered: L.deliveredBy(t), last: L.tLast, escorts, home: homeR && { name: home.name, t: homeR.t, who: homeR.who } }).join('\n'); if ($('report').textContent !== txt) $('report').textContent = txt;
  const min = `${Math.floor(t / (speed >= 1000 ? 30 : 5))}|${E.spare_flights.length}|${!!coast}|${t >= L.tLast}`; if (min === mapKey || !routes) return; mapKey = min; // drawn again every few minutes of the night
  drawMap($('aftermap'), E, t, routes.cols, coast, ink); $('aftertext').textContent = mapLines(E, t, L.deliveredBy(t)).join('\n');
}
// flight level and speed beside the selected or followed aircraft
function block(tg) {
  const L = tg.kind === 'tanker' ? fleetLayer.tankers : fleetLayer.jets, id = tg.kind === 'spare' ? `S${tg.id + 1}` : tg.id, j = ['jet', 'spare', 'tanker'].includes(tg.kind) && L.find((x) => x.id === id && x.kind === tg.kind), t = simMin(), it = j && fleetLayer.current(j, t); if (!it) return null;
  if (tg.kind === 'jet' && fleetLayer.lostNow(tg.id, t)) return 'NO CONTACT';
  return dataBlock(it, t, tg.kind === 'tanker' ? val(sc, 'tankers.kc25.cruise_alt_m') : it.phase === 'refuel' ? val(sc, 'refuel.alt_m') : E.models?.[it.m ?? 0]?.alt_m ?? val(sc, 'fleet.sr72s.cruise_alt_m'), it.phase === 'refuel' ? val(sc, 'refuel.mach') : null);
}
setInterval(() => { if (!document.body.classList.contains('reduce-motion') || document.body.classList.contains('blank')) document.body.classList.toggle('blank'); }, 530); // one clock for everything that blinks
// ---- screens 16 to 18: one jet, one radar, the console printer
let sheetId = null, site = SITES[0], tornAt = -Infinity, sheetNo = 1, paperKey = '', searchRing = null;
function renderSheet(t) {
  if (page !== 16) return; const J = fleetLayer.jets.filter((j) => j.kind === 'jet'), j = J.find((x) => x.id === sheetId) || J.find((x) => fleetLayer.current(x, t)) || J[0]; sheetId = j.id;
  const txt = sheetLines(E, j, t, { status: brief(fleetLayer.current(j, t)), block: block({ kind: 'jet', id: j.id }), crew: val(sc, 'layers.crew.jet_crew'), delivered: (k, m) => hud.ledger().sectorDeliveredBy(k, m) }).join('\n'); if ($('sheet').textContent !== txt) $('sheet').textContent = txt;
}
function turnSheet(d) { const J = fleetLayer.jets.filter((j) => j.kind === 'jet'), i = J.findIndex((j) => j.id === sheetId); sheetId = J[(i + d + J.length) % J.length].id; renderSheet(simMin()); }
function renderRadarSite(t) {
  if (page !== 17) return; const P = fleetLayer.positions, out = [], ll = (a, k) => { const p = [a[k * 3], a[k * 3 + 1], a[k * 3 + 2]], r = Math.hypot(...p); return r > 0.5 && { lat: (Math.asin(p[1] / r) * 180) / Math.PI, lon: (Math.atan2(-p[2], p[0]) * 180) / Math.PI }; };
  const level = (tg) => { const m = /FL(\d+)/.exec(block(tg) || ''); return m ? m[1] * 30.48 : 0; };
  fleetLayer.jets.forEach((j, k) => { const q = ll(P.jets, k); if (q) { const tg = { kind: j.kind, id: j.kind === 'spare' ? Number(String(j.id).slice(1)) - 1 : j.id }; out.push({ ...q, kind: j.kind, alt: level(tg), name: j.kind === 'jet' ? callSign.jet(j.id) : callSign.spare(E, tg.id) }); } });
  fleetLayer.tankers.forEach((j, k) => { const q = ll(P.tankers, k); if (q) out.push({ ...q, kind: 'tanker', alt: level({ kind: 'tanker', id: j.id }), name: callSign.tanker(j.id) }); });
  if (layerBox('airtraffic').checked) for (const x of realTraffic) out.push({ lat: x.lat, lon: x.lon, kind: 'civil', alt: x.a[3] || 0, name: x.a[0] || 'NO CALL SIGN' });
  const list = tracksSeen(site, out); drawScope($('scope'), site, list, coast, ink, document.body.classList.contains('reduce-motion') ? null : (performance.now() / 12000 * 360) % 360);
  const n = list.filter((x) => x.kind === 'civil').length, s = [`${site.name}  ${pos1(site)}  ${list.length - n} OURS, ${n} CIVIL`, '', ...rowsOf(list, 14)].join('\n'); if ($('scope-text').textContent !== s) $('scope-text').textContent = s;
}
function pickSite(s) { site = s; document.querySelectorAll('#sites button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.site === s.name))); if (E) renderRadarSite(simMin()); }
function paperLines(t) { if (tornAt > t) tornAt = -Infinity; return paper.sheet(E.time_base_utc, hud.feed(), tornAt, t); }
function renderPaper(t) {
  if (page !== 18 || !hud?.ledger()) return; const L = paperLines(t), key = `${sheetNo}|${L.length}|${L.at(-1)}`; if (key === paperKey) return; paperKey = key;
  $('paper').textContent = [`SHEET ${sheetNo}   ${L.length} LINES`, '- '.repeat(27), ...L.slice(-200).reverse().map((l) => l.slice(7))].join('\n');
}
function tear() {
  const t = simMin(), L = paperLines(t); if (!L.length) return 'NOTHING ON THE SHEET'; const a = document.createElement('a'), u = URL.createObjectURL(new Blob([paper.file(E.time_base_utc, L, sheetNo, tornAt, t)], { type: 'text/plain' }));
  a.href = u; a.download = `norad-log-${dtg(E.time_base_utc, t).replace(/ /g, '-').toLowerCase()}-sheet-${sheetNo}.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); tornAt = t; const n = sheetNo++; paperKey = ''; renderPaper(t); return `SHEET ${n} SAVED, ${L.length} LINES`;
}
function telephone(code) {
  const i = E.bases.findIndex((b) => b.code === code); if (i < 0) return `${code}: NO SUCH NUMBER`; const w = world.at(code); speaker.ring();
  return answer(E, i, simMin(), { wx: w ? plain(wxLine(w.now)).toString().toUpperCase() : null });
}
function initScreens() {
  $('sites').innerHTML = SITES.map((s) => `<button data-site="${s.name}">${s.name}</button>`).join(''); $('sites').addEventListener('click', (e) => { const s = SITES.find((x) => x.name === e.target.dataset.site); if (s) pickSite(s); }); pickSite(site);
  $('sheet-prev').addEventListener('click', () => turnSheet(-1)); $('sheet-next').addEventListener('click', () => turnSheet(1)); $('sheet-go').addEventListener('click', () => { const obj = fleetLayer.jets.find((j) => j.kind === 'jet' && j.id === sheetId); selected = { kind: 'jet', obj }; setPage(1); showSelected(); const p = hud.posOf({ kind: 'jet', id: sheetId }, simMin()); if (p) hud.flyDir([...p], 1.9); });
  $('wx-print').addEventListener('click', () => print()); $('wx-board').addEventListener('click', flyRow); $('b-tear').addEventListener('click', tear); $('cell-info').addEventListener('click', (e) => { const b = e.target.closest('[data-sheet]'); if (b) { sheetId = Number(b.dataset.sheet); setPage(16); renderSheet(simMin()); } });
  addEventListener('keydown', (e) => { if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return; if (e.metaKey || e.ctrlKey || e.altKey || !$('auth').hidden) return; if (e.code === 'KeyR') setPage(page === 17 ? 1 : 17); if (e.code === 'KeyL') setPage(page === 18 ? 1 : 18); });
}
let mapKey = '', coast = null; const room = createRoom();
function toggleRoom() { room.set(!room.on); $('b-room').setAttribute('aria-pressed', String(room.on)); return `ROOM SOUND ${room.on ? 'ON' : 'OFF'}`; }
function printMap() { document.body.classList.add('print-map'); print(); document.body.classList.remove('print-map'); }
// after the codes the last hour runs at 100X, then the usual speed; choosing another speed ends that
let held = null;
function startCountdown() { const T = launchT(E), t = simMin(); if (query('speed') || query('t') || t >= T - 1) return; if (t < T - HOUR) simMs += (T - HOUR - t) * 60e3; held = speed; setSpeed(100); held = val(sc, 'globe.default_speed'); }
function endCountdown(t) { if (held !== null && t >= launchT(E)) { const s = held; held = null; if (speed === 100) setSpeed(s); speaker.bell(); } }
function plotTraffic() { realTraffic = world.aircraft(); trafficLayer?.set(realTraffic); }
function plotHazards() { hazardLayer?.set(world.hazards(), (world.st.alerts?.alerts || []).filter((x) => x.type === 'TC')); }
let worldShown = '';
function renderWorld() {
  if (pressing()) return; const el = $(page === 14 ? 'air' : 'world'), d = globe.camera.position.clone().normalize(), ax = [0, 90].map((o) => latLonToXYZ(0, o, 1)), dot = (q) => d.x * q[0] + d.z * q[2];
  const h = page === 14 ? airHTML(world, E?.bases || [], realTraffic, { lat: (Math.asin(d.y) * 180) / Math.PI, lon: (Math.atan2(dot(ax[1]), dot(ax[0])) * 180) / Math.PI }) : weatherHTML(world, E?.bases || [], Date.now(), relays());
  if (worldShown !== h || !el.innerHTML) { worldShown = h; el.innerHTML = h; } headline();
}
// ---- the weather brief (screen 19), the base board (screen 20), wind at the jets' height, the forecast at home
let briefSaid = false, homeAsked = '', windLayer = null, windAt = null, wxShown = '';
function renderWx() {
  if (page !== 19 && page !== 20 || !E || pressing()) return; const base = Date.parse(E.time_base_utc), B = E.bases;
  const h = page === 19 ? briefLines(world, B, { night: { t0: base + launchT(E) * 6e4, t1: base + lastDown(E) * 6e4 }, nowMs: Date.now(), actual: !!sc.events.tonight.actual }).join('\n')
    : table('Bases now', ['BASE', 'STATE', 'CEIL FT', 'VIS KM', 'WIND KT', 'SKY', 'IN 6 H'], boardRows(world, B, Date.now()).map(({ b, n, now, next }) => ({ at: b, cls: CLS[now], c: [b.code, now, ceilText(n), visText(n.visibility), `${String(Math.round(n.wind_direction_10m)).padStart(3, '0')}/${String(Math.round(n.wind_speed_10m)).padStart(2, '0')}G${String(Math.round(n.wind_gusts_10m)).padStart(2, '0')}`, wmo(n.weather_code), next] })), world.st.weather ? sourceText(world.st.weather) : world.st.error.weather || 'WAITING');
  if (wxShown !== `${page}${h}`) { wxShown = `${page}${h}`; if (page === 19) $('wx-brief').textContent = h; else $('wx-board').innerHTML = h; } headline();
}
function onWeather() {
  askHome(); renderWx(); if (briefSaid || !E || !hud?.ledger() || !world.st.weather || simMin() >= launchT(E)) return; briefSaid = true;
  hud.note({ t: simMin(), level: 'info', kind: 'report', text: 'WEATHER BRIEF READY. SCREEN 19', target: null });
}
// home is asked for again whenever the weather at the bases is new, so at most every 15 minutes
function askHome() {
  if (query('live') === '0' || !home) { world.st.spot = null; homeAsked = ''; return; } const key = `${home.lat}|${home.lon}|${world.st.weather?.as_of}`; if (key === homeAsked) return;
  if (!homeAsked.startsWith(`${home.lat}|${home.lon}|`)) world.st.spot = null; homeAsked = key; world.spot(home);
}
async function showWinds(on) {
  if (on && !windAt) { windAt = windSampler(await getJSON('./data/winds.json')); windLayer = createWinds(globe, windAt, COLOR ? 0x55ffff : 0xffffff); windLayer.set(simMin()); }
  windLayer?.show(layerBox('winds').checked); board?.draw(true);
}
// a line in these tables: go to that place or aircraft
function flyRow(e) {
  const tr = e.target.closest('tr[data-fly], tr[data-ac]'); if (!tr) return;
  if (tr.dataset.ac) { const x = realTraffic.find((o) => `${o.a[0]}|${o.a[6]}` === tr.dataset.ac); if (!x) return; selected = { kind: 'traffic', obj: x }; lastPick = null; showSelected(); hud.flyDir(latLonDir(x), 1.7); return; }
  const [lat, lon] = tr.dataset.fly.split(',').map(Number); hud.flyDir(latLonDir({ lat, lon }), 2.2);
}
function showTraffic({ a }) {
  const now = world.aircraft().find((x) => x.a[0] === a[0] && x.a[6] === a[6]) || { a, lat: a[1], lon: a[2] };
  return card(esc(a[0] || 'NO CALL SIGN'), 'CIVIL TRAFFIC, ACTUAL', [['REGISTRY', esc(a[6].toUpperCase())], ['POS', pos1(now)], ['ALT', `${fmtBig(now.a[3] / 0.3048)} FT`], ['SPEED', `${Math.round(now.a[4] / 0.514444)} KT`], ['TRACK', String(now.a[5]).padStart(3, '0')], ['REPORTED', `${new Date(now.a[7] * 1000).toISOString().slice(11, 16)}Z`]]);
}
const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---- 24-25 December: the clock follows the real one, until someone moves, stops or speeds it up. LIVE goes back to it.
// ?now=2026-12-25T01:00Z pretends that the page was opened at that moment.
let live = false, liveWanted = false;
const nowShift = (() => { const v = Date.parse(new URLSearchParams(location.search).get('now')); return v ? v - Date.now() : 0; })();
function liveNow() {
  const d = new Date(Date.now() + nowShift), base = Date.parse(data.meta.time_base_utc);
  return realTime(+d, base, t0, t1, `${d.getMonth() + 1}-${d.getDate()}`);
}
function followReal(ms) {
  if (ms >= t1) { t1 = Date.parse(data.meta.time_base_utc) + 60 * 3600e3; $('t-slider').max = Math.round((t1 - t0) / 60e3); } // to the end of 25 December everywhere
  if (ms < t0) { t0 = Date.parse(data.meta.time_base_utc) - 14 * 3600e3; $('t-slider').max = Math.round((t1 - t0) / 60e3); } // 24 December starts first in Kiritimati
  simMs = ms;
}
function goLive() {
  const ms = liveNow(); if (ms === null) return false;
  followReal(ms); setSpeed(1); setPlaying(true); live = true; tick(); return true;
}
function setSpeed(v) { if (v !== 1) live = false; replay = null; speed = v; $('speeds').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === v))); }
function setPlaying(on) {
  if (!on) { live = false; if (replay) { replay = null; setSpeed(val(sc, 'globe.default_speed')); } }
  if (on && simMs >= t1) simMs = t0;
  playing = on;
  $('play').textContent = on ? '║' : '►'; // code page 437 glyphs
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  if (hud && data) hud.clockOnly(simMin()); // LIVE goes away at once
}

let lastPanel = 0;
function tick() {
  const sub = globe.setTime(simMs);
  $('t-slider').value = Math.round((simMs - t0) / 60e3);
  // panel numbers at most 10x a second
  const tMin = simMin();
  hud?.clockOnly(tMin);
  if (!routeLayer || !fleetLayer || !result) return; // engine still running its first night
  hud?.update(tMin);
  routeLayer.update(tMin);
  const rs = fleetLayer.update(tMin); (searchRing ??= createSearch(globe.scene))(fleetLayer.search(tMin)); windLayer?.set(tMin);
  const ss = supportLayer ? supportLayer.update(tMin) : null;
  const now = performance.now();
  if (now - lastPanel < 100 || pressing()) return;
  lastPanel = now;
  board?.tick(); renderTraffic();
  renderEventsNow(tMin); renderTrackNow(tMin); headline(); markClosed(tMin); renderHome(tMin); advise(tMin); adviseSpace(tMin); renderReport(tMin); runTeletype(tMin); markUrgent(tMin); renderSheet(tMin); renderRadarSite(tMin); renderPaper(tMin); endCountdown(tMin); renderDesk(tMin); runEnding(tMin);
  if (replay && tMin >= replay.end) endReplay();
  renderRoutesNow(tMin, rs);
  renderDashboardNow(tMin);
  if (ss && $('d-support')) { $('d-support').textContent = ss.e25 + ss.rq24; $('d-support-sub').textContent = `${ss.e25} E-25, ${ss.rq24} RQ-24`; }
  if (selected && !$('cell-info').hidden) showSelected();
  let openHomes = 0, openZones = 0, doneHomes = 0;
  const offs = new Set();
  data.meta.zones.forEach((z, i) => {
    if (!i || !(result.zone[i] > 0)) return;
    if (tMin >= z.start && tMin < z.end) { openHomes += result.zone[i]; openZones++; offs.add(z.off_start); }
    else if (tMin >= z.end) doneHomes += result.zone[i];
  });
  $('n-open').textContent = fmtBig(openHomes);
  $('n-open-sub').textContent = `${openZones} zones · ${offs.size} UTC offsets`;
  $('n-closed').textContent = fmtBig(doneHomes);
  $('n-closed-sub').textContent = `${((100 * doneHomes) / result.total).toFixed(1)}% of homes`;
  const ns = sub.lat >= 0 ? 'N' : 'S', ew = sub.lon >= 0 ? 'E' : 'W';
  $('n-sun').textContent = `${Math.abs(sub.lat).toFixed(1)}°${ns} ${Math.abs(sub.lon).toFixed(1)}°${ew}`;
  const mid = midnightLongitudes(tMin);
  $('n-mid').textContent = mid;
  if (!$('cell-info').hidden && lastPick) showCell(lastPick);
  moveNowMarker(tMin);
}

const simMin = () => (simMs - Date.parse(data.meta.time_base_utc)) / 60e3;

// which offsets are at local midnight now (the band's position, in words)
function midnightLongitudes(tMin) {
  const offs = [...new Set(data.meta.zones.slice(1).map((z) => z.off_start))];
  let best = null, bestD = Infinity;
  for (const o of offs) {
    const lm = (((tMin + o) % 1440) + 1440) % 1440;
    const dd = Math.min(lm, 1440 - lm);
    if (dd < bestD) { bestD = dd; best = o; }
  }
  return `${fmtOffset(best)}`;
}

const pad2 = (n) => String(n).padStart(2, '0');

function drawHeat() {
  const { n_rows, n_cols } = data.meta;
  const ctx = heatCanvas.getContext('2d');
  const img = ctx.createImageData(n_cols, n_rows);
  let max = 0;
  for (const v of result.cell) if (v > max) max = v;
  const lmax = Math.log10(Math.max(10, max));
  for (let i = 0; i < result.cell.length; i++) {
    const v = result.cell[i];
    if (!(v > 0)) continue; // transparent where nobody is visited
    const rgb = levelRGB[v >= 1 ? levelOf(Math.log10(v) / lmax) : 0];
    const o = i * 4;
    img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2]; img.data[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  globe.heatUpdated();

  $('legend-ramp').innerHTML = LEVELS.map((c, i) => `<span style="background:${c}${i ? '' : ';color:#fff'}">${axisLabel(10 ** ((lmax * i) / LEVELS.length)).replace(' ', '')}</span>`).join('');
}

let lastPick = null;
function showCell(pick) {
  lastPick = pick;
  const { n_rows, n_cols, grid_deg, countries, zones } = data.meta;
  const col = Math.min(n_cols - 1, Math.floor(((pick.lon + 180) / 360) * n_cols));
  const row = Math.min(n_rows - 1, Math.floor(((90 - pick.lat) / 180) * n_rows));
  const lat = 90 - (row + 0.5) * grid_deg, lon = -180 + (col + 0.5) * grid_deg;
  const { cols } = data;
  if (!pick.parts) {
    pick.parts = [];
    for (let i = 0; i < data.meta.count; i++) if (cols.cell_row[i] === row && cols.cell_col[i] === col) pick.parts.push(i);
  }
  const parts = pick.parts;
  const off = tzGrid.data[row * n_cols + col];
  const tMin = (simMs - Date.parse(data.meta.time_base_utc)) / 60e3;
  const lc = localClock(tMin, off);
  const el = $('cell-info');
  el.hidden = false;
  const rows = [];
  if (!parts.length) rows.push(['HOMES', 'NONE']);
  else {
    let pop = 0, kids = 0, homes = 0; const tzs = new Set(), cts = new Set();
    for (const i of parts) { pop += cols.pop[i]; kids += cols.children[i]; homes += result.homes[i]; tzs.add(cols.tz[i]); cts.add(cols.ctry[i]); }
    rows.push(['AREA', [...cts].map((c) => countries[c].name).join(', ').toUpperCase()], ['HOMES', fmtBig(homes)], ['CHILDREN', fmtBig(kids)], ['PEOPLE', fmtBig(pop)]);
    for (const z of tzs) { const zi = zones[z]; rows.push(['WINDOW', `${span(zi.start, zi.end)} ${tMin < zi.start ? 'PENDING' : tMin < zi.end ? '<b>OPEN</b>' : 'CLOSED'}`]); }
  }
  el.innerHTML = card(`${Math.abs(lat).toFixed(2)}${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}${lon >= 0 ? 'E' : 'W'}`, '', [...rows, world.st.rain && ['RAIN', RAIN[world.rainAt(lat, lon)]], ...world.hazards().filter((h) => inRing(h.ring, lon, lat)).slice(0, 3).map((h) => ['HAZARD', `${esc(hazardName(h.hazard))}${h.top_ft ? ` TO FL${Math.round(h.top_ft / 100)}` : ''}`]), ['LOCAL', `${lc.text} (${fmtOffset(off)})`]]);
}

function utcLabel(min) {
  const d = new Date(Date.parse(data.meta.time_base_utc) + min * 60000);
  return `${d.getUTCDate()} DEC ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}Z`;
}

// ---------------- panel
function renderTiles() {
  const s = data.summary, w = s.window;
  $('t-homes').textContent = fmtBig(result.total);
  $('t-homes-sub').textContent = `default ${fmtBig(s.homes_to_visit)}`;
  $('t-kids').textContent = fmtBig(s.children_under_18);
  $('t-kids-sub').textContent = `${(100 * s.children_under_18 / s.population).toFixed(1)}% of people`;
  $('t-window').textContent = `${w.hours_populated.toFixed(0)} h`;
  $('t-window-sub').textContent = `${utcLabel(w.start_min)} to ${utcLabel(w.end_min)}`;
  $('t-pop').textContent = fmtBig(s.population);
  $('t-pop-sub').textContent = `${s.cells_with_people.toLocaleString('en-US')} cells`;
}

function offsetRows() {
  const m = new Map();
  data.meta.zones.forEach((z, i) => {
    if (i === 0 || result.zone[i] <= 0) return;
    m.set(z.off_start, (m.get(z.off_start) || 0) + result.zone[i]);
  });
  return [...m.entries()].sort((a, b) => b[0] - a[0]).map(([off, homes]) => ({ off, homes }));
}

function renderOffsetChart() {
  const rows = offsetRows();
  const W = 360, H = 170, padL = 48, padB = 22, padT = 8;
  const max = Math.max(...rows.map((r) => r.homes));
  const nice = niceMax(max);
  const bw = (W - padL) / rows.length;
  const y = (v) => padT + (H - padT - padB) * (1 - v / nice);
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;
  svg += '<g class="grid">';
  for (let k = 0; k <= 4; k++) {
    const v = (nice * k) / 4;
    svg += `<line x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/>`;
  }
  svg += '</g><g class="axis">';
  for (let k = 0; k <= 4; k++) {
    const v = (nice * k) / 4;
    svg += `<text x="${padL - 4}" y="${y(v) + 5}" text-anchor="end">${k ? axisLabel(v) : 0}</text>`;
  }
  rows.forEach((r, i) => {
    if (r.off % 240 === 0) {
      svg += `<text x="${padL + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${r.off / 60 > 0 ? '+' : ''}${r.off / 60}</text>`;
    }
  });
  svg += '</g>';
  rows.forEach((r, i) => {
    const x = padL + i * bw + 1, w = Math.max(1, bw - 2), top = y(r.homes), h = y(0) - top;
    svg += `<rect class="bar" x="${x}" y="${top}" width="${w}" height="${h}" fill="${BAR}"/>`;
    svg += `<rect data-i="${i}" x="${padL + i * bw}" y="${padT}" width="${bw}" height="${H - padT - padB}" fill="transparent"/>`;
  });
  svg += '</svg>';
  const el = $('offset-chart');
  el.innerHTML = svg; pixelate(el);
  const tip = $('tooltip');
  el.querySelectorAll('[data-i]').forEach((n) => {
    n.addEventListener('mousemove', (e) => {
      const r = rows[n.dataset.i];
      tip.hidden = false;
      tip.innerHTML = `<b>${fmtOffset(r.off)}</b><br>${fmtBig(r.homes)} homes<br>window opens ${utcLabel(hhmmToMin(val(sc, 'delivery_window.local_start')) - r.off)}`;
      placeTip(tip, e);
    });
    n.addEventListener('mouseleave', () => { tip.hidden = true; });
  });
  $('offset-table').innerHTML = `<table><thead><tr><th>UTC offset</th><th>Homes</th><th>Share</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td>${fmtOffset(r.off)}</td><td>${fmtBig(r.homes)}</td><td>${((100 * r.homes) / result.total).toFixed(2)}%</td></tr>`)
    .join('')}</tbody></table>`;
}

function niceMax(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

function renderTopCountries() {
  const { countries } = data.meta, { cols } = data;
  const homesBy = new Float64Array(countries.length);
  for (let i = 0; i < data.meta.count; i++) homesBy[cols.ctry[i]] += result.homes[i];
  const idx = [...homesBy.keys()].sort((a, b) => homesBy[b] - homesBy[a]).slice(0, 15);
  $('top-countries').innerHTML = `<table><thead><tr><th>Country</th><th>Under 18</th><th>Visit share</th><th>Kids/home</th><th>Homes</th></tr></thead><tbody>${idx
    .map((i) => {
      const c = countries[i];
      const share = visitShare(c, sc);
      return `<tr><td>${c.name}</td><td>${(100 * c.child_share).toFixed(0)}%</td><td>${(100 * share).toFixed(0)}%</td><td>${kidsPerHome(c, sc)}</td><td>${fmtBig(homesBy[i])}</td></tr>`;
    }).join('')}</tbody></table>`;
}

function renderHandChecks() {
  const h = [...data.summary.hand_checks, ...routes3.info.hand_checks, ...fleetHandChecks(), ...realismHandChecks(), ...supportHandChecks(), ...(E.logistics ? logisticsHandChecks(E, sc, val, fmtBig) : [])];
  $('hand-checks').innerHTML = `<table><thead><tr><th>Quantity</th><th>Hand</th><th>Sim</th><th>Diff</th></tr></thead><tbody>${h.map((x) => `<tr><td>${x.name}</td><td>${x.hand_text}</td><td>${x.sim_text}</td><td>${x.diff_pct.toFixed(1)}%</td></tr>`).join('')}</tbody></table>`;
}

function renderChecks() {
  const dw = sc.delivery_window;
  const s = hhmmToMin(dw.local_start.value), e = hhmmToMin(dw.local_end.value);
  const expected = e <= s ? e + 1440 - s : e - s;
  const res = checkStage1(data, result, expected);
  const s1 = data.summary;
  const items = [
    [res.ok, res.ok ? 'Homes counted once' : res.issues.join('; ')],
    [s1.unassigned_country_population / s1.population < 0.001,
      `Population without a country: ${(100 * s1.unassigned_country_population / s1.population).toFixed(3)}%`],
    [s1.dst_changes_inside_window.length === 0,
      s1.dst_changes_inside_window.length ? `DST changes: ${s1.dst_changes_inside_window.join(', ')}` : 'DST changes: 0'],
    ...routeChecks(),
    ...fleetChecks(),
    ...supportChecks(),
    ...logisticsChecks(E, mc),
  ];
  $('checks').innerHTML = items.map(([ok, txt]) => {
    const [cls, icon, label] = ok === 'warn' ? ['warn', '!', 'warning'] : ok ? ['ok', '√', 'pass'] : ['fail', 'X', 'fail'];
    return `<div class="check ${cls}"><span class="icon" aria-label="${label}">${icon}</span><span>${txt}</span></div>`;
  }).join('');
}

main().catch((err) => { if (booting) $('boot').hidden = true; $('loading').textContent = `Failed to load: ${err.message}`; console.error(err); });

// short axis labels: 25 M, 100 M, 1.5 B
function axisLabel(v) {
  if (v >= 1e9) return `${+(v / 1e9).toFixed(1)} B`;
  if (v >= 1e6) return `${+(v / 1e6).toFixed(1)} M`;
  if (v >= 1e3) return `${+(v / 1e3).toFixed(0)} k`;
  return String(Math.round(v));
}


// ---------------- Stage 3: routes and fleet
function fmtKm(km) { return `${fmtBig(km)} km (${fmtBig(km / 1.609344)} mi)`; }

function routeChecks() {
  const c = routes3.info.checks, total = fleetLayer.deliveredBy(Infinity), missed = fleetLayer.missedHomes(), lastEnd = Math.max(...routes3.info.groups.map((g) => g.end));
  return [
    [c.every_cluster_visited_once && c.every_record_in_a_cluster, `Clusters visited once: ${routes3.info.clusters.toLocaleString('en-US')}`],
    [Math.abs(total + missed - result.total) / result.total < 1e-4, `Homes delivered + missed: ${fmtBig(total + missed)} of ${fmtBig(result.total)}`],
    [E.checks.visits_outside_window === 0 && fleetLayer.deliveredBy(lastEnd) >= total * (1 - 1e-6), `Outside window: ${E.checks.visits_outside_window}`],
    [missed === 0, `Homes missed: ${fmtBig(missed)}, failures ${E.totals.failures}`],
    [c.max_sector_km <= c.sector_cap_km + 1e-6, `Longest sector: ${fmtBig(c.max_sector_km)} of ${fmtBig(c.sector_cap_km)} km`],
    ['warn', `Tight turns: ${(100 * E.turn_check.share).toFixed(0)}%${E.turn_check.priced ? `, +${fmtBig(E.turn_check.extra_km)} km flown` : ', not priced'}`],
  ];
}

function renderRoutes() {
  const r = routes3.info, e = r.estimates;
  $('r-fleet').textContent = r.fleet_dedicated;
  $('r-fleet-sub').textContent = `${r.fleet_reuse} reused`;
  $('r-km').textContent = `${(r.route_km / 1e6).toFixed(2)} M km`;
  $('r-km-sub').textContent = `${fmtBig(r.route_km / 1.609344)} mi · ${r.jet_hours.toFixed(0)} jet-hours`;
  $('r-compare').innerHTML = `<table><thead><tr><th>Route</th><th>Length</th><th>vs even</th></tr></thead><tbody>
    <tr><td>Every roof, even</td><td>${fmtKm(e.even_km)}</td><td>1×</td></tr>
    <tr><td>Every roof, actual</td><td>${fmtKm(e.rooftop_real_km)}</td><td>${(e.rooftop_real_km / e.even_km).toFixed(2)}×</td></tr>
    <tr><td>Jets</td><td>${fmtKm(r.route_km)}</td><td>${(r.route_km / e.even_km).toFixed(3)}×</td></tr>
  </tbody></table>`;
  $('r-fleet-detail').innerHTML = `<table><tbody>
    <tr><td>One jet per sector</td><td>${r.fleet_dedicated}</td></tr>
    <tr><td>Reused</td><td>${r.fleet_reuse}</td></tr>
    <tr><td>Floor</td><td>${r.fleet_fluid}</td></tr>
  </tbody></table>`;
  $('r-sens').innerHTML = `<table><thead><tr><th>Cluster size</th><th>Clusters</th><th>Route</th><th>Jets</th><th>Reuse</th></tr></thead><tbody>${r.sensitivity
    .map((x) => `<tr${x.cluster_deg === r.cluster_deg ? ' class="current"' : ''}><td>${x.cluster_deg}° (~${Math.round(x.cluster_deg * 111)} km)</td><td>${fmtBig(x.clusters)}</td><td>${(x.route_km / 1e6).toFixed(2)} M km</td><td>${x.fleet_dedicated}</td><td>${x.fleet_reuse}</td></tr>`)
    .join('')}</tbody></table>`;
  $('r-groups').innerHTML = `<table><thead><tr><th>Offset</th><th>Clusters</th><th>Nearest-neighbor</th><th>2-opt</th><th>Jets</th></tr></thead><tbody>${r.groups
    .map((g) => `<tr><td>${fmtOffset(g.off)}</td><td>${g.clusters.toLocaleString('en-US')}</td><td>${g.nn_length_km ? fmtBig(g.nn_length_km) : '—'}</td><td>${fmtBig(g.length_km)}</td><td>${g.jets}</td></tr>`)
    .join('')}</tbody></table>`;
  renderJetChart();
}

function renderRoutesNow(tMin, rs) {
  const delivered = fleetLayer.deliveredBy(tMin);
  const rate = (fleetLayer.deliveredBy(tMin + 5) - fleetLayer.deliveredBy(tMin - 5)) / 600;
  $('d-homes').textContent = fmtBig(delivered);
  $('d-homes-sub').textContent = `${((100 * delivered) / result.total).toFixed(1)}% of ${fmtBig(result.total)}`;
  $('d-rate').textContent = fmtBig(rate);
  $('d-jets').textContent = rs.deliver + rs.quiet + rs.refuel + rs.transit + rs.spare;
  $('d-jets-sub').textContent = `${rs.deliver + rs.quiet + rs.spare} delivering${rs.quiet ? ` (${rs.quiet} boom-free)` : ''} · ${rs.refuel} refueling · ${rs.transit} in transit`;
  $('d-tankers').textContent = rs.tAir;
  $('d-tankers-sub').textContent = `${rs.tStation} on station`;
  $('d-fuel').textContent = t_(fleetLayer.transferredBy(tMin));
}

// a click card: name and type, then one short line per fact. Rows without a value are left out.
const CARD_CLOSE = '<button class="close" aria-label="Close" data-close>X</button>';
const card = (name, type, rows) => `<b>${name}</b>${type ? ` ${type}` : ''}${CARD_CLOSE}<br>${rows.filter((r) => r && r[1] !== '' && r[1] != null).map(([k, v]) => `<span class="k">${k}</span> ${v}`).join('<br>')}`;
const pos1 = (o) => `${Math.abs(o.lat).toFixed(1)}${o.lat >= 0 ? 'N' : 'S'} ${Math.abs(o.lon).toFixed(1)}${o.lon >= 0 ? 'E' : 'W'}`;
const span = (a, b) => `${zulu(E.time_base_utc, a).slice(7)}-${zulu(E.time_base_utc, b).slice(7)}`;
const tons = (kg) => `${(kg / 1000).toFixed(1)} T`;
// the flight phases of fleet.js in radio shorthand
const brief = (it) => (it ? it.label
  .replace(/^delivering, boom-free at (Mach.*)/, 'DELIVERING, $1').replace(/^take-off from (.*)/, 'DEPARTED $1').replace(/^changing to (Mach \S+) at (.*)/, 'TO $1, $2')
  .replace(/^out of the mission, returning to (.*)/, 'ABORTED, RTB $1').replace(/^diverting to (\S+), .*/, 'DIVERTING $1')
  .replace(/^(spare )?returning to (.*)/, 'RTB $2').replace(/^refueling to get home/, 'REFUELING, THEN RTB').replace(/^refueling at track (.*)/, 'REFUELING, TRACK $1')
  .replace(/^repositioning (.*)/, 'FERRY $1').replace(/^spare from \S+ for (sector.*)/, 'EN ROUTE, $1').replace(/^spare covering (.*)/, 'DELIVERING, $1').replace(/^outbound to (.*)/, 'OUTBOUND, $1') : 'ON GROUND').toUpperCase();
// closing a card also lets go of what it was about: its marker and its radar go too
function closeCard() { $('cell-info').hidden = true; selected = null; lastPick = null; }
function showSelected() {
  lastPick = null;
  const { kind, obj } = selected, t = simMin(), el = $('cell-info'), B = E.bases;
  el.hidden = false;
  if (kind === 'spare') { el.innerHTML = showSpare(obj, t); return; }
  if (kind === 'traffic') { el.innerHTML = showTraffic(obj); return; }
  if (['e25', 'rq24', 'tinsel', 'hh28'].includes(kind)) { el.innerHTML = showSupport(kind, obj, t); return; }
  if (kind === 'reindeer') { el.innerHTML = card('SLEIGH 01', 'CEREMONIAL', [['STATUS', 'AIRBORNE'], ['TEAM', `${E.reindeer.team} REINDEER`], ['ROUTE', `${fmtBig(E.reindeer.km)} KM`]]); return; }
  if (kind === 'jet') {
    const st = fleetLayer.jetStatus(obj, t), s = st.it?.s;
    el.innerHTML = card(callSign.jet(obj.id), 'SR-72S', [['STATUS', fleetLayer.lostNow(obj.id, t) ? `<span class="lvl-caution">NO CONTACT ${Math.floor(t - fleetLayer.lostNow(obj.id, t).t0)} MIN</span>` : brief(st.it)],
      s && ['SECTOR', `${s.id + 1} (${fmtOffset(s.off)})`], s && ['WINDOW', span(s.t_start, s.t_end)], s && ['ROUTE', `${fmtBig(s.length_km)} KM`], s && ['REFUEL', `${s.refuels + (s.post ? 1 : 0)}`],
      s && ['LEG', `${B[s.base_dep].code} TO ${B[s.base_arr].code}`], s && Number.isFinite(s.fuel_land) && ['LANDS', tons(s.fuel_land)], ['FLOWN', `${st.sectorsFlown} OF ${st.sectors} SECTORS`], ['HOME', B[obj.home].code]]) + `<br><button data-sheet="${obj.id}">Status sheet</button>`;
  } else if (kind === 'tanker') {
    const st = fleetLayer.tankerStatus(obj, t), so = st.it?.so;
    el.innerHTML = card(callSign.tanker(obj.id), 'KC-25', [['STATUS', brief(st.it)], so && ['SORTIE', `${so.hours.toFixed(1)} H, ${so.contacts} CONTACT${so.contacts === 1 ? '' : 'S'}`], so && ['OFFLOAD', tons(so.transferred)], ['TONIGHT', `${st.sorties} SORTIE${st.sorties === 1 ? '' : 'S'}`], ['HOME', B[obj.home].code]]);
  } else {
    const b = obj, shut = (E.closures || []).find((c) => c.base === b.id && t >= c.t0 && t < c.t1);
    el.innerHTML = card(b.code, b.hq ? 'NORTH POLE' : b.country.toUpperCase(), [['STATUS', shut ? `<span class="lvl-warning">CLOSED TO ${zulu(E.time_base_utc, shut.t1).slice(7)}</span>` : 'OPEN'], ['POS', pos1(b)], world.at(b.code) && ['WX NOW', wxLine(world.at(b.code).now)], world.st.rain && world.rainAt(b.lat, b.lon) > 0 && ['RAIN', RAIN[world.rainAt(b.lat, b.lon)]], ...baseNow(b.id, t),
      ['JETS', `${b.jets_based} BASED, ${b.departures} DEP, ${b.arrivals} ARR`], ['TANKERS', `${b.tankers_based} BASED, ${b.tanker_sorties} SORTIES`]]);
  }
}

// generic multi-series line chart with crosshair tooltip, current-time marker and table toggle
const charts = [];
function lineChart(elId, tableId, ts, series, { step = false } = {}) {
  const W = 360, H = 160, padL = 48, padR = 8, padT = 8, padB = 22;
  legend(elId, series);
  const tMin = ts[0], tMax = ts[ts.length - 1];
  const yMax = niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const x = (t) => padL + ((t - tMin) / (tMax - tMin)) * (W - padL - padR);
  const y = (v) => padT + (1 - v / yMax) * (H - padT - padB);
  const path = (arr) => arr.map((v, i) => (!i ? `M${x(ts[0])},${y(v)}` : step ? `H${x(ts[i])}V${y(v)}` : `L${x(ts[i])},${y(v)}`)).join('');
  const base = Date.parse(data.meta.time_base_utc);
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><g class="grid">`;
  for (let k = 0; k <= 4; k++) svg += `<line x1="${padL}" x2="${W - padR}" y1="${y((yMax * k) / 4)}" y2="${y((yMax * k) / 4)}"/>`;
  svg += '</g><g class="axis">';
  for (let k = 0; k <= 4; k++) svg += `<text x="${padL - 4}" y="${y((yMax * k) / 4) + 5}" text-anchor="end">${axisLabel((yMax * k) / 4)}</text>`;
  const tick = [360, 720, 1440].find((q) => (tMax - tMin) / q <= 5) || 2880; // 7 characters each: at most five fit
  for (let h = Math.ceil(tMin / tick) * tick; h <= tMax; h += tick) {
    const d = new Date(base + h * 60e3);
    if (x(h) > padL + 20 && x(h) < W - 28) svg += `<text x="${x(h)}" y="${H - 6}" text-anchor="middle">${d.getUTCDate()}d ${pad2(d.getUTCHours())}Z</text>`;
  }
  svg += '</g>';
  for (const s of series) svg += `<path d="${path(s.values)}" fill="none" stroke="${s.color}" stroke-width="2"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
  svg += `<line class="now" x1="0" x2="0" y1="${padT}" y2="${H - padB}"/>`;
  svg += `<line class="hover" x1="0" x2="0" y1="${padT}" y2="${H - padB}" visibility="hidden"/>`;
  svg += `<rect class="hit" x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="transparent"/></svg>`;
  const el = $(elId);
  el.innerHTML = svg; pixelate(el);
  const tip = $('tooltip'), svgEl = el.querySelector('svg'), hl = el.querySelector('.hover');
  el.querySelector('.hit').addEventListener('mousemove', (ev) => {
    const r = svgEl.getBoundingClientRect();
    const t = tMin + ((((ev.clientX - r.left) / r.width) * W - padL) / (W - padL - padR)) * (tMax - tMin);
    const i = Math.max(0, Math.min(ts.length - 1, Math.round(((t - tMin) / (tMax - tMin)) * (ts.length - 1))));
    hl.setAttribute('x1', x(ts[i])); hl.setAttribute('x2', x(ts[i])); hl.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.innerHTML = `<b>${utcLabel(ts[i])}</b><br>${series.map((s) => `${s.name}: ${+s.values[i].toFixed(1)}`).join('<br>')}`;
    placeTip(tip, ev);
  });
  el.querySelector('.hit').addEventListener('mouseleave', () => { tip.hidden = true; hl.setAttribute('visibility', 'hidden'); });
  $(tableId).innerHTML = `<table><thead><tr><th>UTC</th>${series.map((s) => `<th>${s.name}</th>`).join('')}</tr></thead><tbody>${ts
    .map((t, i) => (i % 6 ? '' : `<tr><td class="t">${utcLabel(t)}</td>${series.map((s) => `<td>${+s.values[i].toFixed(1)}</td>`).join('')}</tr>`)).join('')}</tbody></table>`;
  const old = charts.findIndex((c) => c.el === el); if (old >= 0) charts.splice(old, 1);
  charts.push({ el, x, tMin, tMax });
}

function renderJetChart() {
  const ts = routes3.info.timeseries;
  lineChart('jet-chart', 'jet-chart-table', ts.t, [
    { name: 'Sectors being flown', values: ts.busy, ...CH.a },
    { name: 'Floor (fluid)', values: ts.fluid, ...CH.ref },
  ], { step: true });
}

function moveNowMarker(tMin) {
  for (const c of charts) {
    const l = c.el.querySelector('.now');
    if (!l) continue;
    const inRange = tMin >= c.tMin && tMin <= c.tMax;
    l.setAttribute('visibility', inRange ? 'visible' : 'hidden');
    if (inRange) { l.setAttribute('x1', c.x(tMin)); l.setAttribute('x2', c.x(tMin)); }
  }
}

// ---------------- engine results on the globe
function applyLayer(cb) {
  if (cb.name === 'routes') routeLayer?.setVisible(cb.checked);
  else if (['jets', 'tankers', 'bases', 'reindeer'].includes(cb.name)) fleetLayer?.setVisible(cb.name, cb.checked);
  else if (cb.name === 'basefuel') { baseFuelOn = cb.checked; if (!cb.checked) fleetLayer?.setBaseColors(null); lastFuelK = -1; }
  else if (['e25', 'rq24', 'tinsel', 'hh28'].includes(cb.name)) supportLayer?.setVisible(cb.name, cb.checked);
  else if (cb.name === 'airtraffic') trafficLayer?.show(cb.checked);
  else if (cb.name === 'hazards') hazardLayer?.show(cb.checked);
  else if (cb.name === 'aurora') auroraLayer?.show(cb.checked);
  else if (cb.name === 'winds') showWinds(cb.checked);
  else globe.setLayer(cb.name, cb.checked);
  if (cb.name === 'heat') $('legend').hidden = !cb.checked;
}
function applyResult(res) {
  E = res;
  routes = E.route_variant === 'lanes' ? routesLanes : routes3;
  traffic = null;
  routeLayer?.dispose();
  fleetLayer?.dispose();
  supportLayer?.dispose();
  routeLayer = createRouteLayer(globe, routes);
  fleetLayer = createFleetLayer(globe, routes, E, sc);
  supportLayer = createSupportLayer(globe, E);
  document.querySelectorAll('#layers input').forEach(applyLayer);
  selected = null; closedKey = null;
  if (world.started && E.bases.some((b) => !world.at(b.code))) world.weather(E.bases);
  if (result) { fleetLayer.setHomes(result.homes); renderFleet(); renderRealism(); renderSupport(); renderLogisticsPanel(); renderMission(); renderHandChecks(); renderChecks(); hud?.setNight(E, fleetLayer); renderEvents(); renderTrack(); lastPanel = 0; tick(); }
}

// ---------------- Stage 5: realism layers
function applyUrlRealism() {
  const q = new URLSearchParams(location.search);
  if (q.has('realism')) {
    const on = new Set(q.get('realism').split(','));
    for (const L of sc.layers.order.value) sc.layers[L].enabled.value = on.has('all') || on.has(L);
  }
  if (q.get('boom')) sc.layers.sonic_boom.mode.value = q.get('boom');
}
function buildRealismControls() {
  const el = $('realism-controls');
  el.innerHTML = sc.layers.order.value.map((L, i) => `<label class="layer-toggle"><input type="checkbox" name="${L}" ${sc.layers[L].enabled.value ? 'checked' : ''}>
    <span><b>${i + 2}. ${LAYER_NAMES[L]}</b></span></label>`).join('')
    + `<label class="boom-mode">Sonic boom option <select id="boom-mode"><option value="slow">(b) slow down over populated areas</option><option value="magic">(a) boom suppressed</option></select></label>`;
  $('boom-mode').value = sc.layers.sonic_boom.mode.value;
  let timer = null;
  const rerun = (alsoBreakdown) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      $('realism-status').textContent = 'RUNNING';
      const t = performance.now();
      const res = await engine('run', sc);
      applyResult(res);
      $('realism-status').textContent = `DONE`;
      if (alsoBreakdown) requestBreakdown().then(requestMonteCarlo); else requestMonteCarlo();
    }, 150);
  };
  el.querySelectorAll('input').forEach((cb) => cb.addEventListener('change', () => { sc.layers[cb.name].enabled.value = cb.checked; rerun(false); }));
  $('boom-mode').addEventListener('change', (e) => { sc.layers.sonic_boom.mode.value = e.target.value; rerun(true); });
}
async function requestBreakdown() {
  $('bd-status').textContent = 'RUNNING';
  const key = await cacheKey('bd', studyScenario(), data.summary), hit = cacheLoad(key);
  breakdown = hit || await engine('breakdown', studyScenario(), (k, n) => { $('bd-status').textContent = `RUNNING ${k} OF ${n}`; });
  if (!hit) cacheSave('bd', key, breakdown);
  $('bd-status').textContent = '';
  renderBreakdown();
}
function renderBreakdown() {
  if (!breakdown) return;
  const rows = breakdown.rows;
  const W = 360, rowH = 30, padL = 2, padR = 40, H = rows.length * rowH + 4;
  const BD = [{ name: 'SR-72S', color: COLOR ? 'var(--lcyan)' : 'var(--white)' }, { name: 'SR-72S spares', color: COLOR ? 'var(--cyan)' : 'var(--dgrey)' }, { name: 'KC-25', color: COLOR ? 'var(--lgreen)' : 'var(--lgrey)' }];
  legend('bd-chart', BD, { swatch: true });
  const max = niceMax(Math.max(...rows.map((r) => r.jets_total + r.tankers_total)));
  const x = (v) => padL + (v / max) * (W - padL - padR);
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><g class="axis">`;
  rows.forEach((r, i) => {
    svg += `<text x="${padL}" y="${i * rowH + 13}">${i ? r.name : 'No layers'}</text>`;
  });
  svg += '</g>';
  rows.forEach((r, i) => {
    const y = 16 + i * rowH, h = 9;
    const segs = [[r.jets, BD[0].color], [r.jet_spares, BD[1].color], [r.tankers_total, BD[2].color]];
    let x0 = padL;
    segs.forEach(([v, c], k) => {
      if (!(v > 0)) return;
      const w = Math.max(1, x(v) - padL - (k ? 2 : 0));
      svg += `<rect data-i="${i}" x="${x0 + (k ? 2 : 0)}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`;
      x0 += w + (k ? 2 : 0);
    });
    svg += `<text class="val" x="${x0 + 4}" y="${y + h}">${r.jets_total + r.tankers_total}</text>`;
    svg += `<rect class="hit" data-i="${i}" x="0" y="${i * rowH}" width="${W}" height="${rowH}" fill="transparent"/>`;
  });
  svg += '</svg>';
  const el = $('bd-chart');
  el.innerHTML = svg; pixelate(el);
  const tip = $('tooltip');
  el.querySelectorAll('.hit').forEach((n) => {
    n.addEventListener('mousemove', (e) => {
      const r = rows[n.dataset.i];
      tip.hidden = false;
      tip.innerHTML = `<b>${n.dataset.i === '0' ? 'No layers' : r.name}</b><br>SR-72S ${r.jets} + ${r.jet_spares} spares<br>KC-25 ${r.tankers_total}<br>${r.sectors} sectors · ${r.jet_hours.toFixed(0)} jet-hours<br>${fmtBig(r.flight_elves)} aircrew${r.missed_homes ? `<br>${fmtBig(r.missed_homes)} homes missed` : ''}`;
      placeTip(tip, e);
    });
    n.addEventListener('mouseleave', () => { tip.hidden = true; });
  });
  const alt = breakdown.boom_alternative;
  const sgn = (v) => (v > 0 ? `+${v}` : v === 0 ? '0' : String(v));
  $('bd-table').innerHTML = `<table><thead><tr><th>Layer</th><th>SR-72S</th><th>Spares</th><th>KC-25</th><th>Change</th><th>Crew</th></tr></thead><tbody>${rows
    .map((r, i) => `<tr><td>${i ? r.name : 'No layers'}</td><td>${r.jets}</td><td>${r.jet_spares}</td><td>${r.tankers_total}</td><td>${i ? sgn(r.jets_total + r.tankers_total - rows[i - 1].jets_total - rows[i - 1].tankers_total) : ''}</td><td>${fmtBig(r.flight_elves)}</td></tr>`).join('')}
    <tr class="current"><td>All, boom ${alt.mode === 'magic' ? 'suppressed' : 'slowed'}</td><td>${alt.jets}</td><td>${alt.jet_spares}</td><td>${alt.tankers_total}</td><td></td><td>${fmtBig(alt.flight_elves)}</td></tr>
  </tbody></table>`;
  $('bd-boom').textContent = '';
}

function renderRealism() {
  const g = E.glider, b = E.boom, h = E.heat, c = E.crew, T = E.totals, on = E.layers;
  const kv = (L, title, rows) => `<div class="layer-card${on[L] ? '' : ' off'}"><div class="lc-head"><b>${title}</b><span class="badge">${on[L] ? 'on' : 'off'}</span></div>${on[L] ? `<table><tbody>${rows.map(([a, x]) => `<tr><td>${a}</td><td>${x}</td></tr>`).join('')}</tbody></table>` : ''}</div>`, deg = (x) => `${(x - 273.15).toFixed(0)} °C`;
  const bad = E.tracks.filter((t) => t.storm || t.turbulence), mv = E.weather_moves || [];
  $('realism-detail').innerHTML = [
    kv('present_release', '2. Release', g ? [['Glide', `${fmtBig(g.downrange_km)} km, ${g.flight_min.toFixed(0)} min`], ['Cross-range', `${fmtBig(g.crossrange_km)} km`], ['Turns', `+${fmtBig(T.turn_extra_km)} km`]] : []),
    kv('sonic_boom', '3. Sonic boom', [['On ground', `${b.fast_pa.toFixed(0)} Pa`], ['Limit', `${b.limit_pa} Pa`], ['Quiet route', `${(100 * T.quiet_km / Math.max(1, T.route_km)).toFixed(0)}%`]]),
    kv('heat', '4. Heat', [['Stagnation', deg(h.stagnation_k)], ['Skin', deg(h.skin_equilibrium_k)], ['Cool-down', `${h.cooldown_min.toFixed(0)} min`]]),
    kv('crew', '5. Crews', [['Jet', fmtBig(c.jet_crews)], ['Tanker', fmtBig(c.tanker_crews)], ['Longest duty', `${(c.longest_duty_min / 60).toFixed(1)} h`]]),
    kv('refuel', '6. Refuel', [['Refuels', T.refuels], ['Transferred', t_(T.special_fuel_transferred_kg)], ['Tanker sorties', T.tanker_sorties], ['Tracks', T.tracks]]),
    kv('weather', '7. Weather', [['Wind', `${T.wind_minutes_saved >= 0 ? '-' : '+'}${Math.abs(T.wind_minutes_saved).toFixed(0)} jet min`], ['Rough tracks', `${bad.length} of ${E.tracks.length}`], ['Moved for storms', mv.filter((m) => m.clear).length], ['Could not move', mv.filter((m) => !m.clear).length]]),
    kv('airspace', '8. Airspace', E.separation ? [['East / west', `${val(sc, 'layers.airspace.east_alt_m') / 1000} / ${val(sc, 'layers.airspace.west_alt_m') / 1000} km`], ['Conflicts', `${E.separation.conflict_pairs}, ${E.separation.after_levels} left`], ['Tracks off airways', E.tracks_moved]] : []),
    kv('spares', '9. Spares', [['Held', `${T.jet_spares} SR-72S, ${T.tanker_spares} KC-25`], ['Failures', T.failures], ['Used', T.spares_used], ['Homes missed', fmtBig(T.missed_homes || 0)]]),
    kv('reindeer', '10. Sleigh 01', E.reindeer ? [['Route', `${fmtBig(E.reindeer.km)} km`], ['Speed', `${fmtBig(E.reindeer.mean_kmh)} km/h`]] : []),
  ].join('');
}

// ---------------- Stage 4: fuel, tankers and bases (now from the engine, with the current layers)
const t_ = (kg) => (kg < 1e4 ? `${Math.round(kg).toLocaleString('en-US')} kg` : `${fmtBig(kg / 1000)} t`);
const gal = (kg, rho = 0.8) => `${fmtBig(kg / rho / 3.785411784)} gal`;
// KC-25s that refuel the support aircraft, on top of the ones for the jets
const supportTankers = () => (E.logistics ? E.logistics.supply.support_tankers : 0);
// all support aircraft: the C-26 count is the logistics one (ships carry most of the fuel, so fewer C-26s are needed)
const c26Spares = () => (E.logistics ? Math.ceil((E.logistics.supply.c26_total * E.support.c26.spares) / Math.max(1, E.support.c26.aircraft)) : E.support.c26.spares);
const supportAircraft = () => (E.support ? E.support.totals.aircraft + (E.logistics ? E.logistics.supply.c26_total - E.support.c26.aircraft : 0) : 0);
function renderFleet() {
  const F = E, T = F.totals, c = F.cycle, p = F.perf;
  const extra = supportTankers();
  $('f-jets').textContent = T.jets_scheduled;
  $('f-jets-sub').textContent = `+ ${T.jet_spares} spares · ${T.sectors} sectors`;
  $('f-tankers').textContent = T.tankers + extra;
  $('f-bases').textContent = T.bases;
  $('f-bases-sub').textContent = `HQ + ${T.bases - 1} forward · ${T.tracks} tanker tracks`;
  $('f-refuels').textContent = T.refuels;
  const per = T.sectors ? T.refuels / T.sectors : 0;
  $('f-refuels-sub').textContent = `${per.toFixed(1)} per sector`;
  const mi = (x) => (x / 60).toFixed(1);
  $('f-cycle').innerHTML = `<table><thead><tr><th>Refuel</th><th>Time</th><th>Distance</th><th>Fuel</th></tr></thead><tbody>
    <tr><td>Descend</td><td>${mi(c.descent_s)} min</td><td>${fmtBig(c.descent_km)} km</td><td>${t_(c.descent_kg)}</td></tr>
    <tr><td>Join</td><td>${mi(c.join_s)} min</td><td>—</td><td>${t_(c.join_kg)}</td></tr>
    <tr><td>Boom, ${t_(c.transfer_kg)}</td><td>${mi(c.contact_s)} min</td><td>—</td><td>${t_(c.contact_kg)}</td></tr>
    <tr><td>Climb</td><td>${mi(c.climb_s)} min</td><td>${fmtBig(c.climb_km)} km</td><td>${t_(c.climb_kg)}</td></tr>
    <tr class="current"><td>Total</td><td>${mi(c.total_s)} min</td><td></td><td>${t_(c.burn_kg)}</td></tr>
  </tbody></table>`;
  $('f-fuel').innerHTML = `<table><thead><tr><th>Fuel tonight</th><th>Mass</th><th>US gallons</th></tr></thead><tbody>
    <tr><td>Special, loaded</td><td>${t_(T.special_fuel_loaded_kg)}</td><td>${gal(T.special_fuel_loaded_kg)}</td></tr>
    <tr><td>Special, transferred</td><td>${t_(T.special_fuel_transferred_kg)}</td><td>${gal(T.special_fuel_transferred_kg)}</td></tr>
    <tr><td>Special, burned</td><td>${t_(T.special_fuel_burned_kg + T.jet_ferry_fuel_kg)}</td><td>${gal(T.special_fuel_burned_kg + T.jet_ferry_fuel_kg)}</td></tr>
    <tr><td>Jet fuel, tankers</td><td>${t_(T.jet_fuel_tankers_kg + T.tanker_ferry_fuel_kg)}</td><td>${gal(T.jet_fuel_tankers_kg + T.tanker_ferry_fuel_kg)}</td></tr>
  </tbody></table>`;
  $('f-breakdown').innerHTML = `<table><thead><tr><th>Fleet tonight</th><th>Scheduled</th><th>Spares</th><th>Total</th></tr></thead><tbody>
    <tr><td>SR-72S jets</td><td>${T.jets_scheduled}</td><td>${T.jet_spares}</td><td>${T.jets_total}</td></tr>
    <tr><td>KC-25, jets</td><td>${T.tankers}</td><td>${T.tanker_spares}</td><td>${T.tankers_total}</td></tr>
    <tr><td>KC-25, support</td><td>${extra}</td><td>0</td><td>${extra}</td></tr>
    <tr><td>Aircrew</td><td colspan="2">${fmtBig(T.jet_crews)} jet crews, ${fmtBig(T.tanker_crews)} tanker crews</td><td>${fmtBig(T.flight_elves)}</td></tr>
  </tbody></table>`;
  $('f-bases-table').innerHTML = `<table><thead><tr><th>Base</th><th>Jet deps</th><th>Tanker sorties</th><th>Peak parked</th></tr></thead><tbody>${F.bases
    .map((b) => `<tr><td>${b.name}</td><td>${b.departures}</td><td>${b.tanker_sorties}</td><td>${b.peak_jets_on_ground}</td></tr>`).join('')}</tbody></table>`;
  const ts = fleetLayer.timeseries();
  $('f-tankers-sub').textContent = `+ ${T.tanker_spares} spares · ${T.tankers} for jets, ${extra} for support`;
  lineChart('air-chart', 'air-chart-table', ts.t, [
    { name: 'Jets airborne', values: ts.jets, ...CH.a },
    { name: 'Jets refueling', values: ts.refuel, ...CH.b },
    { name: 'Tankers airborne', values: ts.tankers, ...CH.c },
  ]);
}

function fleetHandChecks() {
  const T = E.totals, c = E.cycle, r71 = sc.fleet.sr71_reference;
  const lo = r71.published_burn_low_kg_h.value, hi = r71.published_burn_high_kg_h.value, sr71 = E.sr71_burn_kg_h;
  const out = [{ name: 'SR-71 burn (fuel model on SR-71 numbers)', hand_text: `${(lo / 1000).toFixed(1)}–${(hi / 1000).toFixed(1)} t/h published`, sim_text: `${(sr71 / 1000).toFixed(1)} t/h`,
    diff_pct: (100 * (sr71 - (lo + hi) / 2)) / ((lo + hi) / 2), how: 'Same drag-power formula with SR-71 mass, L/D 6, efficiency 0.36 at Mach 3.2; published 36,000–44,000 lb/h' }];
  if (E.layers.refuel && T.refuels) {
    const per = Math.floor(val(sc, 'tankers.kc25.transferable_fuel_kg') / c.transfer_kg);
    const hand = T.refuels / Math.max(1, per);
    out.push({ name: 'Tanker sorties', hand_text: `${hand.toFixed(0)}`, sim_text: `${T.tanker_sorties}`, diff_pct: (100 * (T.tanker_sorties - hand)) / hand,
      how: `${T.refuels} refuels / ${per} per sortie (110 t // ${(c.transfer_kg / 1000).toFixed(1)} t). Extra sorties: the first tanker on each of ${T.tracks} tracks, one boom` });
  }
  return out;
}

function realismHandChecks() {
  const out = [];
  if (E.glider) {
    const p = sc.layers.present_release, g = E.glider;
    const e0 = 24000 + (E.perf.tas_ms ** 2) / (2 * 9.80665);
    const hand = val(sc, 'layers.present_release.hypersonic_lift_to_drag') * (e0 - g.transition_energy_m) / 1000 + val(sc, 'layers.present_release.subsonic_lift_to_drag') * g.transition_energy_m / 1000;
    out.push({ name: 'Glider down-range', hand_text: `${fmtBig(hand)} km`, sim_text: `${fmtBig(g.downrange_km)} km`, diff_pct: (100 * (g.downrange_km - hand)) / hand,
      how: `E = h + V²/2g = 24 + ${fmtBig((E.perf.tas_ms ** 2) / 19613.3)} km; range = L/D × ΔE: ${p.hypersonic_lift_to_drag.value} × ${fmtBig((e0 - g.transition_energy_m) / 1000)} + ${p.subsonic_lift_to_drag.value} × ${(g.transition_energy_m / 1000).toFixed(1)} km` });
  }
  {
    const b = E.boom;
    // Carlson scaling from the SR-71's 0.9 psf: dp ~ sqrt(p_alt) (M^2-1)^(1/8) h^(-3/4) l^(3/4)
    const ratio = Math.sqrt(2930.6 / 2788.4) * (35 / 8) ** 0.125 * (24000 / 24384) ** -0.75 * (33 / 32.74) ** 0.75;
    const hand = 0.9 * ratio;
    out.push({ name: 'SR-72S sonic boom', hand_text: `${hand.toFixed(2)} psf`, sim_text: `${b.fast_psf.toFixed(2)} psf`, diff_pct: (100 * (b.fast_psf - hand)) / hand,
      how: `Scale the SR-71's 0.9 psf: √(p 24 km / p 24.4 km) × ((36-1)/(9-1))^1/8 × (24.0/24.4 km)^-3/4 × (33/32.7 m)^3/4 = ${ratio.toFixed(3)}` });
  }
  {
    const h = E.heat;
    const T = 220.65, hand = T * (1 + 0.2 * 36);
    out.push({ name: 'Stagnation temperature at Mach 6', hand_text: `${hand.toFixed(0)} K`, sim_text: `${h.stagnation_k.toFixed(0)} K`, diff_pct: (100 * (h.stagnation_k - hand)) / hand,
      how: 'T0 = T (1 + (k-1)/2 M²) = 220.65 K × (1 + 0.2 × 36)' });
  }
  return out;
}

function fleetChecks() {
  const c = E.checks, T = E.totals, kg = (x) => `${(x / 1000).toFixed(1)} t`, on = E.layers, items = [];
  if (on.refuel) items.push(
    [c.min_fuel_at_contact_kg >= c.reserve_kg - 1 && c.min_fuel_at_landing_kg >= c.reserve_kg - 1, `Lowest fuel: contact ${kg(c.min_fuel_at_contact_kg)}, landing ${kg(c.min_fuel_at_landing_kg)}, reserve ${kg(c.reserve_kg)}`],
    [c.fuel_conservation_rel_error < 1e-9, 'Fuel balance'],
    [c.tanker_min_fuel_left_kg >= 0 && c.tanker_sorties_over_endurance === 0 && c.tracks_out_of_tanker_reach.length === 0, `Tankers: lowest fuel ${kg(c.tanker_min_fuel_left_kg)}, over endurance ${c.tanker_sorties_over_endurance}`],
    [c.requests_beyond_glide === 0, `Refuels beyond glide: ${c.requests_beyond_glide}`], [c.boom_rate_ok, 'Boom rate']);
  else items.push(['warn', 'Refuel layer off']);
  items.push(on.crew ? [c.crew_over_limit === 0, `Longest duty: ${(c.longest_duty_min / 60).toFixed(1)} of ${(c.duty_limit_min / 60).toFixed(0)} h`] : ['warn', 'Crew layer off']);
  if (on.present_release) items.push([c.release_rate_peak_per_s <= c.release_rate_max_per_s + 1e-6, `Release rate: ${fmtBig(c.release_rate_peak_per_s)} of ${fmtBig(c.release_rate_max_per_s)} /s`]);
  if (on.airspace) items.push([c.separation_conflicts_left === 0, `Jet conflicts: ${E.separation.conflict_pairs} found, ${c.separation_conflicts_left} left`], [c.tracks_near_corridor === 0 ? true : 'warn', `Tanker tracks near airways: ${c.tracks_near_corridor} of ${E.tracks.length}`]);
  if (on.weather) items.push([c.tracks_in_storm + c.tracks_in_turbulence === 0 ? true : 'warn', `Tanker tracks: storms ${c.tracks_in_storm}, turbulence ${c.tracks_in_turbulence}`]);
  if (on.spares) items.push([T.spares_used <= T.jet_spares, `Spares used: ${T.spares_used} of ${T.jet_spares}`]);
  return items;
}

function showSpare(obj, t) {
  return card(callSign.spare(E, Number(String(obj.id).slice(1)) - 1), 'SR-72S SPARE', [['STATUS', brief(obj.items.find((x) => t >= x.t0 && t < x.t1))], ['HOME', E.bases[obj.home].code]]);
}

// ---------------- Stage 6: support fleet
const hm = (m) => { const d = new Date(Date.parse(E.time_base_utc) + m * 60000); return `${d.getUTCDate()} DEC ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}Z`; };
function showSupport(kind, obj, t) {
  const S = E.support, B = E.bases;
  if (kind === 'e25') {
    const so = obj.so, on = t >= so.on0 && t <= so.on1, air = t >= so.t_dep && t <= so.t_arr;
    return card(callSign.e25(so.ac), 'E-25 COMMAND', [['STATUS', on ? 'ON STATION' : air ? 'IN TRANSIT' : 'ON GROUND'], ['STATION', span(so.on0, so.on1)], ['RADIUS', `${fmtBig(S.e25.radius_km)} KM`], ['LEG', `${B[so.dep_base].code} TO ${B[so.arr_base].code}`], ['CREW', S.e25.crew_per_sortie]]);
  }
  if (kind === 'rq24') return card(callSign.rq24(obj.id - 1), 'RQ-24 SCOUT', [['STATUS', t >= obj.launch && t <= obj.land ? 'SCOUTING' : 'ON GROUND'], ['FLIGHT', span(obj.launch, obj.land)], ['TASKS', obj.jobs], ['FROM', B[obj.base].code]]);
  if (kind === 'tinsel') return card(callSign.tinsel(obj.id - 1), 'RELAY', [['STATUS', 'ON STATION, 20 KM'], ['POS', pos1(obj)], ['RADIUS', `${fmtBig(S.tinsel.radius_km)} KM`]]);
  return card(callSign.hh28(obj.id - 1), 'HH-28 RESCUE', [['STATUS', obj.orbit ? 'AIRBORNE ALERT' : 'STANDBY'], obj.orbit ? ['ORBIT', span(obj.t_on, obj.t_off)] : ['ACFT', val(sc, 'support.hh28.per_site')], ['POS', pos1(obj)], ['REACH', `${fmtBig(S.hh28.reach_km)} KM IN ${val(sc, 'support.hh28.response_h')} H`]]);
}

function renderSupport() {
  const S = E.support;
  if (!S || !$('s-table')) return;
  const n = (x) => fmtBig(x);
  $('s-total').textContent = n(supportAircraft());
  $('s-total-sub').textContent = `+ ${n(S.totals.spares - S.c26.spares + c26Spares())} spares · ${n(S.totals.crewed_elves)} aircrew, ${n(S.totals.operators)} drone operators`;
  const rows = [
    ['E-25 Polaris', 'Command and control', `${S.e25.aircraft} + ${S.e25.spares}`, `${n(S.e25.flight_hours)} h`, n(S.e25.elves)],
    ['RQ-24 Snowglobe', 'Weather scout', `${S.rq24.drones} + ${S.rq24.spares}`, `${n(S.rq24.flight_hours)} h`, `${n(S.rq24.operators)} ops`],
    ['Tinsel', 'Relay', `${n(S.tinsel.relays)} + ${n(S.tinsel.spares)}`, 'Weeks', '-'],
    ['C-26 Sleighlifter', 'Cargo', `${E.logistics ? E.logistics.supply.c26_total : S.c26.aircraft} + ${c26Spares()}`, `${n(S.c26.flight_hours)} h`, '-'],
    ['HH-28 Guardian', 'Rescue', `${S.hh28.aircraft} + ${S.hh28.spares}`, `${S.hh28.orbit_sorties} orbits`, n(S.hh28.elves)],
    ['C-27 Sugarplum', 'Crew shuttle', `${S.c27.aircraft} + ${S.c27.spares}`, `${n(S.c27.flight_hours)} h`, n(S.c27.elves)],
  ];
  $('s-table').innerHTML = `<table class="support"><thead><tr><th>Aircraft</th><th>Fleet</th><th>Flying</th><th>Crew</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td><b>${r[0]}</b><br><span class="muted">${r[1]}</span></td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td></tr>`).join('')}</tbody></table>`;
}

function supportHandChecks() {
  const S = E.support;
  if (!S) return [];
  const P = sc.support;
  const reach = val(sc, 'support.hh28.cruise_kmh') * (val(sc, 'support.hh28.response_h') - val(sc, 'support.hh28.launch_min') / 60);
  const out = [{ name: 'HH-28 rescue reach', hand_text: `${fmtBig(reach)} km`, sim_text: `${fmtBig(S.hh28.reach_km)} km`, diff_pct: 100 * (S.hh28.reach_km - reach) / reach,
    how: `${val(sc, 'support.hh28.cruise_kmh')} km/h × (${val(sc, 'support.hh28.response_h')} h − ${val(sc, 'support.hh28.launch_min')} min to launch)` }];
  const trips = S.c26.tonnes * 1000 / val(sc, 'support.c26.payload_kg');
  out.push({ name: 'C-26 pre-season trips', hand_text: `${fmtBig(trips)}`, sim_text: `${S.c26.trips}`, diff_pct: 100 * (S.c26.trips - trips) / trips,
    how: `${fmtBig(S.c26.tonnes)} t / ${val(sc, 'support.c26.payload_kg') / 1000} t per trip (the simulation rounds up per base, ${S.c26.per_base.filter((b) => b.trips).length} bases)` });
  // E-25 lower bound from controller capacity at the busiest moment
  const busiest = S.e25.counts.reduce((a, c) => (c[2] > a[2] ? c : a), [0, 0, 0]);
  const lb = Math.ceil(busiest[2] / S.e25.capacity);
  out.push({ name: 'E-25 on station at the busiest moment', hand_text: `≥ ${lb}`, sim_text: `${busiest[1]}`, diff_pct: 100 * (busiest[1] - lb) / lb,
    how: `${busiest[2]} aircraft airborne / ${S.e25.capacity} per E-25 is the floor; geography (${fmtBig(S.e25.radius_km)} km regions) needs more` });
  return out;
}

function supportChecks() {
  const S = E.support; if (!S) return []; const c = S.checks;
  return [[c.rescue_points_outside === 0, `Rescue: farthest ${fmtBig(S.hh28.worst_km)} of ${fmtBig(S.hh28.reach_km)} km`], [c.e25_all_covered && c.e25_max_km <= c.e25_radius_km + 1, `E-25 cover: farthest ${fmtBig(c.e25_max_km)} of ${fmtBig(c.e25_radius_km)} km`],
    [c.tinsel_points_under === 0, `Relay gaps: ${c.tinsel_points_under}`], [c.rq24_late_jobs === 0 && c.rq24_over_endurance === 0, `Scouting late: ${c.rq24_late_jobs}`], [c.c27_late === 0, `Shuttles late: ${c.c27_late}`]];
}

// ---------------- Stage 7: logistics and Monte Carlo
const panelCtx = () => ({ E, sc, $, fmtBig, lineChart, val, hm });
function renderLogisticsPanel() { if (E?.logistics) renderLogistics(panelCtx()); if (mc) renderMonteCarlo(panelCtx(), mc); }
let mcToken = 0;
async function requestMonteCarlo() {
  const my = ++mcToken;
  if (!E.support) { $('mc-status').textContent = 'SUPPORT OFF'; return; }
  const label = { plan: 'PLAN', runs: 'RUNS', search: 'SPARES' };
  $('mc-status').textContent = 'RUNNING';
  const key = await cacheKey('mc', studyScenario(), data.summary), hit = cacheLoad(key);
  const r = hit || await engine('montecarlo', studyScenario(), (k, n, phase) => { if (my === mcToken) $('mc-status').textContent = `${label[phase] || ''}… ${k} of ${n}`; });
  if (my !== mcToken) return;
  if (!hit) cacheSave('mc', key, r);
  mc = r;
  renderMonteCarlo(panelCtx(), mc);
  if (hit) $('mc-status').textContent += ' Saved from an earlier visit.';
  renderChecks();
  renderMission();
}

// ---------------- Stage 9: mission dashboard, base logistics on the globe, save/load, export
let baseFuelOn = false, lastFuelK = -1;
const seriesIndex = (tMin) => {
  const L = E?.logistics;
  if (!L) return -1;
  const n = L.bases[0].parked_series.length;
  return Math.max(0, Math.min(n - 1, Math.floor((tMin - L.series_t0) / L.series_step)));
};
function renderDashboardNow(tMin) {
  const L = E.logistics, k = seriesIndex(tMin);
  if (L && k >= 0) {
    const sumAt = (f) => L.bases.reduce((a, b) => a + b[f][k], 0);
    const parked = sumAt('parked_series'), cool = sumAt('cool_series'), svc = sumAt('svc_series'), crew = sumAt('crew_series');
    $('d-ground').textContent = fmtBig(parked);
    $('d-ground-sub').textContent = `${cool} cooling, ${svc} in service`;
    const onShift = L.bases.reduce((a, b) => a + b.ground_per_shift, 0);
    $('d-crew').textContent = fmtBig(crew);
    $('d-crew-sub').textContent = `${fmtBig(onShift)} on shift`;
    if (baseFuelOn && k !== lastFuelK) {
      lastFuelK = k;
      fleetLayer.setBaseColors(L.bases.map((b) => {
        const c = b.fuel.special.cap_kg || 1, f = Math.max(0, Math.min(1, b.special_series[k] / c));
        return levelRGB[levelOf(f)].map((x) => x / 255);
      }));
    }
  }
  // regions (UTC offsets) whose window has closed with homes undelivered, from tonight's seeded failures
  const missed = new Map();
  for (const f of E.failures || []) {
    if (!(f.missed_homes > 0)) continue;
    const s = E.sectors[f.sector];
    if (s && s.window_end <= tMin) missed.set(s.off, (missed.get(s.off) || 0) + f.missed_homes);
  }
  $('d-missed').textContent = missed.size;
  $('d-missed-sub').textContent = missed.size
    ? [...missed].map(([o, h]) => `${fmtOffset(o)}: ${fmtBig(h)} homes`).join(' · ')
    : mc ? `none` : 'none';
}
function baseNow(id, t) { // card rows
  const L = E.logistics;
  if (!L) return [];
  const b = L.bases[id], k = seriesIndex(t), start = b.fuel.special.start_kg, sp = b.special_series[k];
  return [['FUEL', start > 0 ? `${fmtBig(sp / 1000)} T (${Math.round((100 * sp) / start)}%)` : 'NONE'], ['JET FUEL', `${fmtBig(b.jet_series[k] / 1000)} T`], ['PARKED', `${b.parked_series[k]} OF ${b.parking_max}`], ['BAYS', `${b.open_bays[k]} OF ${b.svc_bays} OPEN`], ['CREW', `${fmtBig(b.elves)} ELVES`]];
}
function missionTiles() {
  if (!E) return [];
  const T = E.totals, S = E.support, L = E.logistics;
  return [
    ['Homes tonight', fmtBig(result.total), `${fmtBig(T.missed_homes || 0)} homes late`],
    ['SR-72S jets', fmtBig(T.jets_scheduled), `+ ${fmtBig(T.jet_spares)} spares`],
    ['KC-25 tankers', fmtBig(T.tankers + supportTankers()), `+ ${fmtBig(T.tanker_spares)} spares`],
    ['Support aircraft', fmtBig(supportAircraft()), S ? '' : 'support layer off'],
    ['Personnel', L ? fmtBig(L.people.total) : '—', L ? `${fmtBig(L.people.flight_total)} flying` : ''],
    ['Fuel', L ? `${fmtBig(L.supply.fuel_special_t + L.supply.fuel_jet_t)} t` : '—', L ? `${L.supply.ships} ships, ${L.supply.c26_total} C-26s` : ''],
    ['Mission success', mc ? `${(100 * mc.p_perfect).toFixed(1)}%` : '...', mc ? `${mc.runs} runs` : 'RUNNING'],
  ];
}
function renderMission() {
  const el = $('m-tiles');
  if (!el || !E || !result) return;
  el.innerHTML = missionTiles().map(([l, v, sub]) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${sub}</div></div>`).join('');
}
function checkItems() {
  return [...$('checks').querySelectorAll('.check')].map((c) => ({ cls: c.className.split(' ')[1], text: c.textContent.replace(/^[√X!]/, '') }));
}
// scenario save/load: the whole scenario.json with the current toggles and slider
function saveScenario() {
  const blob = new Blob([JSON.stringify(sc, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `silent-night-scenario-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('m-status').textContent = 'Scenario saved.';
}
async function loadScenarioFile(file) {
  try {
    const base = await loadScenario();
    const cand = upgradeScenario(base, JSON.parse(await file.text()));
    const errs = validateScenario(base, cand);
    if (errs.length) { $('m-status').textContent = `Not loaded: ${errs.slice(0, 3).join('; ')}${errs.length > 3 ? ` and ${errs.length - 3} more` : ''}`; return; }
    await useScenario(cand, `Loaded ${file.name}.`);
  } catch (err) { $('m-status').textContent = `Not loaded: ${err.message}`; }
}
async function useScenario(next, msg) {
  sc = next;
  $('s-mult').value = sc.households.santa_visit_share_global_multiplier.value;
  mc = null;
  $('m-status').textContent = 'RUNNING';
  applyResult(await engine('run', sc));
  buildRealismControls();
  recompute(); renderSource();
  $('m-status').textContent = msg;
  requestBreakdown().then(requestMonteCarlo);
}
async function exportSummary() {
  $('m-status').textContent = 'Printing the mission summary...';
  const { drawSummary } = await import('./summary_export.js');
  await document.fonts.load('14px "IBM EGA"');
  const canvas = drawSummary({ E, mc, sc, result, data, globeCanvas: globe.renderer.domElement, tiles: missionTiles(), checks: checkItems(), fmtBig, stamp: zulu(E.time_base_utc, simMin()) });
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = `silent-night-mission-summary.png`;
  a.click();
  $('m-status').textContent = 'Mission summary printed to silent-night-mission-summary.png.';
  window.__lastSummary = canvas;
}

// ---------------- the ten pages (F1-F10)
let page = 1;
function setPage(n) {
  page = n;
  if ($('app').dataset.page !== String(n)) repaint($('app'), n !== 1);
  $('app').dataset.page = n; $('panel').hidden = n === 1 || n === 11; $('board').hidden = n !== 11;
  document.querySelectorAll('.page').forEach((p) => { p.hidden = Number(p.dataset.page) !== n; });
  document.querySelectorAll('#fkeys button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.page) === n)));
  if (n === 3) $('feed-page').append($('feed')); else $('radar-wrap').before($('feed'));
  $('feed-list').scrollTop = $('feed-list').scrollHeight; $('panel').scrollTop = 0;
  $('b-screen').textContent = `SCREEN ${pad2(n)}`; headline();
  document.querySelectorAll('#goto button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.goto) === n)));
  if (n === 11) board?.draw(true); if (n === 12) renderTraffic(true); if (n === 13 || n === 14) renderWorld(); renderWx(); if (n === 15 && E) renderReport(simMin()); paperKey = ''; if (n > 15 && E && fleetLayer) { renderSheet(simMin()); renderRadarSite(simMin()); renderPaper(simMin()); }
  windows?.restore(); deskKey = ''; if (n === 1 && E && fleetLayer && hud?.ledger()) renderDesk(simMin());
}
// each screen's title line: when its figures are for, and which part of it is showing
function headline() {
  const h = document.querySelector(`.page[data-page="${page}"] h1`), p = $('panel'); if (!h || !E) return;
  if (!h.dataset.t) { h.dataset.t = h.textContent; h.innerHTML = `<span>${h.textContent}</span><span></span>`; }
  const view = Math.max(1, p.clientHeight), m = Math.max(1, Math.ceil((p.scrollHeight - 14) / view)), k = p.scrollTop + view >= p.scrollHeight - 2 ? m : Math.min(m, Math.floor(p.scrollTop / view) + 1);
  const s = `${page === 13 || page === 14 ? `REAL TIME ${dtg(new Date().toISOString(), 0)}` : `AS OF ${zulu(E.time_base_utc, simMin())}`}  PAGE ${k} OF ${m}`;
  if (h.lastChild.textContent !== s) h.lastChild.textContent = s;
}
// a closed base is red on the map
let closedKey = null;
function markClosed(t) {
  if (baseFuelOn) { closedKey = '-'; return; }
  const shut = new Set((E.closures || []).filter((c) => t >= c.t0 && t < c.t1).map((c) => c.base)), key = [...shut].join();
  if (key !== closedKey) { closedKey = key; fleetLayer.setBaseColors(E.bases.map((b, i) => (shut.has(i) ? [1, 1 / 3, 1 / 3] : null))); }
}
function pickMonitor(m) {
  setMonitor(m); localStorage.setItem('osn.monitor', monitor);
  document.querySelectorAll('#monitors button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.monitor === monitor)));
}
function buildPages() {
  $('fkeys').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setPage(Number(b.dataset.page)); });
  addEventListener('keydown', (e) => { const m = /^F(\d+)$/.exec(e.key); if (m && +m[1] <= 10 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setPage(+m[1]); } });
  // a mouse click must not leave the keyboard focus on a button, or Space would press it again instead of play/pause
  addEventListener('click', (e) => { if (e.detail > 0) e.target.closest?.('button')?.blur(); });
  $('monitors').addEventListener('click', (e) => { if (e.target.dataset.monitor) pickMonitor(e.target.dataset.monitor); });
  pickMonitor(monitor);
  $('panel').addEventListener('scroll', headline);
  document.querySelectorAll('#styles button').forEach((b) => { b.setAttribute('aria-pressed', String((b.dataset.style === 'color') === COLOR)); b.addEventListener('click', () => { if (b.getAttribute('aria-pressed') !== 'true') setStyle(b.dataset.style); }); });
  $('b-reboot').addEventListener('click', () => { warmUp(); startBoot({ replay: true }); });
  con = createConsole(cmdApi);
  board = createBoard({ winds: () => (windAt && layerBox('winds').checked ? { at: windAt, t: simMin() } : null), space: spaceLines, clocks: () => clocks(simMs, homeR && { name: home.name, off: homeR.off }), rain: () => layerBox('rain').checked && world.st.rain, hazards: () => (layerBox('hazards').checked ? world.hazards() : []), traffic: () => (layerBox('airtraffic').checked ? realTraffic : []), home: () => homeR && home, fighters, E: () => E, fleet: () => fleetLayer, simMin: () => simMin(), delivered: (t) => hud?.ledger()?.deliveredBy(t) || 0, waiting, ack });
  addEventListener('click', (e) => { const b = e.target.closest?.('[data-goto]'); if (b) setPage(Number(b.dataset.goto)); });
  addEventListener('keydown', (e) => { if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'range') return; if (e.metaKey || e.ctrlKey || e.altKey || !$('auth').hidden) return; if (e.code === 'KeyB') setPage(page === 11 ? 1 : 11); if (e.code === 'KeyM') setPage(page === 12 ? 1 : 12); if (e.code === 'KeyW') setPage(page === 13 ? 1 : 13); if (e.code === 'KeyA') setPage(page === 14 ? 1 : 14); });
  $('traffic').addEventListener('click', (e) => { if (e.target.dataset.ack) ack(e.target.dataset.ack); });
  $('ack-all').addEventListener('click', () => { for (const m of waiting(simMin())) acked.add(m.key); acknowledged(); });
  const order = (type) => giveOrder({ type, base: $('cmd-base').value, hours: Number($('cmd-hours').value) });
  $('cmd-close').addEventListener('click', () => order('close'));
  $('cmd-storm').addEventListener('click', () => order('storm'));
  $('cmd-recall').addEventListener('click', () => { $('cmd-status').textContent = selected?.kind === 'jet' ? '' : 'Select a jet on the globe first.'; if (selected?.kind === 'jet') recall(selected.obj); });
  $('cmd-cancel').addEventListener('click', () => cancelOrder());
  $('ev-list').addEventListener('click', (e) => { const li = e.target.closest('li[data-k]'); if (li) hud.jump(evs[Number(li.dataset.k)]); });
  $('tr-form').addEventListener('submit', (e) => { e.preventDefault(); searchTown($('tr-in').value); });
  $('tr-list').addEventListener('click', (e) => { const li = e.target.closest('li[data-k]'); if (li) track(found[Number(li.dataset.k)]); });
  $('tr-card').addEventListener('click', (e) => { const w = e.target.dataset.go; if (w) goTracked(w); });
  const q = Number(new URLSearchParams(location.search).get('page')); setPage(q >= 1 && q <= 15 ? q : 1);
  $('b-replay').addEventListener('click', startReplay); $('b-wall').addEventListener('click', startWall); initScreens(); $('b-print').addEventListener('click', () => print()); $('b-printmap').addEventListener('click', printMap); $('b-room').addEventListener('click', toggleRoom); getJSON('./data/borders.json').then((r) => { coast = splitBorders(r).coast; }); initLinks({ known: (c) => !!E?.bases.some((b) => b.code === c), open: openRef }); $('b-off').addEventListener('click', () => cmdApi.off());
  $('cell-info').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeCard(); }); $('tt-close').addEventListener('click', () => teletype?.dismiss());
  addEventListener('keydown', (e) => { if (e.key !== 'Escape' || e.defaultPrevented || e.target.id === 'cmd-in' || !$('auth').hidden) return; if (!$('cell-info').hidden) closeCard(); else teletype?.dismiss(); }); $('b-radio').addEventListener('click', toggleRadio); $('b-teletype').addEventListener('click', toggleTeletype); $('b-teletype').setAttribute('aria-pressed', String(ttPref()));
  $('home-row').addEventListener('click', (e) => { if (e.target.dataset.home) setHome(e.target.dataset.home === 'set' ? tracked?.p || null : null); }); for (const id of ['world', 'air']) $(id).addEventListener('click', flyRow); windows = initWindows();
  $('b-windows').addEventListener('click', () => windows.reset());
}

// ---------------- F5: tonight's events and the commander's orders
let evs = [];
const EVENT_KINDS = new Set(['forecast', 'closed', 'reopened', 'fault', 'abort', 'eject', 'rescue', 'scene', 'rescued', 'alert', 'missed', 'grounded', 'moved', 'behind', 'wxmove', 'home', 'escort']);
function renderEvents() {
  if (!hud) return;
  const T = E.totals;
  evs = hud.feed().filter((e) => EVENT_KINDS.has(e.kind));
  $('ev-tiles').innerHTML = [['Bases closed', T.closures, `${T.diversions} aircraft diverted`], ['Jets lost', T.failures, `${T.ejections} crew ejected`], ['Jets held', T.grounded, 'at closed bases'], ['Spare flights', T.spare_flights, `${T.spares_used} of ${T.jet_spares} spares used`]]
    .map(([l, v, x]) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${x}</div></div>`).join('');
  $('ev-list').innerHTML = evs.map((e, k) => `<li data-k="${k}" tabindex="0" class="lvl-${e.level}"><span>${zulu(E.time_base_utc, e.t)}</span><span class="ic">${{ caution: 'CTN', warning: 'WRN' }[e.level] || ''}</span><span>${e.text}</span></li>`).join('') || '<li>NO EVENTS TONIGHT.</li>';
  const sel = $('cmd-base');
  if (sel.options.length !== E.bases.length) { sel.innerHTML = E.bases.map((b) => `<option>${b.code}</option>`).join(''); sel.dispatchEvent(new Event('refresh')); }
  const L = sc.orders?.value || [];
  $('cmd-list').innerHTML = L.map((o) => `<li>${orderText(o)}</li>`).join('') || '<li class="muted">No orders given.</li>';
}
let evShown = -1;
function renderEventsNow(t) { // events still to come are dimmed
  const n = evs.filter((e) => e.t <= t).length; if (n === evShown && $('ev-list').dataset.n === String(evs.length)) return;
  evShown = n; $('ev-list').dataset.n = evs.length;
  [...$('ev-list').children].forEach((li, k) => { li.style.color = evs[k] && evs[k].t > t ? 'var(--dgrey)' : ''; });
}
const orderText = (o) => `${zulu(E.time_base_utc, o.t)} ${o.type === 'recall' ? `RECALL JET OF SECTOR ${o.sector + 1}` : `${o.type === 'storm' ? 'STORM AT' : 'CLOSE'} ${o.base} FOR ${o.hours} H`}`;
let replanning = false;
async function replan(msg) {
  replanning = true; $('cmd-status').textContent = 'REPLANNING';
  try {
    const before = E.totals, res = await engine('run', sc), was = selected && { kind: selected.kind, id: selected.obj.id };
    applyResult(res);
    if (was) { const o = { jet: fleetLayer.jets, spare: fleetLayer.jets, tanker: fleetLayer.tankers, base: fleetLayer.bases }[was.kind]?.find((x) => x.id === was.id && (x.kind || was.kind) === was.kind); if (o) { selected = { kind: was.kind, obj: o }; showSelected(); } }
    const T = E.totals, d = (a, b, w) => (a === b ? null : `${a > b ? '+' : ''}${fmtBig(a - b)} ${w}`);
    const diff = [d(T.grounded, before.grounded, 'jets held'), d(T.diversions, before.diversions, 'diversions'), d(T.spare_flights, before.spare_flights, 'spare flights'), d(T.missed_homes, before.missed_homes, 'homes missed')].filter(Boolean).join(', ');
    const out = `${msg} ${diff || 'No flight had to change'}.`;
    const given = sc.orders?.value.at(-1); if (given && msg === 'Order given.') { orderResults.set(given, `${(diff || 'NO FLIGHT HAD TO CHANGE').toUpperCase()}.`); traffic = null; renderTraffic(true); }
    $('cmd-status').textContent = out; return out;
  } finally { replanning = false; }
}
function giveOrder(o) {
  if (replanning) return 'REPLANNING. STAND BY.';
  sc.orders ??= { value: [], unit: '', note: 'Commander orders' };
  sc.orders.value.push({ ...o, t: Math.round(simMin()) });
  return replan('Order given.');
}
function cancelOrder() {
  if (replanning) return 'REPLANNING. STAND BY.';
  if (!sc.orders?.value.length) { $('cmd-status').textContent = 'No orders to cancel.'; return 'No orders to cancel.'; }
  sc.orders.value.pop(); return replan('Order cancelled.');
}
function recall(jet) {
  const it = fleetLayer.jetStatus(jet, simMin()).it;
  if (!it?.s || it.s.failed || it.s.t_end <= simMin()) { const m = `${callSign.jet(jet.id)} is not flying a sector now.`; $('cmd-status').textContent = m; return m; }
  return giveOrder({ type: 'recall', sector: it.s.id });
}

// ---------------- message traffic, acknowledgements and launch authorization (ops.js)
let board = null, traffic = null, trafficKey = '', authorizedAt = null;
const acked = new Set(), orderResults = new Map();
const messages = () => (traffic ??= E ? buildTraffic(E, { orders: sc.orders?.value || [], results: orderResults, authorized: authorizedAt }) : []);
const waiting = (t) => messages().filter((m) => m.ack && m.t <= t && !acked.has(m.key));
const markUrgent = (t) => hud?.markUrgent(new Set(waiting(t).filter((m) => m.alert).map((m) => Math.round(m.t))));
function acknowledged() { renderTraffic(true); board.draw(true); markUrgent(simMin()); deskKey = ''; renderDesk(simMin()); }
function ack(key) { acked.add(key); acknowledged(); }
function renderTraffic(force = false) {
  if (page !== 12 || !E) return;
  const M = messages().filter((m) => m.t <= simMin()), key = `${M.length}|${acked.size}|${traffic.length}`;
  if (!force && key === trafficKey) return; trafficKey = key;
  $('traffic').innerHTML = M.slice(-40).reverse().map((m) => `<div class="msg ${m.prec}"><pre>${messageLines(m, E.time_base_utc).join('\n')}</pre>${!m.ack ? '' : acked.has(m.key) ? '<div>ACKNOWLEDGED</div>' : `<div class="wait${m.alert ? ' blink' : ''}">AWAITING ACKNOWLEDGEMENT <button data-ack="${m.key}">Acknowledge</button></div>`}</div>`).join('') || '<p>NO MESSAGES YET.</p>';
}
// two codes from tonight's card, one for each officer. There is no way round it: until both are right the clock is held
// and the rest of the page is covered and inert. On Christmas the clock then picks up the real time.
function gate(on) {
  cover('auth', on);
}
function cover(id, on) { $(id).hidden = !on; for (const el of document.body.children) if (![id, 'boot'].includes(el.id)) el.inert = on; }
addEventListener('keydown', (e) => {
  if ($('auth').hidden || !$('boot').hidden || e.metaKey || e.ctrlKey || e.altKey || $('auth').contains(e.target)) return;
  e.preventDefault(); e.stopImmediatePropagation(); (['auth-a', 'auth-b'].map($).find((x) => !x.disabled))?.focus();
}, true);
function authorize(start = true) {
  const el = $('auth'), a = $('auth-a'), b = $('auth-b'), msg = $('auth-msg'), codes = authCodes(E), rows = checklist(E);
  setPlaying(false); gate(true); a.value = b.value = ''; a.disabled = false; b.disabled = true;
  $('auth-text').innerHTML = `<b>TOP SECRET NOFORN</b>\n\nNORAD CMOC\n<b>LAUNCH AUTHORIZATION</b>\n\nTIME ............... <span id="auth-time"></span>\n${rows.map((r) => (r.ok ? r.text : `<span class="warn">${r.text}</span>`)).join('\n')}\n\nTWO PERSON RULE. ENTER BOTH CODES.\n\nCARD   A <b>${codes[0]}</b>   B <b>${codes[1]}</b>\n\n`;
  msg.textContent = '\n'; a.focus();
  const real = () => (liveWanted ? liveNow() : null), clock = () => { const r = real(); if (r !== null) { followReal(r); tick(); } $('auth-time').textContent = zulu(E.time_base_utc, simMin(), { seconds: r !== null }); };
  clock(); const timer = setInterval(clock, 1000);
  const close = () => { clearInterval(timer); gate(false); el.onsubmit = el.onkeydown = null; document.activeElement?.blur(); };
  const check = () => {
    const box = a.disabled ? b : a, want = codes[a.disabled ? 1 : 0];
    if (box.disabled) return;
    if (box.value.trim().toUpperCase() !== want) { msg.textContent = '\nCODE NOT VALID. ENTER IT AGAIN.'; box.select(); return; }
    box.disabled = true;
    if (box === a) { msg.textContent = '\nCODE A VALID.'; b.disabled = false; b.focus(); return; }
    // with the jets already up (Christmas, opened late) there is no launch left to order, so no message goes out
    if (simMin() < Math.min(...E.sectors.map((s) => s.t_depart))) { authorizedAt = simMin(); traffic = null; }
    msg.textContent = `\nCODE B VALID. AUTHORIZED ${dtg(E.time_base_utc, simMin())}.`;
    setTimeout(() => {
      close(); globe.drawIn(); const go = () => { if (start && !(liveWanted && goLive())) { startCountdown(); setPlaying(true); } };
      if (lastWatch && Date.now() - lastWatch.at >= AWAY_MS) showBrief(lastWatch, go); else go();
    }, 1200);
  };
  el.onsubmit = (e) => { e.preventDefault(); check(); };
  el.onkeydown = (e) => { e.stopPropagation(); if (/^F\d+$/.test(e.key)) e.preventDefault(); };
}

// ---------------- F8: the Santa tracker
let places = null, found = [], tracked = null;
function toggleRadio() {
  if (!radio.on && !radio.available()) return 'NO LOCAL VOICE ON THIS COMPUTER';
  radio.set(!radio.on); $('b-radio').setAttribute('aria-pressed', String(radio.on)); return `RADIO ${radio.on ? 'ON' : 'OFF'}`;
}
async function searchTown(text) {
  const ll = text.trim().match(/^(-?\d+(?:\.\d+)?)[ ,]+(-?\d+(?:\.\d+)?)$/);
  if (ll && Math.abs(ll[1]) <= 90 && Math.abs(ll[2]) <= 180) { found = []; $('tr-list').innerHTML = ''; return track({ name: fmt.latlon(+ll[1], +ll[2]), region: '', country: '', lat: +ll[1], lon: +ll[2], pop: 0 }); }
  places ??= (await getJSON('./data/places.json')).places;
  found = findPlaces(places, text);
  $('tr-list').innerHTML = found.length > 1 ? found.map((p, k) => `<li data-k="${k}" tabindex="0">${placeName(p)}</li>`).join('') : '';
  if (!found.length) { tracked = null; $('tr-card').textContent = ''; $('tr-list').innerHTML = '<li class="lvl-caution">NOT FOUND. TRY LAT, LON.</li>'; return null; }
  return track(found[0]);
}
const placeName = (p) => [p.name, p.region !== p.name && p.region, p.country].filter(Boolean).join(', ');
const localAt = (t, off) => { const c = localClock(Math.floor(t), off); return `${c.text} on ${24 + c.day} Dec`; };
function track(p) { tracked = { p }; renderTrack(); return tracked.r; }
function renderTrack() {
  homeRow();
  if (!tracked || !result) return;
  const r = tracked.r = trackPlace(tracked.p, { data, homes: result.homes, routes, E });
  if (!r) { $('tr-card').textContent = `No homes to visit near ${placeName(tracked.p)}.`; return; }
  $('tr-card').innerHTML = `<b>${placeName(r.place)}</b><br><span class="big">${r.t == null ? 'MISSED' : zulu(E.time_base_utc, r.t)}</span> ${r.t == null ? '' : `(${localAt(r.t, r.off)} local)`}<br>
    <span id="tr-now"></span><br>${r.t == null ? '' : `Sector ${r.sector + 1}<br>`}${r.who ? `Aircraft: <b>${r.who}</b>${r.spare != null ? ' (SPARE)' : ''}<br>` : ''}
    <span class="muted">WINDOW ${zulu(E.time_base_utc, r.open)} TO ${zulu(E.time_base_utc, r.close)}</span><br>
    <button data-go="now">Aircraft</button> <button data-go="then">Go to time</button>`;
  renderTrackNow(simMin());
}
function homeRow() { $('home-row').innerHTML = `<span class="lbl">Home</span>${home ? `<span>${esc(placeName(home))}</span> <button data-home="off">Clear</button>` : tracked?.r ? '<button data-home="set">Set home</button>' : '<span>NONE</span>'}`; }
function renderTrackNow(t) {
  const el = $('tr-now'), r = tracked?.r; if (!el || !r || r.t == null) return;
  const d = r.t - t, s = Math.max(0, Math.floor(Math.abs(d) * 60)), hms = `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`;
  el.textContent = d > 0 ? `T-${hms}` : 'DELIVERED';
}
function goTracked(when) {
  const r = tracked?.r; if (!r) return;
  const tg = r.spare != null ? { kind: 'spare', id: r.spare } : { kind: 'jet', id: r.jet };
  if (when === 'then' && r.t != null) hud.jump({ t: r.release_t, target: { kind: 'point', lat: r.place.lat, lon: r.place.lon } });
  const obj = fleetLayer.jets.find((j) => (tg.kind === 'spare' ? j.id === `S${tg.id + 1}` : j.kind === 'jet' && j.id === tg.id));
  if (obj) { selected = { kind: obj.kind, obj }; showSelected(); }
  if (when === 'now') { const p = hud.posOf(tg, simMin()); if (p) hud.flyDir(p, 1.9); }
}

// ---------------- the command line
function resolve(tg) {
  const F = fleetLayer, S = supportLayer.items, of = (kind, obj) => (obj ? { kind, obj } : null);
  if (tg.kind === 'jet') return of('jet', F.jets.find((j) => j.kind === 'jet' && j.id === tg.n - 100)) || of('spare', F.jets.find((j) => j.id === `S${tg.n - 100 - E.jets.length}`));
  if (tg.kind === 'tanker') return of('tanker', F.tankers.find((j) => j.id === tg.n));
  if (tg.kind === 'base') return of('base', F.bases.find((b) => b.code === tg.code));
  if (tg.kind === 'e25') return of('e25', (S.e25 || []).find((e) => e.ac === tg.n && simMin() >= e.so.t_dep && simMin() <= e.so.t_arr) || (S.e25 || []).find((e) => e.ac === tg.n));
  return of(tg.kind, (S[{ rq24: 'rq', tinsel: 'tin', hh28: 'hh' }[tg.kind]] || []).find((o) => o.id === tg.n));
}
const plain = (html) => { const d = document.createElement('div'); d.innerHTML = html.replace(/<br\s*\/?>/g, '\n').replace(/<button.*?<\/button>/g, ''); return d.textContent.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean); };
const layerBox = (n) => document.querySelector(`#layers input[name="${n}"]`);
const cmdApi = {
  async goto({ target }) {
    if (target.kind === 'town') { const r = await searchTown(target.text); if (!r) return `No aircraft, base or town called ${target.text}`; hud.flyDir(latLonDir(r.place), 1.8); return `${placeName(r.place)}. For the delivery time: TRACK ${r.place.name}`; }
    const o = resolve(target); if (!o) return `${target.text} is not in tonight's fleet`;
    selected = o; showSelected();
    const p = hud.posOf(hud.asTarget(o), simMin()); if (p) hud.flyDir(p, 1.9);
    return p ? `Going to ${target.text}` : `${target.text} is not flying now. STATUS ${target.text} for details`;
  },
  status({ target }) { const o = target.kind !== 'town' && resolve(target); if (!o) return `Unknown: ${target.text}`; selected = o; showSelected(); return plain($('cell-info').innerHTML); },
  time({ day, min }) {
    if (min == null) return zulu(E.time_base_utc, simMin());
    const lo = (t0 - Date.parse(data.meta.time_base_utc)) / 60e3, hi = (t1 - Date.parse(data.meta.time_base_utc)) / 60e3;
    const opts = [-1, 0, 1, 2].map((d) => d * 1440 + min).filter((t) => t >= lo && t <= hi && (day == null || Math.floor(t / 1440) + 24 === day));
    if (!opts.length) return `Outside the night (${utcLabel(lo)} to ${utcLabel(hi)})`;
    const t = opts.reduce((a, b) => (Math.abs(b - simMin()) < Math.abs(a - simMin()) ? b : a));
    live = false; simMs = Date.parse(data.meta.time_base_utc) + t * 60e3; tick(); return `Time is ${zulu(E.time_base_utc, t)}`;
  },
  live() { return goLive() ? `REAL TIME, ${zulu(E.time_base_utc, simMin(), { seconds: true })}` : 'REAL TIME RUNS ON 24 AND 25 DEC'; },
  play() { setPlaying(true); return 'Running'; }, pause() { setPlaying(false); return 'Stopped'; }, speed({ n }) { setSpeed(n); return `Speed ${n}x`; },
  cam({ mode }) { setPage(1); hud.setCam(mode); return `Camera ${mode}`; },
  async track({ town }) { const r = await searchTown(town); if (!r) return `${town}: not on the town list`; setPage(8); return r.t == null ? `${placeName(r.place)}: missed tonight` : `${placeName(r.place)}: ${zulu(E.time_base_utc, r.t)}, ${r.who}`; },
  layer({ name, on }) { const cb = layerBox(name); cb.checked = on; applyLayer(cb); return `${Object.keys(MAP_LAYERS).find((k) => MAP_LAYERS[k] === name)} ${on ? 'on' : 'off'}`; },
  order({ type, base, hours }) { return E.bases.some((b) => b.code === base) ? giveOrder({ type, base, hours }) : [`No base ${base}. Bases:`, E.bases.map((b) => b.code).join(' ')]; },
  recall({ n }) { const o = resolve({ kind: 'jet', n }); return o?.kind === 'jet' ? recall(o.obj) : `No jet SLEIGH ${n} to recall`; },
  orders() { const L = sc.orders?.value || []; return L.length ? L.map(orderText) : 'No orders given'; }, cancel: () => cancelOrder(),
  async night({ n }) {
    if (n === null) return $('ev-source').textContent;
    if (isChristmas() && !query('seed')) return 'NOT ON 24 AND 25 DEC. BASES CLOSE ON ACTUAL WEATHER.';
    if (replanning) return 'REPLANNING. STAND BY.';
    if (sc.orders) sc.orders.value = [];
    useNight(n || drawNight()); orderResults.clear(); acked.clear(); printed.clear(); ttLast = null; const out = await replan(`NIGHT ${night.n}.`); renderSource(); return out;
  },
  async home({ town }) {
    if (!town) return homeR ? $('home-line').textContent : 'NO HOME SET';
    if (town === 'OFF') { setHome(null); return 'HOME CLEARED'; }
    const x = await searchTown(town); if (!x) return `${town}: NOT FOUND`; setHome(x.place); return $('home-line').textContent;
  },
  replay() { con.close(); startReplay(); return null; }, report() { setPage(15); return null; }, map() { con.close(); setPage(15); $('aftermap').scrollIntoView(); return null; }, room: () => toggleRoom(), wall() { startWall(); return null; }, radio: () => toggleRadio(), teletype: () => toggleTeletype(),
  off() { con.close(); setPlaying(false); saveWatch(); switchOff(); return null; },
  brief() { if (!lastWatch) return 'NO PREVIOUS WATCH'; const p = playing, l = live; con.close(); setPlaying(false); showBrief(lastWatch, () => { if (l) goLive(); else setPlaying(p); }); return null; },
  weather() { setPage(13); return null; }, air() { setPage(14); return null; }, windows() { windows.reset(); return 'WINDOWS PUT BACK'; },
  sheet({ n }) { if (n) { const j = fleetLayer.jets.find((x) => x.kind === 'jet' && x.id === n - 100); if (!j) return `SLEIGH ${n}: NOT IN TONIGHT'S FLEET`; sheetId = j.id; } else if (selected?.kind === 'jet') sheetId = selected.obj.id; con.close(); setPage(16); return null; },
  radar({ site: name }) { const s = name ? SITES.find((x) => x.name.startsWith(name)) : site; if (!s) return ['SITES', SITES.map((x) => x.name).join('  ')]; pickSite(s); con.close(); setPage(17); return null; },
  forecast() { con.close(); setPage(19); return null; }, ceiling() { con.close(); setPage(20); return null; },
  winds() { const cb = layerBox('winds'); cb.checked = !cb.checked; applyLayer(cb); return `WINDS ${cb.checked ? 'ON. 24 KM' : 'OFF'}`; },
  log() { con.close(); setPage(18); return null; }, tear, call: ({ base }) => telephone(base),
  board() { setPage(11); return null; }, polar() { setPage(11); board.setPolar(); return `POLAR ${board.polar ? 'ON' : 'OFF'}`; }, traffic() { setPage(12); return null; }, authorize() { con.close(); authorize(); return null; },
  ack() { const m = waiting(simMin()).at(-1); if (!m) return 'NOTHING TO ACKNOWLEDGE'; ack(m.key); return `ACKNOWLEDGED NR ${String(m.nr).padStart(4, '0')} ${m.subj}`; },
  storms() { return E.closures.length ? E.closures.map((c) => `${E.bases[c.base].code.padEnd(11)}${zulu(E.time_base_utc, c.t0)} to ${zulu(E.time_base_utc, c.t1)} ${c.cause === 'storm' ? 'STORM' : 'ORDER'}`) : 'No bases closed tonight'; },
  style({ name }) { setTimeout(() => setStyle(name), 300); return `STYLE ${name.toUpperCase()}. RELOADING.`; },
  monitor({ name }) { pickMonitor(name); return `Monitor: ${monitor === 'ega' ? 'WHITE' : monitor.toUpperCase()}`; }, page({ n }) { setPage(n); }, sound() { setSound(!speaker.on); return `Speaker ${speaker.on ? 'on' : 'off'}`; },
  async export() { await exportSummary(); return 'Printed to silent-night-mission-summary.png'; }, reboot() { con.close(); warmUp(); startBoot({ replay: true }); },
  dir() { return ['1 GLOBE     2 TONIGHT   3 FEED      4 FLEET     5 EVENTS    6 LOGISTICS', '7 REALISM   8 LOOKUP    9 CHECKS   10 SETUP    11 BOARD    12 MESSAGES', '13 WEATHER   14 AIR       15 REPORT    16 AIRCRAFT  17 RADAR     18 LOG', '19 FORECAST  20 CEILING']; },
  ver: () => 'MISSION CONTROL SYSTEM  RELEASE 4.2', date: () => `Simulated date is ${zulu(E.time_base_utc, simMin()).slice(0, 6)}`,
};
const latLonDir = (p) => latLonToXYZ(p.lat, p.lon, 1);

// test hook for automated browser checks (read-only use)
window.__santa = { world, get night() { return night; }, get realTraffic() { return realTraffic; }, get supportLayer() { return supportLayer; }, get fleetLayer() { return fleetLayer; }, get globe() { return globe; }, get result() { return E; }, get breakdown() { return breakdown; }, get mc() { return mc; }, exportSummary, setPage, get page() { return page; }, get con() { return con; }, get tracked() { return tracked?.r; }, get orders() { return sc.orders?.value; }, validateScenario, useScenario, get sc() { return sc; }, simMin: () => simMin() };
