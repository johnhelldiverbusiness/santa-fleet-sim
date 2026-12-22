// The War Room board: a flat outline map with military symbols and track numbers, drawn in EGA pixels like everything
// else. Plots are renewed twice a second, not every frame. The figures around it come from ops.js.
import { splitBorders } from './geo.js';
import { ink, linePixels, whenScaled } from './ui.js';
import { lertcon, boardLines, baseLines } from './ops.js';
import { hhmmZ } from './feed.js';
import { getJSON } from './net.js';
import { at as ringAt } from './rings.js';
import { barb } from './winds.js';

const LAT0 = 84, LAT1 = -58, WORLD = { lon: 11, lat: (LAT0 + LAT1) / 2, k: 1 }, POLE = { lon: 0, lat: 90, k: 1 }, SOUTH = 148; // the polar plot: from above the North Pole, America at the bottom, out to 58 south
// symbols, one character per pixel
const SYM = {
  jet: ['.###.', '#...#', '#...#'], tanker: ['.###.', '#...#', '#####'], e25: ['.###.', '#####', '#...#'],
  home: ['...#...', '..#.#..', '.#...#.', '#######', '.#...#.', '.#####.'], fighter: ['#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
  base: ['####', '#..#', '#..#', '####'], shut: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'], rescue: ['..#..', '..#..', '#####', '..#..', '..#..'], down: ['.###.', '#...#', '#.#.#', '#...#', '.###.'],
};
const latLon = (p) => { const r = Math.hypot(...p); return [(Math.asin(p[1] / r) * 180) / Math.PI, (Math.atan2(-p[2], p[0]) * 180) / Math.PI]; };

// flat map or polar plot: a place to map units (degrees), y down, and back
export const unit = (lat, lon, polar) => { if (!polar) return [lon, -lat]; const a = ((lon + 100) * Math.PI) / 180; return [(90 - lat) * Math.sin(a), (90 - lat) * Math.cos(a)]; };
export const back = (u, v, polar) => (polar ? [90 - Math.hypot(u, v), (((Math.atan2(u, v) * 180) / Math.PI - 100 + 540) % 360) - 180] : [-v, u]);
export function createBoard(ctx) {
  const $ = (id) => document.getElementById(id), root = $('board'), cv = $('board-map'), g = cv.getContext('2d');
  const still = document.createElement('canvas'), text = document.createElement('canvas'), tx = text.getContext('2d', { willReadFrequently: true });
  let lines = null, W = 0, H = 0, view = WORLD, stillKey = '', timer = null, last = 0, lastT = NaN, manual = null, hidden = null, plots = [], rowsUnder = 11, polar = localStorage.getItem('osn.polar') === '1'; if (polar) view = POLE;
  const home0 = () => (polar ? POLE : WORLD), px = () => (polar ? (H / 2 - 1) / SOUTH : W / 360) * view.k;
  getJSON('./data/borders.json').then((rings) => { lines = splitBorders(rings); stillKey = ''; draw(true); });
  const xy = (lat, lon) => { if (polar) { const [u, v] = unit(lat, lon, true), [u0, v0] = unit(view.lat, view.lon, true), s = px(); return [W / 2 + (u - u0) * s, H / 2 + (v - v0) * s]; } const s = (W / 360) * view.k; return [W / 2 + ((((lon - view.lon) % 360) + 540) % 360 - 180) * s, H / 2 - (lat - view.lat) * s]; };

  function size() {
    if (root.hidden) return;
    const w = $('board-left').clientWidth, h = Math.min(polar ? Infinity : Math.round((w * (LAT0 - LAT1)) / 360), Math.max(70, $('board-left').clientHeight - 14 - rowsUnder * 14 - 2));
    if (w === W && h === H) return;
    W = w; H = h; for (const c of [cv, still, text]) { c.width = W; c.height = H; }
    cv.style.width = `${W}px`; cv.style.height = `${H}px`; stillKey = '';
  }
  function drawStill() {
    const wind = ctx.winds?.();
    const key = [view.lon.toFixed(2), view.lat.toFixed(2), view.k, polar, W, H, ink('lgrey'), !!lines, ctx.rain()?.as_of, ctx.hazards().length, ctx.hazards()[0]?.from, wind ? Math.round(wind.t / 60) : ''].join();
    if (key === stillKey) return; stillKey = key;
    const c = still.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    const seg = (s, step = 1) => {
      const [x0, y0] = xy(s[1], s[0]), [x1, y1] = xy(s[3], s[2]);
      if (polar && Math.min(s[1], s[3]) < 90 - SOUTH) return;
      if ((!polar && Math.abs(x1 - x0) > W / 2) || Math.max(x0, x1) < 0 || Math.min(x0, x1) > W || Math.max(y0, y1) < 0 || Math.min(y0, y1) > H) return;
      let n = 0; linePixels(x0, y0, x1, y1, (x, y) => { if (n++ % step === 0) c.fillRect(x, y, 1, 1); });
    };
    c.fillStyle = ink('dgrey');
    const d = view.k > 2 ? 10 : 30;
    for (let lon = -180; lon < 180; lon += d) for (let lat = polar ? -55 : -90; lat < (polar ? 80 : 90); lat += 5) seg([lon, lat, lon, lat + 5], 6);
    for (let lat = -60; lat <= 80; lat += d) for (let lon = -180; lon < 180; lon += 5) seg([lon, lat, lon + 5, lat], 6);
    const L = ctx.rain()?.levels, s0 = px(), c0 = unit(view.lat, view.lon, polar); // rain: a hatch, yellow where it is heavy
    if (L) for (let y = 1; y < H; y += 3) for (let x = y % 2; x < W; x += 4) {
      const [lat, l0] = back(c0[0] + (x - W / 2) / s0, c0[1] + (y - H / 2) / s0, polar), lon = (((l0 + 180) % 360) + 360) % 360, k = lat < 90 && lat > (polar ? 90 - SOUTH : -90) ? L[Math.min(359, Math.floor((90 - lat) * 2)) * 720 + Math.min(719, Math.floor(lon * 2))] : 0;
      if (k) { c.fillStyle = ink(k % 3 === 0 ? 'yellow' : 'dgrey'); c.fillRect(x, y, 2, 1); }
    }
    c.fillStyle = ink('lgrey'); for (const h of ctx.hazards()) for (let i = 0; i + 1 < h.ring.length; i++) seg([h.ring[i][0], h.ring[i][1], h.ring[i + 1][0], h.ring[i + 1][1]], 3);
    if (wind) { // a barb about every 30 pixels
      c.fillStyle = ink('lgrey'); const s = px(), step = [2, 5, 10, 15, 20, 30].find((x) => x * s >= 30) || 30;
      for (let lat = -50; lat <= 80; lat += step) for (let lon = -180; lon < 180; lon += step) {
        if (polar && lat > 70 && lon % (step * 3)) continue; const [x, y] = xy(lat, lon); if (x < 0 || y < 0 || x > W || y > H) continue;
        const [x1, y1] = xy(lat + 0.5, lon), l = Math.hypot(x1 - x, y1 - y) || 1, nx = (x1 - x) / l, ny = (y1 - y) / l, to = (e, n) => [x + 14 * (e * -ny + n * nx), y + 14 * (e * nx + n * ny)];
        for (const [a, b, d, e] of barb(wind.at('uc', lat, lon, wind.t), wind.at('vc', lat, lon, wind.t), lat < 0)) linePixels(...to(a, b), ...to(d, e), (i, j) => c.fillRect(i, j, 1, 1));
      }
    }
    if (!lines) return;
    if (view.k > 2) lines.inland.forEach((s) => seg(s, 2));
    c.fillStyle = ink(view.k > 2 ? 'lgrey' : 'dgrey'); lines.coast.forEach((s) => seg(s));
  }

  // everything to plot: [lat, lon, symbol, colour, label, always labelled]
  function collect(t) {
    const E = ctx.E(), F = ctx.fleet(), out = [], P = F.positions, at = (arr, k) => { const p = [arr[k * 3], arr[k * 3 + 1], arr[k * 3 + 2]]; return Math.hypot(...p) > 0.5 ? latLon(p) : null; };
    const put = (ll, sym, color, label, must = false) => { if (ll) out.push({ ll, sym, color, label, must }); };
    for (const r of E.rescues || []) {
      if (t < r.t || t > r.t_home) continue;
      if (t < r.t_pickup) put([r.at_lat, r.at_lon], 'down', 'lred', 'CREW DOWN', true);
      const h = E.bases[r.home_base], leg = t < r.t_scene ? [r.from_lat, r.from_lon, r.at_lat, r.at_lon, r.t_launch, r.t_scene] : [r.at_lat, r.at_lon, h.lat, h.lon, r.t_pickup, r.t_home];
      const u = Math.max(0, Math.min(1, (t - leg[4]) / (leg[5] - leg[4]))), dl = ((leg[3] - leg[1] + 540) % 360) - 180;
      put([leg[0] + (leg[2] - leg[0]) * u, leg[1] + dl * u], 'rescue', 'white', `G${String(r.hh28 + 1).padStart(2, '0')}`, true);
    }
    const se = F.search(t); if (se) put(latLon(se.at), 'down', 'yellow', `${100 + se.jet} ?`, true);
    const home = ctx.home(); if (home) put([home.lat, home.lon], 'home', 'white', 'HOME', true);
    for (const f of ctx.fighters(t)) put([f.lat, f.lon], 'fighter', 'white', f.label, true);
    const shut = new Set((E.closures || []).filter((c) => t >= c.t0 && t < c.t1).map((c) => c.base));
    E.bases.forEach((b, i) => put([b.lat, b.lon], shut.has(i) ? 'shut' : 'base', shut.has(i) ? 'lred' : 'white', b.code.replace('FOB-', ''), shut.has(i)));
    F.jets.forEach((j, k) => {
      const it = F.current(j, t); if (!it) return;
      const out1 = it.s?.failed && t >= it.s.failed.t && it.t0 >= it.s.failed.t;
      put(at(P.jets, k), 'jet', out1 ? 'yellow' : 'lgrey', String(j.kind === 'jet' ? 100 + j.id : 100 + E.jets.length + Number(String(j.id).slice(1))), !!out1);
    });
    F.tankers.forEach((j, k) => { if (F.current(j, t)) put(at(P.tankers, k), 'tanker', 'lgrey', `M${String(j.id).padStart(2, '0')}`); });
    return out;
  }
  function plot(t) {
    drawStill(); g.drawImage(still, 0, 0);
    // where it is midnight by the sun
    const mid = (((-(t % 1440) / 4) % 360) + 540) % 360 - 180, mx = Math.round(xy(0, mid)[0]);
    g.fillStyle = ink('lgrey'); if (polar) { let n = 0; linePixels(...xy(90, mid), ...xy(90 - SOUTH, mid), (x, y) => { if (n++ % 4 < 2) g.fillRect(x, y, 1, 1); }); } else for (let y = 0; y < H; y += 4) g.fillRect(mx, y, 1, 2);
    g.fillStyle = ink('dgrey'); for (const a of ctx.traffic()) { const [x, y] = xy(a.lat, a.lon); g.fillRect(Math.round(x), Math.round(y), 1, 1); }
    const se = ctx.fleet().search(t); if (se) { // the search area round a silent jet
      const l = Math.hypot(...se.at), c = se.at.map((v) => v / l); g.fillStyle = ink('yellow');
      for (let k = 0; k < 90; k++) { const [x, y] = xy(...latLon(ringAt(c, se.km, (k * Math.PI) / 45))); g.fillRect(Math.round(x), Math.round(y), 1, 1); }
    }
    const used = [], free = (a) => a[0] >= 0 && a[2] <= W && a[1] >= 0 && a[3] <= H && !used.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
    plots = collect(t).map((p) => ({ ...p, x: Math.round(xy(...p.ll)[0]), y: Math.round(xy(...p.ll)[1]) })).filter((p) => p.x > -4 && p.y > -4 && p.x < W + 4 && p.y < H + 4);
    for (const p of [...plots].reverse()) { // trouble is drawn last, on top
      const s = SYM[p.sym], ox = p.x - (s[0].length >> 1), oy = p.y - (s.length >> 1);
      g.fillStyle = '#000'; g.fillRect(ox - 1, oy - 1, s[0].length + 2, s.length + 2); g.fillStyle = ink(p.color);
      s.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (r[i] === '#') g.fillRect(ox + i, oy + j, 1, 1); });
    }
    if (view.k > 2) for (const p of plots) used.push([p.x - 3, p.y - 3, p.x + 4, p.y + 4]);
    // track numbers where there is room; the text is cut to whole pixels, since a canvas would smooth it
    tx.clearRect(0, 0, W, H); tx.font = '14px "IBM EGA"'; tx.textBaseline = 'top';
    const words = [], clear = ([x, y], w) => !words.some((b) => x < b[2] && x + w > b[0] && y < b[3] && y + 14 > b[1]);
    for (const p of [...plots.filter((q) => q.must), ...plots.filter((q) => !q.must)]) {
      const w = p.label.length * 8, spots = [[p.x + 5, p.y - 7], [p.x - 5 - w, p.y - 7], [p.x - (w >> 1), p.y + 5], [p.x - (w >> 1), p.y - 19], ...(p.must ? [[p.x + 5, p.y - 21], [p.x + 5, p.y + 7], [p.x - 5 - w, p.y - 21], [p.x - 5 - w, p.y + 7], [p.x + 5, p.y - 35], [p.x + 5, p.y + 21]] : [])];
      const pad = view.k > 2 ? 0 : 10, s = spots.find(([x, y]) => free([x - pad, y - pad / 2, x + w + pad, y + 14 + pad / 2])) || (p.must ? spots.find((q) => clear(q, w)) || spots[0] : null);
      if (!s) continue;
      used.push([s[0], s[1], s[0] + w, s[1] + 14]); words.push(used.at(-1)); g.fillStyle = '#000'; g.fillRect(s[0], s[1] + 1, w, 12); tx.fillStyle = ink(p.color); tx.fillText(p.label, s[0], s[1]);
    }
    const im = tx.getImageData(0, 0, W, H); for (let i = 3; i < im.data.length; i += 4) im.data[i] = im.data[i] > 110 ? 255 : 0;
    tx.putImageData(im, 0, 0); g.drawImage(text, 0, 0);
  }

  function draw(now = false) {
    if (root.hidden || !ctx.E() || !ctx.fleet()) return;
    const ms = performance.now() - last;
    if (!now && ms < 500) { timer ??= setTimeout(() => { timer = null; draw(true); }, 500 - ms); return; }
    last = performance.now(); const t = ctx.simMin(), E = ctx.E(); lastT = t; size();
    // an ejection brings the map in on the rescue until the crew is aboard, or until a click sends it back
    const r = (E.rescues || []).find((q) => t >= q.t && t < q.t_pickup), id = r && `${r.sector}`;
    view = manual || (r && hidden !== id ? { lon: r.at_lon, lat: r.at_lat, k: 6 } : home0());
    if (!r) hidden = null;
    plot(t);
    $('board-zoom').hidden = view === home0(); $('board-left').classList.toggle('polar', polar); $('b-polar').setAttribute('aria-pressed', String(polar));
    const cols = Math.floor(W / 8), con = lertcon(E, t), st = ctx.fleet().state;
    $('board-clocks').innerHTML = ctx.clocks().map((c) => `<span>${c.name}<br><b>${c.time}</b><i class="day"> ${c.day}</i></span>`).join('');
    $('board-con').innerHTML = `<b class="c${con.level}">LERTCON ${con.level}</b>  ${con.why}`;
    const under = [...boardLines(E, t, { jets: ['deliver', 'quiet', 'refuel', 'transit', 'spare'].reduce((a, k) => a + st[k], 0), tankers: st.tAir, station: st.tStation, delivered: ctx.delivered(t) }, cols), ...ctx.space(cols)]; $('board-text').textContent = under.join('\n');
    const need = (polar ? 0 : under.length) + 3; if (need !== rowsUnder) { rowsUnder = need; size(); plot(t); }
    const rows = Math.max(3, Math.floor($('board-bases').clientHeight / 14) - 1), B = baseLines(E, t), show = B.length > rows ? B.slice(0, rows - 1) : B;
    $('board-bases').innerHTML = `<b>BASE       ST  FUEL ACFT</b>\n${show.map((b) => (b.st === 'OPN' ? b.text : `<span class="${b.st}">${b.text}</span>`)).join('\n')}${show.length < B.length ? `\n+${B.length - show.length} MORE, ALL ${B.slice(show.length).every((b) => b.st === 'OPN') ? 'OPEN' : 'LISTED AT F4'}` : ''}`;
    const w = ctx.waiting(t), m = w.at(-1), el = $('board-alert');
    el.hidden = !m;
    if (m) { el.classList.toggle('alarm', !!m.alert); $('board-alert-text').textContent = `${m.alert ? 'WRN' : 'CTN'} ${hhmmZ(E.time_base_utc, m.t)} ${m.subj}, ${m.from}${w.length > 1 ? `  (${w.length} WAITING)` : ''}`; el.dataset.key = m.key; }
  }
  cv.addEventListener('click', (e) => {
    const b = cv.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width) * W, y = ((e.clientY - b.top) / b.height) * H, s = px();
    const r = (ctx.E()?.rescues || []).find((q) => ctx.simMin() >= q.t && ctx.simMin() < q.t_pickup);
    if (view !== home0()) { manual = null; if (r) hidden = `${r.sector}`; } else { const [lat, lon] = back(unit(view.lat, view.lon, polar)[0] + (x - W / 2) / s, unit(view.lat, view.lon, polar)[1] + (y - H / 2) / s, polar); manual = { lat, lon, k: 5 }; }
    draw(true);
  });
  const setPolar = (on = !polar) => { polar = on; manual = null; localStorage.setItem('osn.polar', on ? '1' : '0'); W = 0; draw(true); };
  $('b-polar').addEventListener('click', () => setPolar());
  $('board-ack').addEventListener('click', () => ctx.ack($('board-alert').dataset.key));
  addEventListener('monitor', () => { stillKey = ''; draw(true); });
  whenScaled(() => requestAnimationFrame(() => draw(true)));
  return { setPolar, get polar() { return polar; }, draw, tick: () => { if (ctx.simMin() !== lastT) draw(); }, focus(lat, lon) { manual = { lat, lon, k: 5 }; draw(true); }, get view() { return view; }, get plots() { return plots; } };
}
