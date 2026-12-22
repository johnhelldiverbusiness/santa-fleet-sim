// The HUD on the globe page. Mission clock, alert feed (from the simulation's
// events only), camera modes, the radar of real nearby aircraft, the refuel close-up with the real models, sound,
// count-up numbers and the display settings. Reads the app's state through `ctx`; changes no simulation numbers.
import * as THREE from 'three';
import { buildLedger, buildFeed, zulu, hhmmZ, localClock, callSign, fmt } from './feed.js';
import { latLonToXYZ } from './geo.js';
import { ink, scale } from './ui.js';
import { speaker, setSound } from './sound.js';

const $ = (id) => document.getElementById(id);
const ICON = { info: '[i]', caution: '[!]', warning: '[X]' };
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const pref = (k, d) => { const v = localStorage.getItem(`osn.${k}`); return v === null ? d : v === '1'; };
const setPref = (k, on) => localStorage.setItem(`osn.${k}`, on ? '1' : '0');

// ------------------------------------------------------------------ the HUD
export function createHud(ctx) {
  const { globe, sc, data } = ctx;
  const base = data.meta.time_base_utc;
  const sound = speaker;
  const st = { feed: [], ledger: null, shown: -1, lastT: null, cam: 'free', follow: null, cine: null, refuel: null };
  const body = document.body;
  let rc = null; // the refuel close-up (built on first use)

  // ---- display settings
  const toggles = {
    scanlines: [pref('scan', true), (on) => body.classList.toggle('no-fx', !on)],
    bloom: [pref('glow', true), (on) => { body.classList.toggle('glow', on); globe.setGlow(on); rc?.crt.set({ glow: on ? 0.3 : 0 }); }],
    motion: [pref('calm', matchMedia('(prefers-reduced-motion: reduce)').matches), (on) => { body.classList.toggle('reduce-motion', on); globe.setAuroraMotion(!on); }],
    sound: [speaker.on, (on) => { if (on !== speaker.on) setSound(on); }],
  };
  const keyOf = { scanlines: 'scan', bloom: 'glow', motion: 'calm' };
  for (const [name, [on, apply]] of Object.entries(toggles)) {
    const b = $(`fx-${name}`); if (!b) continue;
    b.setAttribute('aria-pressed', String(on)); apply(on);
    b.addEventListener('click', () => {
      const v = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(v)); apply(v);
      if (keyOf[name]) setPref(keyOf[name], v);
    });
  }
  window.addEventListener('sound', (e) => $('fx-sound').setAttribute('aria-pressed', String(e.detail)));
  const calm = () => body.classList.contains('reduce-motion');

  // ---- camera: smooth moves (instant in calm mode)
  let tween = null;
  function flyDir(dir, dist = 2.4) {
    const to = new THREE.Vector3(...dir).normalize().multiplyScalar(dist);
    if (calm()) { globe.camera.position.copy(to); globe.controls.target.set(0, 0, 0); return; }
    tween = { from: globe.camera.position.clone(), to, t0: performance.now(), dur: 900 };
  }
  const posOf = (target, t) => {
    const F = ctx.fleet();
    if (!target || !F) return null;
    const P = F.positions;
    const pick = (arr, list, pred) => { const k = list.findIndex(pred); if (k < 0) return null; const p = arr.slice(k * 3, k * 3 + 3); return Math.hypot(...p) > 0.5 ? p : null; };
    if (target.kind === 'jet') return pick(P.jets, F.jets, (j) => j.kind === 'jet' && j.id === target.id) || (target.lat != null ? latLonToXYZ(target.lat, target.lon, 1) : null);
    if (target.kind === 'spare') return pick(P.jets, F.jets, (j) => j.id === `S${target.id + 1}`);
    if (target.kind === 'tanker') return pick(P.tankers, F.tankers, (j) => j.id === target.id);
    const SL = ctx.support?.();
    if (SL && target.obj && ['e25', 'rq24', 'tinsel', 'hh28'].includes(target.kind)) return pick(SL.positions[target.kind], SL.items[{ e25: 'e25', rq24: 'rq', tinsel: 'tin', hh28: 'hh' }[target.kind]], (o) => o === target.obj);
    if (target.kind === 'base') return F.bases[target.id]?.xyz;
    if (target.kind === 'point') return latLonToXYZ(target.lat, target.lon, 1);
    if (target.kind === 'node') { const R = ctx.routes(); return latLonToXYZ(R.cols.lat[target.id], R.cols.lon[target.id], 1); }
    void t; return null;
  };
  const selectTarget = (target) => {
    const F = ctx.fleet(); if (!F || !target) return;
    let obj = null;
    if (target.kind === 'jet') obj = F.jets.find((j) => j.kind === 'jet' && j.id === target.id);
    else if (target.kind === 'spare') obj = F.jets.find((j) => j.id === `S${target.id + 1}`);
    else if (target.kind === 'tanker') obj = F.tankers.find((j) => j.id === target.id);
    else if (target.kind === 'base') obj = F.bases[target.id];
    if (obj) ctx.select({ kind: obj.kind, obj });
  };
  const asTarget = (s) => (s.kind === 'spare' ? { kind: 'spare', id: Number(String(s.obj.id).slice(1)) - 1 } : { kind: s.kind, id: s.obj.id, obj: s.obj });
  const nameOf = (tg) => (tg.kind === 'jet' ? callSign.jet(tg.id) : tg.kind === 'tanker' ? callSign.tanker(tg.id) : tg.kind === 'spare' ? callSign.spare(ctx.E(), tg.id) : tg.kind === 'base' ? ctx.E().bases[tg.id].code
    : tg.kind === 'e25' ? callSign.e25(tg.obj.so.ac) : ['rq24', 'tinsel', 'hh28'].includes(tg.kind) ? callSign[tg.kind](tg.id - 1) : '');
  // the marker: corner brackets and the call sign, on the followed aircraft or else the selected one
  const ret = $('reticle'), retName = ret.querySelector('span');
  function drawReticle() {
    const s = ctx.selected(), tg = st.cam === 'follow' && st.follow ? st.follow : s ? asTarget(s) : null;
    const p = tg && posOf(tg, ctx.simMin());
    if (!p) { ret.hidden = true; return; }
    const v = new THREE.Vector3(...p), c = globe.camera.position;
    const hid = v.clone().normalize().dot(c.clone().sub(v).normalize()) < 0; // over the horizon
    v.project(globe.camera);
    const el = globe.renderer.domElement;
    ret.hidden = hid || Math.abs(v.x) > 1 || Math.abs(v.y) > 1;
    ret.style.transform = `translate(${Math.round(((v.x + 1) / 2) * el.clientWidth)}px, ${Math.round(((1 - v.y) / 2) * el.clientHeight)}px)`;
    const n = nameOf(tg); if (retName.textContent !== n) retName.textContent = n;
  }
  // jump: move time to the event and the camera to what it is about
  function jump(e) {
    ctx.setSimMin(e.t + 0.01);
    const p = posOf(e.target, e.t);
    if (p) flyDir(p, e.target?.kind === 'base' || e.target?.kind === 'node' ? 2.2 : 1.9);
    selectTarget(e.target);
    if (st.cam === 'follow' && (e.target?.kind === 'jet' || e.target?.kind === 'tanker' || e.target?.kind === 'spare')) st.follow = e.target;
  }

  // ---- feed rendering: everything at or before now; rebuilt from scratch when scrubbing backward
  const list = $('feed-list');
  list.addEventListener('click', (ev) => { const li = ev.target.closest('li'); if (li) jump(st.feed[Number(li.dataset.i)]); });
  list.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { const li = ev.target.closest('li'); if (li) jump(st.feed[Number(li.dataset.i)]); } });
  const li = (e, i, fresh) => `<li tabindex="0" data-i="${i}" class="lvl-${e.level}${fresh ? ' fresh' : ''}" ><span class="feed-t">${hhmmZ(base, e.t).slice(0, 5)}</span><span class="ic" aria-label="${e.level}">${ICON[e.level]}</span><span>${esc(e.text)}</span></li>`;
  const upTo = (t) => { let lo = 0, hi = st.feed.length; while (lo < hi) { const m = (lo + hi) >> 1; if (st.feed[m].t <= t) lo = m + 1; else hi = m; } return lo; };
  const MAX = 300;
  function renderFeed(t) {
    const n = upTo(t);
    if (n === st.shown) return;
    if (n < st.shown || st.shown < 0 || n - st.shown > 60) {
      const a = Math.max(0, n - MAX);
      list.innerHTML = st.feed.slice(a, n).map((e, k) => li(e, a + k, false)).join('');
    } else {
      const add = st.feed.slice(st.shown, n);
      list.insertAdjacentHTML('beforeend', add.map((e, k) => li(e, st.shown + k, !calm())).join(''));
      while (list.children.length > MAX) list.firstChild.remove();
      if (ctx.playing()) {
        const worst = add.some((e) => e.level === 'warning') ? 'warning' : add.some((e) => e.level === 'caution') ? 'caution' : null;
        if (worst) sound[worst](); else if (add.some((e) => e.kind === 'station' || e.kind === 'launch')) sound.ping();
      }
    }
    st.shown = n;
    list.scrollTop = list.scrollHeight;
    const warn = st.feed.slice(0, n).filter((e) => e.level !== 'info').length;
    $('feed-count').textContent = `${n} MSGS${warn ? ` ${warn} ALERTS` : ''}`;
  }

  // ---- clock: Zulu, plus the inhabited zone nearest local midnight
  const offs = [...new Set(data.meta.zones.slice(1).filter((z) => z.homes > 0).map((z) => z.off_start))];
  function renderClock(t) {
    $('m-clock').textContent = zulu(base, t, { seconds: false });
    let best = 0, bd = Infinity;
    for (const o of offs) { const lm = (((t + o) % 1440) + 1440) % 1440, d = Math.min(lm, 1440 - lm); if (d < bd) { bd = d; best = o; } }
    const h = Math.trunc(best / 60), m = Math.abs(best % 60);
    $('m-local').innerHTML = `MIDNIGHT <b>UTC${best >= 0 ? '+' : '-'}${Math.abs(h)}${m ? `:${String(m).padStart(2, '0')}` : ''}</b>`;
    if (st.ledger) $('m-done').innerHTML = `DELIVERED <b>${fmt.int(st.ledger.deliveredBy(t))}</b>`;
  }

  // ---- bells every 10 million homes
  let lastBell = 0;
  function bells(t) {
    if (!st.ledger) return;
    const k = Math.floor(st.ledger.deliveredBy(t) / 10e6);
    if (k > lastBell && ctx.playing()) sound.bells();
    lastBell = k;
  }

  // ---- camera modes
  const camBtns = [...document.querySelectorAll('#cam-modes button')];
  function setCam(mode) {
    st.cam = mode;
    camBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cam === mode)));
    globe.controls.autoRotate = mode === 'orbit' && !calm();
    globe.controls.autoRotateSpeed = 0.35;
    if (mode === 'follow') {
      const s = ctx.selected();
      st.follow = s && (s.kind === 'jet' || s.kind === 'tanker') ? { kind: s.kind, id: s.obj.id } : firstAirborne('jet');
      if (st.follow) { selectTarget(st.follow); const p = posOf(st.follow); if (p) flyDir(p, 1.7); }
    }
    if (mode === 'refuel') openRefuel(); else closeRefuel();
    if (mode === 'cinematic') startCinematic(); else { if (st.cine) ctx.caption?.(null); st.cine = null; }
  }
  camBtns.forEach((b) => b.addEventListener('click', () => setCam(b.dataset.cam)));
  window.addEventListener('keydown', (e) => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && !/^(range|checkbox)$/.test(e.target.type)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const m = { Digit0: 'free', Digit1: 'orbit', Digit2: 'follow', Digit3: 'refuel', Digit4: 'cinematic' }[e.code];
    if (m) setCam(m);
  });
  globe.controls.addEventListener('start', () => { tween = null; if (st.cam === 'orbit' || st.cam === 'cinematic') setCam('free'); });
  function firstAirborne(kind) {
    const F = ctx.fleet(), t = ctx.simMin(); if (!F) return null;
    const L = kind === 'jet' ? F.jets : F.tankers;
    const k = L.findIndex((j) => (j.kind === 'jet' || j.kind === 'tanker') && F.current(j, t));
    return k < 0 ? null : { kind, id: L[k].id };
  }
  // cinematic: cut between real moments in the event log
  function moments() {
    const f = st.feed, L = st.ledger, out = [];
    const first = f.find((e) => e.kind === 'first');
    if (first) out.push({ t: first.t + 1, target: first.target, cap: 'FIRST DELIVERY' });
    // busiest minute: the largest homes-delivered rate over 1-min steps
    if (L) {
      let bt = L.tFirst, br = 0;
      for (let t = L.tFirst; t < L.tLast; t += 1) { const r = L.deliveredBy(t + 1) - L.deliveredBy(t); if (r > br) { br = r; bt = t; } }
      out.push({ t: bt, target: { kind: 'point', ...bandPoint(bt) }, cap: `BUSIEST MINUTE · ${fmt.int(br)} HOMES` });
    }
    const fault = f.find((e) => e.kind === 'fault'), spare = f.find((e) => e.kind === 'spare'), storm = f.find((e) => e.kind === 'closed'), eject = f.find((e) => e.kind === 'eject'), scene = f.find((e) => e.kind === 'scene');
    if (fault) out.push({ t: fault.t + 0.5, target: fault.target, cap: fault.text });
    if (spare) out.push({ t: spare.t + 2, target: spare.target, cap: spare.text });
    if (storm) out.push({ t: storm.t + 0.5, target: storm.target, cap: storm.text });
    if (eject) out.push({ t: eject.t + 1, target: eject.target, cap: eject.text });
    if (scene) out.push({ t: scene.t - 4, target: scene.target, cap: scene.text });
    out.sort((a, b) => a.t - b.t);
    const last = f.find((e) => e.kind === 'last');
    if (last) out.push({ t: last.t, target: last.target, cap: 'LAST DELIVERY' });
    return out;
  }
  function bandPoint(t) { // the busiest place: where delivering jets are densest; fallback the midnight meridian at 20° N
    const F = ctx.fleet(); ctx.setSimMin(t);
    if (F) {
      const P = F.positions.jets; let x = 0, y = 0, z = 0, n = 0;
      F.jets.forEach((j, k) => { const it = F.current(j, t); if (it && (it.phase === 'deliver' || it.phase === 'quiet')) { x += P[k * 3]; y += P[k * 3 + 1]; z += P[k * 3 + 2]; n++; } });
      if (n) { const r = Math.hypot(x, y, z); return { lat: (Math.asin(y / r) * 180) / Math.PI, lon: (Math.atan2(z, -x) * 180) / Math.PI - 180 }; }
    }
    return { lat: 20, lon: -((t / 4) % 360) };
  }
  function startCinematic() {
    const ms = moments(); if (!ms.length) return;
    st.cine = { ms, i: -1, next: 0 };
  }
  function stepCinematic(now) {
    const c = st.cine; if (!c || now < c.next) return;
    c.i = (c.i + 1) % c.ms.length; c.next = now + 7000;
    const m = c.ms[c.i];
    ctx.setSimMin(m.t);
    const p = posOf(m.target, m.t);
    if (p) flyDir(p, 1.75);
    selectTarget(m.target);
    ctx.caption?.(`${zulu(base, m.t)}  ${m.cap}`);
  }

  // ---- refuel close-up with the real models, at true scale
  async function openRefuel() {
    const wrap = $('refuel-cam'); wrap.hidden = false;
    if (!rc) {
      const M = await import('./viewer/models.js');
      const { createCRT } = await import('./crt.js');
      const canvas = $('refuel-canvas');
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x000000);
      scene.add(new THREE.HemisphereLight(0xc8ffd8, 0x0a2a14, 3.2));
      const sun = new THREE.DirectionalLight(0xffffff, 3.0); sun.position.set(30, 60, 20); scene.add(sun);
      const rim = new THREE.DirectionalLight(0x7dffad, 1.8); rim.position.set(-40, 10, -30); scene.add(rim);
      const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2000);
      const rig = new THREE.Group(); scene.add(rig);
      const kc = M.toWire(M.buildAircraft(sc, 'kc25')), sr = M.toWire(M.buildAircraft(sc, 'sr72s'));
      M.setReceptacle(sr, true);
      rig.add(kc, sr); kc.position.y = 12;
      const grid = new THREE.GridHelper(1200, 40, 0x0000aa, 0x0000aa); grid.position.y = -40; scene.add(grid);
      const crt = createCRT(renderer);
      rc = { renderer, scene, camera, rig, kc, sr, M, canvas, crt };
    }
    st.refuel = pickRefuel();
  }
  function closeRefuel() { $('refuel-cam').hidden = true; st.refuel = null; }
  function pickRefuel() {
    const F = ctx.fleet(), E = ctx.E(), t = ctx.simMin(); if (!F || !E) return null;
    const live = F.jets.find((j) => j.kind === 'jet' && F.current(j, t)?.phase === 'refuel' && F.current(j, t).req);
    if (live) { const so = E.sorties[F.current(live, t).req.sortie]; return { jet: live.id, tanker: so?.ac, live: true }; }
    const r = E.requests.find((q) => q.t >= t && !q.off) || E.requests[0];
    return r ? { jet: E.sectors[r.sector].jet, tanker: E.sorties[r.sortie]?.ac, live: false, t: r.t } : null;
  }
  function renderRefuel(now) {
    if (!rc || !st.refuel || $('refuel-cam').hidden) return;
    const { renderer, scene, camera, rig, kc, sr, M, canvas, crt } = rc;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const k = scale * (devicePixelRatio || 1);
    if (w && renderer.domElement.width !== Math.round(w * k)) { crt.resize(w, h, k); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    const wob = calm() ? 0 : Math.sin(now / 1400) * 0.6;
    M.setBoom(kc, sc.viewer.boom_angle_deg.value + wob, sc.viewer.boom_length_m.value);
    M.setIR(kc, true, Math.sin(now / 160) > 0 ? 1 : 0.25); // an NVG camera: the IR beacon shows
    rig.updateMatrixWorld(true);
    const tip = rig.worldToLocal(kc.userData.boomTip());
    const rec = rig.worldToLocal(sr.getObjectByName('receptacle').getWorldPosition(new THREE.Vector3()));
    sr.position.add(tip.sub(rec));
    const box = new THREE.Box3().setFromObject(rig), mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
    const a = calm() ? 0.9 : 0.9 + Math.sin(now / 9000) * 0.5, d = size * 0.62;
    camera.position.set(mid.x + Math.cos(a) * d, mid.y + d * 0.28, mid.z + Math.sin(a) * d);
    camera.lookAt(mid);
    crt.render(scene, camera);
    const r = st.refuel;
    $('refuel-cap').textContent = `${r.live ? 'LIVE' : `NEXT ${hhmmZ(base, r.t)}`} ${callSign.tanker(r.tanker)}→${callSign.jet(r.jet)}`;
  }

  // ---- radar: real aircraft within 1,500 km of the selected one; a 96 x 96 EGA display (no gradients, no alpha)
  const rcv = $('radar'), rx = rcv.getContext('2d');
  rcv.width = rcv.height = 96;
  const RANGE_KM = 1500;
  function renderRadar(now) {
    const F = ctx.fleet(), s = ctx.selected(); if (!F) return;
    const W = 96, C = 48, Rr = 46;
    rx.fillStyle = ink('black'); rx.fillRect(0, 0, W, W);
    const px = (x, y, c) => { rx.fillStyle = c; rx.fillRect(Math.round(x), Math.round(y), 1, 1); };
    for (const r of [Rr / 3, (2 * Rr) / 3, Rr]) for (let a = 0; a < 360; a += 360 / (r * 6)) px(C + r * Math.cos((a * Math.PI) / 180), C + r * Math.sin((a * Math.PI) / 180), ink('green'));
    for (let k = -Rr; k <= Rr; k += 2) { px(C + k, C, ink('green')); px(C, C + k, ink('green')); }
    const ang = calm() ? -Math.PI / 2 : ((now / 1000) * 1.6) % (Math.PI * 2);
    for (let k = 0; k <= Rr; k++) px(C + k * Math.cos(ang), C + k * Math.sin(ang), ink('lgreen')); // the sweep line
    let centre = null, label = 'NO TRACK';
    if (s && (s.kind === 'jet' || s.kind === 'tanker' || s.kind === 'spare' || s.kind === 'base')) {
      const tgt = s.kind === 'spare' ? { kind: 'spare', id: Number(String(s.obj.id).slice(1)) - 1 } : { kind: s.kind, id: s.obj.id };
      centre = posOf(tgt, ctx.simMin());
      label = s.kind === 'jet' ? callSign.jet(s.obj.id) : s.kind === 'tanker' ? callSign.tanker(s.obj.id) : s.kind === 'base' ? s.obj.code : callSign.spare(ctx.E(), tgt.id);
    }
    if (!centre) { $('radar-cap').textContent = 'NO TRACK'; return; }
    const c = new THREE.Vector3(...centre).normalize();
    const north = new THREE.Vector3(0, 1, 0).sub(c.clone().multiplyScalar(c.y)).normalize();
    const east = north.clone().cross(c).negate();
    let n = 0;
    const plot = (P, list, bright, dim, size) => {
      list.forEach((obj, k) => {
        const v = new THREE.Vector3(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); if (v.lengthSq() < 0.5) return;
        v.normalize(); const d = Math.acos(Math.min(1, v.dot(c))) * 6371; if (d > RANGE_KM || d < 1) return;
        const dir = v.clone().sub(c.clone().multiplyScalar(v.dot(c))).normalize();
        const x = C + dir.dot(east) * (d / RANGE_KM) * Rr, y = C - dir.dot(north) * (d / RANGE_KM) * Rr;
        // freshly swept blips bright, older ones dim (two palette steps, as a P7 phosphor would fade)
        const a = (Math.atan2(y - C, x - C) + Math.PI * 2) % (Math.PI * 2), behind = (ang - a + Math.PI * 4) % (Math.PI * 2);
        rx.fillStyle = behind < 1.2 ? bright : dim; rx.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size); n++;
      });
    };
    plot(F.positions.bases, F.bases, ink('yellow'), ink('brown'), 2);
    plot(F.positions.tankers, F.tankers, ink('lcyan'), ink('cyan'), 2);
    plot(F.positions.jets, F.jets, ink('white'), ink('lgrey'), 1);
    rx.fillStyle = ink('white'); rx.fillRect(C - 1, C - 1, 3, 3);
    $('radar-cap').textContent = `${label}: ${n}`;
  }

  // ---- count-up for the mission tiles (numbers roll up from 0 on each new night)
  function countUp(root) {
    if (!root || calm()) return;
    root.querySelectorAll('.tile-value').forEach((el) => {
      const txt = el.textContent, m = txt.match(/^([^\d]*)([\d,]+(?:\.\d+)?)(.*)$/s);
      if (!m) return;
      const target = Number(m[2].replace(/,/g, '')), dec = (m[2].split('.')[1] || '').length, comma = m[2].includes(',');
      const t0 = performance.now(), dur = 900;
      const f = (now) => {
        const u = Math.min(1, (now - t0) / dur), x = target * (1 - (1 - u) ** 3);
        const s = comma ? x.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : x.toFixed(dec);
        el.textContent = u < 1 ? `${m[1]}${s}${m[3]}` : txt;
        if (u < 1 && el.textContent !== txt) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
  }

  // ---- per-frame work
  globe.onFrame((now) => {
    const F = ctx.fleet(); if (F) F.pulseBases(calm() ? 0 : now);
    if (tween) {
      const u = Math.min(1, (now - tween.t0) / tween.dur), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
      const a = tween.from.clone().normalize(), b = tween.to.clone().normalize();
      const r = tween.from.length() + (tween.to.length() - tween.from.length()) * e;
      const ang = a.angleTo(b), axis = a.clone().cross(b);
      const d = ang < 1e-6 || axis.lengthSq() < 1e-12 ? b : a.applyAxisAngle(axis.normalize(), ang * e);
      globe.camera.position.copy(d.multiplyScalar(r)); globe.controls.target.set(0, 0, 0);
      if (u >= 1) tween = null;
    }
    if (st.cam === 'follow' && st.follow && !tween) {
      const p = posOf(st.follow, ctx.simMin());
      if (p) {
        const want = new THREE.Vector3(...p).normalize().multiplyScalar(Math.max(1.35, Math.min(2.2, globe.camera.position.length())));
        globe.camera.position.lerp(want, calm() ? 1 : 0.08);
      }
    }
    if (st.cam === 'cinematic') stepCinematic(now);
    if (st.cam === 'refuel' && st.refuel && !st.refuel.live && st.refuel.t < ctx.simMin()) st.refuel = pickRefuel();
    renderRefuel(now);
    renderRadar(now);
    drawReticle();
  });

  return {
    // a new night: rebuild the ledger and the feed from its events
    setNight(E, fleet) {
      const nodeHomes = fleet.nodeHomes?.() || E.plan.homes;
      st.ledger = buildLedger(E, nodeHomes);
      st.feed = buildFeed(E, st.ledger, { zones: data.meta.zones });
      st.shown = -1;
      window.__hud = { feed: st.feed, ledger: st.ledger, setCam, jump, moments, state: st };
      countUp($('m-tiles'));
      if (st.cam === 'cinematic') startCinematic();
      if (st.cam === 'refuel') st.refuel = pickRefuel();
    },
    update(t) { renderClock(t); renderFeed(t); bells(t); },
    clockOnly(t) { renderClock(t); },
    ledger: () => st.ledger, feed: () => st.feed,
    setCam, jump, flyDir, posOf, asTarget, nameOf,
  };
}
