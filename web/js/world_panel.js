// Screens 13 and 14: the real world as reported now. Times here are real UTC times, not the time of the simulation.
import { hf } from './space.js';
import { LIMITS, wmo, hazardName, cause, kmBetween } from './live.js';
const stamp = (ms) => { const s = new Date(ms).toISOString(); return `${s.slice(8, 10)}${s.slice(11, 13)}${s.slice(14, 16)}Z`; };
const z = (sec) => stamp(sec * 1000);
const n0 = (x) => Math.round(x).toLocaleString('en-US');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pos = (o) => `${Math.abs(o.lat).toFixed(0)}${o.lat >= 0 ? 'N' : 'S'} ${Math.abs(o.lon).toFixed(0)}${o.lon >= 0 ? 'E' : 'W'}`;
export const overLimit = (n) => n.weather_code >= LIMITS.thunder || n.wind_gusts_10m >= LIMITS.gust_kt || (n.visibility != null && n.visibility < LIMITS.vis_m);
export const RAIN = ['NONE', 'LIGHT RAIN', 'RAIN', 'HEAVY RAIN', 'LIGHT SNOW', 'SNOW', 'HEAVY SNOW'];
const kpWord = (k) => (k >= 5 ? 'STORM' : k >= 4 ? 'UNSETTLED' : 'QUIET');
const EV = { TC: 'CYCLONE', VO: 'VOLCANO', FL: 'FLOOD', EQ: 'EARTHQUAKE' }, SQ = { 7500: 'UNLAWFUL INTERFERENCE', 7600: 'RADIO FAILURE', 7700: 'EMERGENCY' };
export const table = (title, head, rows, note = '') => `<section><h2>${title}</h2>${rows.length ? `<table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr${r.cls ? ` class="${r.cls}"` : ''}${r.at ? ` data-fly="${r.at.lat.toFixed(2)},${r.at.lon.toFixed(2)}"` : ''}${r.ac ? ` data-ac="${esc(r.ac)}"` : ''}>${r.c.map((c) => `<td>${c ?? ''}</td>`).join('')}</tr>`).join('')}</table>` : `<p class="hint">${note || 'NONE.'}</p>`}</section>`;
const head = (world, k) => { const d = world.st[k], x = world.st.error[k]; return d ? `${z(d.as_of)}${d.saved ? ' (SAVED)' : d.stale || x ? ' (OLD)' : ''}` : x || 'WAITING'; };
const nearest = (p, bases) => bases.map((b) => [b, kmBetween(p, b)]).sort((a, b) => a[1] - b[1])[0];
// the first hours below limits in the next 24: "HIGH WIND 2303Z"
export function outlook(h, nowMs) {
  if (!h) return '';
  for (let i = 0; i < h.time.length; i++) { const t = Date.parse(`${h.time[i]}Z`); if (t < nowMs - 36e5 || t > nowMs + 864e5) continue; const c = cause(h, i); if (c) return `${c} ${t <= nowMs ? 'NOW' : stamp(t)}`; }
  return 'OPEN';
}
function spaceRows(S, net, kp) {
  const h = hf(S.scales), g = S.scales, row = (a, b, bad) => ({ c: [a, b], cls: bad ? 'lvl-caution' : '' });
  return [kp != null && row('KP INDEX', kp.toFixed(1), kp >= 5), g && row('GEOMAGNETIC STORM', g.G ? `G${g.G}` : 'NONE', g.G > 0), g && row('HF RADIO, DAY SIDE', `${h.day}${g.R ? `, R${g.R}` : ''}`, g.R > 0), g && row('HF RADIO, POLAR', `${h.polar}${g.S ? `, S${g.S}` : ''}`, g.S > 0),
    S.aurora && net && row('AURORA, HIGHEST CHANCE', net.peak ? `${net.peak}%` : 'UNDER 5%'), S.aurora && net && row('RELAYS DEGRADED', `${n0(net.degraded)} OF ${n0(net.total)}`, net.degraded > 0), net?.short.length && row('BASES SHORT OF RELAYS', net.short.join(', '), true)].filter(Boolean);
}
export function weatherHTML(world, bases, nowMs = Date.now(), net = null) {
  const { space: S, weather: W, rain: R, alerts: A } = world.st, H = world.hazards(nowMs), kp = S?.kp.at(-1)?.[1];
  const storms = (R?.storms || []).slice(0, 14).map((s) => { const [b, km] = bases.length ? nearest(s, bases) : [null, 0]; return { at: s, cls: s.heavy > 150000 ? 'lvl-caution' : '', c: [pos(s), s.snow ? 'SNOW' : 'RAIN', `${n0(s.km2 / 1000)}`, `${n0(s.heavy / 1000)}`, b ? `${b.code} ${n0(km)} KM` : ''] }; });
  const by = {}; for (const h of H) (by[h.hazard] ||= []).push(h);
  const rows = bases.map((b) => ({ b, w: world.at(b.code) })).filter((r) => r.w).map((r) => ({ ...r, n: r.w.now, bad: overLimit(r.w.now), next: outlook(r.w.hourly, nowMs) })).sort((a, b) => b.bad - a.bad || (a.next === 'OPEN') - (b.next === 'OPEN') || b.n.wind_gusts_10m - a.n.wind_gusts_10m);
  const al = (A?.alerts || []).filter((x) => x.type !== 'EQ' || Date.parse(`${x.to}Z`) > nowMs - 2 * 864e5).sort((a, b) => 'TC VO FL EQ'.indexOf(a.type) - 'TC VO FL EQ'.indexOf(b.type));
  return table('Summary', ['', 'NOW', 'AS OF', 'FROM'], [
    { c: ['STORM SYSTEMS', R ? n0(R.storms.length) : '', head(world, 'rain'), 'NASA IMERG'] }, { c: ['CYCLONES', A ? n0(al.filter((x) => x.type === 'TC').length) : '', head(world, 'alerts'), 'GDACS'] },
    { c: ['THUNDERSTORM AREAS', world.st.hazards ? n0((by.TS || []).length) : '', head(world, 'hazards'), 'NOAA AWC'] }, { c: ['BASES BELOW LIMITS', W ? `${rows.filter((r) => r.bad).length} OF ${rows.length}` : '', head(world, 'weather'), W?.source || 'OPEN-METEO'] },
    { c: ['SPACE WEATHER', kp != null ? `KP ${kp.toFixed(1)} ${kpWord(kp)}` : '', head(world, 'space'), 'NOAA SWPC'] }])
    + (S ? table('Space weather', ['', 'NOW'], spaceRows(S, net, kp)) : '')
    + table('Storm systems', ['CENTER', 'TYPE', '1000 KM2', 'HEAVY', 'NEAREST BASE'], storms, head(world, 'rain'))
    + table('Bases, now and next 24 hours', ['BASE', 'TEMP', 'WIND', 'GUST', 'VIS', 'SKY', 'OUTLOOK'], rows.map(({ b, n, bad, next }) => ({ at: b, cls: bad ? 'lvl-caution' : '', c: [b.code, `${Math.round(n.temperature_2m)}C`, `${String(Math.round(n.wind_direction_10m)).padStart(3, '0')}/${Math.round(n.wind_speed_10m)}`, Math.round(n.wind_gusts_10m), n.visibility == null ? '-' : n.visibility >= 10000 ? '10+' : (n.visibility / 1000).toFixed(1), wmo(n.weather_code), next] })), head(world, 'weather'))
    + table('Cyclones, volcanoes, floods, earthquakes', ['TYPE', 'WHERE', 'DETAIL'], al.slice(0, 20).map((x) => ({ at: x, cls: /Red|Orange/.test(x.level) ? 'lvl-caution' : '', c: [EV[x.type], esc(String(x.type === 'TC' ? x.name : x.where || x.name || '').toUpperCase().slice(0, 26)), esc(String(x.text || '').toUpperCase().slice(0, 34))] })), head(world, 'alerts'))
    + (A?.us ? table('Severe warnings, United States', ['WARNING', 'IN FORCE'], Object.entries(A.us).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => ({ c: [esc(k.toUpperCase()), v] }))) : '')
    + table('Aviation hazard areas', ['HAZARD', 'AREA', 'TOP', 'UNTIL'], Object.entries(by).sort((a, b) => (b[0] === 'TC') - (a[0] === 'TC') || b[1].length - a[1].length).flatMap(([k, l]) => l.map((h) => ({ at: h.ring[0] && { lat: h.ring[0][1], lon: h.ring[0][0] }, c: [esc(hazardName(k)), esc(String(h.fir || '').toUpperCase().slice(0, 26)), h.top_ft ? `FL${Math.round(h.top_ft / 100)}` : '-', z(h.to)] }))), head(world, 'hazards'));
}
export function airHTML(world, bases, list, view) {
  const kt = (a) => Math.round(a[4] / 0.514444), ft = (a) => n0(a[3] / 0.3048 / 100) , name = (a) => esc(a[0] || '-');
  const near = list.map((x) => ({ x, km: kmBetween(x, view) })).sort((a, b) => a.km - b.km).slice(0, 20);
  const em = list.filter((x) => SQ[x.a[8]]), reg = {}; for (const x of list) reg[x.a[6]] = (reg[x.a[6]] || 0) + 1;
  const row = (x, extra) => ({ ac: `${x.a[0]}|${x.a[6]}`, c: [name(x.a), esc(x.a[6].toUpperCase().slice(0, 20)), `FL${String(Math.round(x.a[3] / 30.48)).padStart(3, '0')}`, kt(x.a), String(x.a[5]).padStart(3, '0'), extra] });
  const none = head(world, 'traffic');
  return table('Summary', ['', 'NOW', 'AS OF', 'FROM'], [{ c: ['AIRBORNE', world.st.traffic ? n0(list.length) : '', none, 'OPENSKY'] }, { c: ['ABOVE FL290', n0(list.filter((x) => x.a[3] > 8839).length)] }, { c: ['EMERGENCY CODES', em.length], cls: em.length ? 'lvl-caution' : '' }])
    + (em.length ? table('Emergency codes', ['CALL SIGN', 'REGISTRY', 'LEVEL', 'KT', 'TRK', 'CODE'], em.map((x) => ({ ...row(x, `${x.a[8]} ${SQ[x.a[8]]}`), cls: 'lvl-caution' }))) : '')
    + table('Nearest to the map center', ['CALL SIGN', 'REGISTRY', 'LEVEL', 'KT', 'TRK', 'DISTANCE'], near.map(({ x, km }) => row(x, `${n0(km)} KM`)), none)
    + table('Traffic within 500 km of each base', ['BASE', 'AIRCRAFT'], bases.map((b) => ({ at: b, n: list.reduce((s, x) => s + (Math.abs(x.lat - b.lat) < 4.6 && kmBetween(x, b) < 500 ? 1 : 0), 0), b })).sort((a, b) => b.n - a.n).map((r) => ({ at: r.at, c: [r.b.code, r.n] })))
    + table('By country of registry', ['COUNTRY', 'AIRBORNE'], Object.entries(reg).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => ({ c: [esc(k.toUpperCase()), n0(v)] })), none);
}
