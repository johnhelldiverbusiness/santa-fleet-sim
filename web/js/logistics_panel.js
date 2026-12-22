import { BAR, CH, legend, pixelate, placeTip } from './ui.js';
// Stage 7 panel: logistics for the simulated night, and the Monte Carlo of things going wrong.
// renderLogistics(ctx) and renderMonteCarlo(ctx, mc) fill the sections in index.html; logisticsChecks / logisticsHandChecks
// feed the shared check lists. ctx = { E, sc, $, fmtBig, lineChart, val }.

const n0 = (x) => Math.round(x).toLocaleString('en-US');
const KG_PER_GAL = 0.8 * 3.785411784; // fuel at 0.8 kg/L
const fuelT = (t) => `${n0(t)} t (${(t * 1000 / KG_PER_GAL / 1e6).toFixed(1)} M US gal)`;
const pct = (x, d = 1) => `${(100 * x).toFixed(d)}%`;
const TYPE_NAMES = { sr72s: 'SR-72S', kc25: 'KC-25', e25: 'E-25', rq24: 'RQ-24', hh28: 'HH-28', c26: 'C-26', c27: 'C-27' };

let fuelBase = null;

export function renderLogistics(ctx) {
  const { E, sc, $, fmtBig } = ctx, L = E.logistics;
  if (!L || !$('l-tiles')) return;
  const S = L.supply, P = L.people, Mn = L.maintenance, C = L.cost, Sv = L.services;
  $('l-tiles').innerHTML = [
    ['Fuel for the night', `${fmtBig(S.fuel_special_t + S.fuel_jet_t)} t`, `special ${fmtBig(S.fuel_special_t)} t · jet ${fmtBig(S.fuel_jet_t)} t, + ${pct(ctx.val(sc, 'logistics.supply.reserve_share'), 0)} reserve`],
    ['Supply ships', `${S.ships}`, `${S.ship_trips} voyages`],
    ['C-26', `${S.c26_total}`, `${S.c26_preseason} airlift, ${S.c26_night} tonight`],
    ['Personnel', fmtBig(P.total), `${fmtBig(P.flight_total)} flying, ${fmtBig(P.ground_crews)} ground crew`],
    ['Maintenance', `${fmtBig(Mn.mmh_total)} h`, `${fmtBig(Object.values(Mn.flight_hours).reduce((a, b) => a + b, 0))} flight hours`],
  ].map(([l, v, s]) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${s}</div></div>`).join('');

  // ---- supply chain
  $('l-supply').innerHTML = `<table><tbody><tr><td>Production sites</td><td>${S.production_sites.length}</td></tr><tr><td>Ships</td><td>${S.ships}</td></tr><tr><td>Voyages</td><td>${S.ship_trips}</td></tr><tr><td>Top-ups tonight</td><td>${S.night_resupply}</td></tr><tr><td>Tankers, support</td><td>${S.support_tankers}</td></tr></tbody></table>`;

  // ---- bases table
  const rows = L.bases.slice().sort((a, b) => (b.hq - a.hq) || (b.parking_peak - a.parking_peak));
  $('l-bases').innerHTML = `<table class="support"><thead><tr><th>Base</th><th>Parked</th><th>Service bays</th><th>Cool-down bays</th><th>Special fuel</th><th>Pers</th></tr></thead><tbody>${rows.map((b) => `
    <tr><td><b>${b.name}</b>${b.cold ? ' <span class="muted">* cold</span>' : ''}<br><span class="muted">${fmtBig(b.power_mw * 1000)} kW · ${b.deice_l ? `${fmtBig(b.deice_l)} L de-icing` : 'no de-icing'}</span></td>
      <td>${b.parking_peak} / ${b.parking_max}</td><td>${b.svc_peak} / ${b.svc_bays}</td><td>${b.cool_peak} / ${b.cool_bays}</td>
      <td>${fmtBig(b.fuel.special.need_kg / 1000)} t<br><span class="muted">min ${fmtBig(b.fuel.special.min_kg / 1000)} t of ${fmtBig(b.fuel.special.cap_kg / 1000)}</span></td>
      <td>${fmtBig(b.elves)}<br><span class="muted">${fmtBig(b.ground_per_shift)} ground / shift</span></td></tr>`).join('')}</tbody></table>`;

  // ---- one base over the night: fuel stock, aircraft parked, open bays
  const sel = $('l-base-select');
  if (!sel.options.length || sel.dataset.n !== String(L.bases.length)) {
    sel.innerHTML = L.bases.map((b) => `<option value="${b.id}">${b.name}</option>`).join('');
    sel.dataset.n = String(L.bases.length);
    const busiest = L.bases.reduce((a, b) => (b.fuel.special.need_kg > a.fuel.special.need_kg ? b : a));
    fuelBase = busiest.id;
    sel.addEventListener('change', () => { fuelBase = Number(sel.value); renderBaseCharts(ctx); });
  }
  if (fuelBase == null || fuelBase >= L.bases.length) fuelBase = 0;
  sel.value = String(fuelBase); sel.dispatchEvent(new Event('refresh'));
  renderBaseCharts(ctx);

  // ---- people
  const fc = P.flight_crews;
  $('l-people').innerHTML = `<table class="support"><thead><tr><th>Who</th><th>Pers</th></tr></thead><tbody>
    ${Object.entries(fc).map(([k, x]) => `<tr><td>Flight crew, ${TYPE_NAMES[k]}${k === 'rq24' ? ' (drone operators)' : ''}</td><td>${n0(x)}</td></tr>`).join('')}
    <tr><td>Ground crews (all bases, ${ctx.val(sc, 'logistics.maintenance.shift_h')} h shifts)</td><td>${n0(P.ground_crews)}</td></tr>
    <tr><td>Mission planners</td><td>${n0(P.planners)}</td></tr><tr><td>Weather forecasters</td><td>${n0(P.forecasters)}</td></tr>
    <tr><td>Air traffic and ground controllers</td><td>${n0(P.controllers)}</td></tr><tr><td>Tinsel network staff</td><td>${n0(P.comms)}</td></tr>
    <tr><td>Medical staff</td><td>${n0(P.medical)}</td></tr><tr><td>Cooks</td><td>${n0(P.cooks)}</td></tr>
    <tr><td><b>Total</b></td><td><b>${n0(P.total)}</b></td></tr></tbody></table>`;

  // ---- maintenance and parts
  $('l-maint').innerHTML = `<table class="support"><thead><tr><th>Type</th><th>Flight h</th><th>MMH/FH</th><th>Maint. h</th></tr></thead><tbody>
    ${Object.entries(Mn.flight_hours).map(([k, h]) => `<tr><td>${TYPE_NAMES[k]}</td><td>${n0(h)}</td><td>${Mn.mmh_per_fh[k]}</td><td>${n0(h * Mn.mmh_per_fh[k])}</td></tr>`).join('')}
    </tbody></table>
    <table class="support"><thead><tr><th>Spare part</th><th>Expected use</th><th>Stocked (99.9%)</th></tr></thead><tbody>
    ${Mn.parts.map((p) => `<tr><td>${p.part}<br><span class="muted">${p.rate} per ${p.per === 'fh' ? 'flight hour' : p.per} × ${n0(p.exposure)}</span></td><td>${p.expected.toFixed(1)}</td><td>${p.stock}</td></tr>`).join('')}
    </tbody></table>`;

  // ---- timeline
  renderTimeline(ctx);
}

function renderBaseCharts(ctx) {
  const { E, $, lineChart } = ctx, L = E.logistics, b = L.bases[fuelBase];
  const t0 = L.series_t0, step = L.series_step, n = b.parked_series.length;
  const ts = Array.from({ length: n }, (_, k) => t0 + k * step);
  const stockAt = (pts) => ts.map((t) => { let s = pts[0][1]; for (const [tp, v] of pts) { if (tp <= t) s = v; else break; } return s / 1000; });
  const sp = b.fuel_points.special, jt = b.fuel_points.jet;
  lineChart('l-fuel-chart', 'l-fuel-table', ts, [
    { name: 'Special fuel (t)', values: stockAt(sp), ...CH.a },
    { name: 'Jet fuel (t)', values: stockAt(jt), ...CH.c },
    { name: 'Special fuel reserve (t)', values: ts.map(() => b.fuel.special.reserve_kg / 1000), ...CH.ref },
  ], { step: true });
  lineChart('l-park-chart', 'l-park-table', ts, [
    { name: 'Aircraft parked', values: b.parked_series, ...CH.b },
    { name: 'Service bays open', values: b.open_bays, ...CH.a },
  ], { step: true });
  $('l-base-note').textContent = '';
}

function renderTimeline(ctx) {
  const { E, $ } = ctx, T = E.logistics.timeline, days = T.days;
  const W = 360, H = 150, padL = 36, padR = 8, padT = 8, padB = 22;
  const yMax = niceMax(Math.max(...days.map((d) => d.c26)));
  const nT = yMax % 5 === 0 && yMax >= 5 ? 5 : 4;
  const bw = (W - padL - padR) / days.length;
  const x = (i) => padL + i * bw, y = (v) => padT + (1 - v / yMax) * (H - padT - padB);
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><g class="grid">`;
  for (let k = 0; k <= nT; k++) svg += `<line x1="${padL}" x2="${W - padR}" y1="${y((yMax * k) / nT)}" y2="${y((yMax * k) / nT)}"/>`;
  svg += '</g><g class="axis">';
  for (let k = 0; k <= nT; k++) svg += `<text x="${padL - 4}" y="${y((yMax * k) / nT) + 5}" text-anchor="end">${+((yMax * k) / nT).toFixed(1)}</text>`;
  days.forEach((d, i) => { if (d.day % 14 === 0 && i > 1 && i < days.length - 2) svg += `<text x="${x(i) + bw / 2}" y="${H - 6}" text-anchor="middle">${dayLabel(d.day)}</text>`; });
  svg += '</g>';
  days.forEach((d, i) => {
    if (d.c26 <= 0) return;
    const h = y(0) - y(d.c26);
    svg += `<rect class="bar" data-i="${i}" x="${x(i) + 1}" y="${y(d.c26)}" width="${Math.max(1, bw - 2)}" height="${h}" rx="${Math.min(2, (bw - 2) / 2)}" fill="${d.day === 0 ? 'var(--white)' : BAR}"/>`;
  });
  svg += `<rect class="hit" x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="transparent"/></svg>`;
  const el = $('l-timeline');
  el.innerHTML = svg; pixelate(el);
  const tip = $('tooltip'), svgEl = el.querySelector('svg');
  el.querySelector('.hit').addEventListener('mousemove', (ev) => {
    const r = svgEl.getBoundingClientRect();
    const i = Math.max(0, Math.min(days.length - 1, Math.floor(((((ev.clientX - r.left) / r.width) * W) - padL) / bw)));
    const d = days[i];
    tip.hidden = false;
    tip.innerHTML = `<b>${dayLabel(d.day)}</b>${d.events.length ? ` · ${d.events.join(', ')}` : ''}<br>C-26 flights: ${d.c26.toFixed(0)}<br>Ships arriving: ${d.ships.toFixed(1)}<br>Fuel landed: ${n0(d.fuel_t)} t${d.tinsel ? `<br>Tinsel relays launched/recovered: ${n0(d.tinsel)}` : ''}${d.ferries ? `<br>Aircraft flying home: ${n0(d.ferries)}` : ''}`;
    placeTip(tip, ev);
  });
  el.querySelector('.hit').addEventListener('mouseleave', () => { tip.hidden = true; });
  const bc = T.busiest_c26, bs = T.busiest_ships;
  $('l-timeline-note').textContent = '';
  $('l-timeline-table').innerHTML = `<table><thead><tr><th>Day</th><th>C-26 flights</th><th>Ships</th><th>Fuel t</th><th>Events</th></tr></thead><tbody>${days
    .map((d) => `<tr><td>${dayLabel(d.day)}</td><td>${d.c26.toFixed(0)}</td><td>${d.ships.toFixed(1)}</td><td>${n0(d.fuel_t)}</td><td style="text-align:left">${d.events.join(', ')}</td></tr>`).join('')}</tbody></table>`;
}
function dayLabel(d) {
  const t = new Date(Date.UTC(2026, 11, 24 + d));
  return `${t.getUTCDate()} ${['Nov', 'Dec', 'Jan'][t.getUTCMonth() === 10 ? 0 : t.getUTCMonth() === 11 ? 1 : 2]}`;
}
function niceMax(v) {
  const p = 10 ** Math.floor(Math.log10(Math.max(1e-9, v))), m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

// ---------------------------------------------------------------- Monte Carlo
export function renderMonteCarlo(ctx, mc) {
  const { $, fmtBig } = ctx;
  if (!mc || !$('mc-tiles')) return;
  const s = mc.search, need = s.needed, needC = s.needed_confident;
  $('mc-tiles').innerHTML = [
    ['Success', pct(mc.p_perfect), `${mc.runs} runs`],
    ['Spares for 99.9%', need ? `${need.spare_jets} + ${need.spare_tankers}` : 'not reached', need ? `SR-72S + KC-25` : `best ${pct(s.best.p_perfect)} at ${pct(s.best.share, 0)}`],
    ['Homes late, mean', fmtBig(mc.late_mean), `worst ${fmtBig(mc.late_max)}`],
    ['Spares held tonight', `${mc.held.spare_jets} + ${mc.held.spare_tankers}`, `SR-72S + KC-25 (${pct(mc.held.spare_jets / mc.held.jets, 0)})`],
  ].map(([l, v, sub]) => `<div class="tile"><div class="tile-label">${l}</div><div class="tile-value">${v}</div><div class="tile-sub">${sub}</div></div>`).join('');

  // curve: chance of a perfect night vs spare share
  const W = 360, H = 150, padL = 44, padR = 20, padT = 10, padB = 24;
  const xs = s.curve.map((c) => c.share), xMax = Math.max(...xs);
  const x = (v) => padL + (v / xMax) * (W - padL - padR), y = (p) => padT + (1 - p) * (H - padT - padB);
  let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><g class="grid">`;
  for (const p of [0, 0.25, 0.5, 0.75, 1]) svg += `<line x1="${padL}" x2="${W - padR}" y1="${y(p)}" y2="${y(p)}"/>`;
  svg += '</g><g class="axis">';
  for (const p of [0, 0.25, 0.5, 0.75, 1]) svg += `<text x="${padL - 4}" y="${y(p) + 5}" text-anchor="end">${p * 100}%</text>`;
  for (const v of [0, 0.1, 0.2, 0.3, 0.4]) if (v <= xMax) svg += `<text x="${x(v)}" y="${H - 8}" text-anchor="middle">${v * 100}%</text>`;
  svg += `<text x="${W - padR}" y="${H - 8}" text-anchor="end" class="muted"></text></g>`;
  svg += `<line x1="${padL}" x2="${W - padR}" y1="${y(s.target)}" y2="${y(s.target)}" stroke="${CH.ref.color}" stroke-width="1" stroke-dasharray="${CH.ref.dash}"/>`;
  svg += `<path d="${s.curve.map((c, i) => `${i ? 'L' : 'M'}${x(c.share)},${y(c.p_perfect)}`).join('')}" fill="none" stroke="${CH.a.color}" stroke-width="2"/>`;
  s.curve.forEach((c, i) => { svg += `<rect x="${x(c.share) - 2}" y="${y(c.p_perfect) - 2}" width="5" height="5" fill="${CH.a.color}"/>`; });
  const held = mc.held.spare_jets / mc.held.jets;
  svg += `<line x1="${x(held)}" x2="${x(held)}" y1="${padT}" y2="${H - padB}" stroke="${CH.b.color}" stroke-dasharray="${CH.b.dash}"/>`;
  legend('mc-curve', [{ name: 'Perfect nights', ...CH.a }, { name: '99.9% target', ...CH.ref }, { name: 'Spares held', ...CH.b }]);
  svg += `<rect class="hit" x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}" fill="transparent"/></svg>`;
  const el = $('mc-curve');
  el.innerHTML = svg; pixelate(el);
  const tip = $('tooltip'), svgEl = el.querySelector('svg');
  el.querySelector('.hit').addEventListener('mousemove', (ev) => {
    const r = svgEl.getBoundingClientRect();
    const v = ((((ev.clientX - r.left) / r.width) * W) - padL) / (W - padL - padR) * xMax;
    const c = s.curve.reduce((a, b) => (Math.abs(b.share - v) < Math.abs(a.share - v) ? b : a));
    tip.hidden = false;
    tip.innerHTML = `<b>${pct(c.share, 0)} spares</b>: ${c.spare_jets} SR-72S + ${c.spare_tankers} KC-25<br>Perfect nights: ${pct(c.p_perfect)} (95% CI ${pct(c.ci[0])}–${pct(c.ci[1])})<br>Homes late, average: ${fmtBig(c.late_mean)}`;
    placeTip(tip, ev);
  });
  el.querySelector('.hit').addEventListener('mouseleave', () => { tip.hidden = true; });
  $('mc-curve-table').innerHTML = `<table><thead><tr><th>Spare share</th><th>SR-72S</th><th>KC-25</th><th>Perfect nights</th><th>95% CI</th><th>Homes late (avg)</th></tr></thead><tbody>${s.curve
    .map((c) => `<tr><td>${pct(c.share, 0)}</td><td>${c.spare_jets}</td><td>${c.spare_tankers}</td><td>${pct(c.p_perfect)}</td><td>${pct(c.ci[0])}–${pct(c.ci[1])}</td><td>${fmtBig(c.late_mean)}</td></tr>`).join('')}</tbody></table>`;

  // what happens on an average night, and one sample night's log
  const m = mc.mean;
  $('mc-events').innerHTML = `<table class="support"><thead><tr><th>Event, per night</th><th>Count</th><th>Response</th></tr></thead><tbody>
    <tr><td>SR-72S breaks down</td><td>${m.jet_failures.toFixed(1)}</td><td class="l">Spare SR-72S</td></tr>
    <tr><td>Crew ejects</td><td>${m.ejections.toFixed(2)}</td><td class="l">HH-28</td></tr>
    <tr><td>KC-25 breaks down</td><td>${m.tanker_failures.toFixed(2)}</td><td class="l">Spare KC-25</td></tr>
    <tr><td>Base closed by a storm</td><td>${m.storms.toFixed(2)}</td><td class="l">Divert, spares</td></tr>
    <tr><td>Tinsel network outage</td><td>${m.outages.toFixed(2)}</td><td class="l">Voice</td></tr>
    <tr><td>Recipient list changes</td><td>${fmtBig(m.list_changes)}</td><td class="l">Mop-up run</td></tr>
    <tr><td>Spare SR-72S flights</td><td>${m.spare_flights.toFixed(1)}</td><td class="l"></td></tr>
    </tbody></table>`;
  const ex = mc.worst && mc.worst.late > 0 ? mc.worst : mc.sample;
  $('mc-log').innerHTML = ex ? `<p class="hint">${ex === mc.worst ? `Worst night (run ${ex.run + 1}): ${fmtBig(ex.late)} homes late` : `A sample night (run ${ex.run + 1})`}</p><ul class="log">${ex.log.slice(0, 40).map((l) => `<li><span class="muted">${ctx.hm(l.t)}</span> ${l.text}</li>`).join('')}</ul>` : '';
  $('mc-status').textContent = '';
}

export function logisticsChecks(E, mc) {
  const L = E.logistics;
  if (!L) return [];
  const c = L.checks;
  const out = [
    [c.fuel_below_reserve === 0 && c.fuel_over_storage === 0, `Base fuel: ${c.fuel_below_reserve} below reserve, ${c.fuel_over_storage} over storage`],
    [c.parking_over.length === 0, c.parking_over.length ? `Parking full: ${c.parking_over.join(', ')}` : `Parking: peak ${Math.round(100 * Math.max(...L.bases.map((b) => b.parking_peak / b.parking_max)))}%`],
    [c.departures_delayed_by_bays === 0, `Late for bays: ${c.departures_delayed_by_bays}`],
    [c.runway_short.length === 0, `Runways short: ${c.runway_short.length}`],
  ];
  if (mc) out.push([mc.search.needed ? true : 'warn', mc.search.needed ? `Spares for ${pct(mc.search.target)}: ${pct(mc.search.needed.share, 0)}, held ${pct(mc.held.spare_jets / mc.held.jets, 0)}` : `Spares for ${pct(mc.search.target)}: not reached`]);
  return out;
}

export function logisticsHandChecks(E, sc, val, fmtBig) {
  const L = E.logistics;
  if (!L) return [];
  const out = [];
  // ships from the average round trip
  const Su = L.supply, v = (k) => val(sc, `logistics.supply.${k}`);
  const avgSea = L.bases.reduce((a, b) => a + b.sea_km, 0) / L.bases.length;
  const tripDays = (2 * avgSea) / v('ship_speed_kmh') / 24 + 2 * v('ship_port_days');
  const ships = (Su.ship_trips * tripDays) / v('fuel_window_days');
  out.push({ name: 'Supply ships', hand_text: `${ships.toFixed(1)}`, sim_text: `${Su.ships}`, diff_pct: 100 * (Su.ships - ships) / ships,
    how: `${Su.ship_trips} voyages × (2 × ${fmtBig(avgSea)} km average sea leg / ${v('ship_speed_kmh')} km/h + ${2 * v('ship_port_days')} days in port) = ${tripDays.toFixed(1)} days each, over ${v('fuel_window_days')} days; the simulation uses each base's own distance and rounds up` });
  // SR-72S maintenance hours: total flight hours x rate, against the simulation's per-landing sum
  const fh = L.maintenance.flight_hours.sr72s, mmh = L.maintenance.mmh_per_fh.sr72s, simM = L.maintenance.mmh_by_type.sr72s;
  out.push({ name: 'SR-72S maintenance hours', hand_text: `${fmtBig(fh * mmh)} h`, sim_text: `${fmtBig(simM)} h`, diff_pct: 100 * (simM - fh * mmh) / (fh * mmh),
    how: `${fmtBig(fh)} flight hours × ${mmh} MMH/FH; the simulation books each flight's hours at its landing base` });
  // heat-shield panels
  const hp = L.maintenance.parts.find((p) => p.part.startsWith('Heat'));
  if (hp) out.push({ name: 'Heat-shield panels used', hand_text: `${(fh * hp.rate).toFixed(0)}`, sim_text: `${hp.expected.toFixed(0)} (stock ${hp.stock})`, diff_pct: 100 * (hp.expected - fh * hp.rate) / (fh * hp.rate),
    how: `${fmtBig(fh)} h × ${hp.rate} per flight hour; stock is the 99.9% Poisson level ≈ mean + 3.1√mean = ${(fh * hp.rate + 3.09 * Math.sqrt(fh * hp.rate)).toFixed(0)}` });
  return out.map((r) => ({ ...r, diff_pct: Number.isFinite(r.diff_pct) ? r.diff_pct : 0 }));
}
