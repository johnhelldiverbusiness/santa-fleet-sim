// Real weather for flying: ceiling, the color of each base, the weather brief, the forecast at home.
import { cause, wmo, LIMITS } from './live.js';
import { form, foot } from './report.js';

const FT = 3.28084, W = 56, pad = (s, n) => String(s).padEnd(n), lead = (s, n) => String(s).padStart(n);
const z = (ms) => { const s = new Date(ms).toISOString(); return `${s.slice(8, 10)}/${s.slice(11, 13)}${s.slice(14, 16)}Z`; };
const at = (h, i) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k, v[i]]));
const ms = (s) => Date.parse(`${s}Z`);

// Ceiling in feet: the lowest cloud covering more than half the sky. Low cloud: 125 m for each degree between
// temperature and dew point. Middle cloud: 10,000 ft. null: no ceiling. undefined: not known.
export function ceiling(n) {
  if (n.weather_code === 45 || n.weather_code === 48) return 200;
  if (n.cloud_cover_low == null && n.cloud_cover_mid == null) return undefined;
  if (n.cloud_cover_low > 50) return n.dew_point_2m == null ? undefined : Math.max(100, Math.min(9900, Math.round(((n.temperature_2m - n.dew_point_2m) * 125 * FT) / 100) * 100));
  return n.cloud_cover_mid > 50 ? 10000 : null;
}
export const over = (n) => n.weather_code >= LIMITS.thunder || n.wind_gusts_10m >= LIMITS.gust_kt || (n.snowfall ?? 0) >= LIMITS.snow_cm_h || (n.visibility != null && n.visibility < LIMITS.vis_m);
// RED: fog, under 1,600 m, or below the limits that close a base; under 500 ft only if it is hazy too (5,000 m), because
// the ceiling is an estimate. YELLOW: under 1,000 ft or 5,000 m, or gusts of 35 kt.
export function state(n) {
  const c = ceiling(n) ?? Infinity, v = n.visibility ?? Infinity;
  return over(n) || (c < 500 && (v < 5000 || n.weather_code === 45 || n.weather_code === 48)) || v < 1600 ? 'RED' : c < 1000 || v < 5000 || n.wind_gusts_10m >= 35 ? 'YELLOW' : 'GREEN';
}
export const ceilText = (n) => { const c = ceiling(n); return c === undefined ? '-' : c === null ? 'NONE' : c.toLocaleString('en-US'); };
export const visText = (v) => (v == null ? '-' : v >= 10000 ? '10+' : (v / 1000).toFixed(1));
export const CLS = { RED: 'lvl-warning', YELLOW: 'lvl-caution', GREEN: '' };
// the hour nearest to a moment, or null when the forecast does not reach it
export function hourAt(h, t) {
  if (!h?.time.length) return null; let k = 0; h.time.forEach((s, i) => { if (Math.abs(ms(s) - t) < Math.abs(ms(h.time[k]) - t)) k = i; });
  return Math.abs(ms(h.time[k]) - t) <= 5400e3 ? at(h, k) : null;
}
// one row per base, the worst first: { b, n, now, next } (next: the color six hours on)
export function boardRows(world, bases, nowMs) {
  const rank = { RED: 0, YELLOW: 1, GREEN: 2 };
  return bases.map((b) => ({ b, w: world.at(b.code) })).filter((x) => x.w).map(({ b, w }) => { const f = hourAt(w.hourly, nowMs + 216e5); return { b, n: w.now, now: state(w.now), next: f ? state(f) : '-' }; })
    .sort((a, b) => rank[a.now] - rank[b.now] || (rank[a.next] ?? 3) - (rank[b.next] ?? 3) || (ceiling(a.n) ?? 1e6) - (ceiling(b.n) ?? 1e6));
}
// where the figures come from: "OPEN-METEO 22/1905Z, SAVED COPY"
export const sourceText = (d) => (d ? `${d.source || 'OPEN-METEO'} ${z(d.as_of * 1000)}${d.saved ? ', SAVED COPY' : d.stale ? ', OLD' : ''}` : 'WAITING');

// The brief covers the night if the forecast reaches its end, otherwise the next 24 hours.
export function briefSpan(W0, night, nowMs) {
  const h = W0?.places.find((p) => p.hourly?.time.length)?.hourly; if (!h) return null;
  return ms(h.time.at(-1)) >= night.t1 - 36e5 && ms(h.time[0]) < night.t1 ? { t0: Math.max(night.t0, ms(h.time[0])), t1: night.t1, night: true } : { t0: nowMs, t1: nowMs + 864e5, night: false };
}
export function briefLines(world, bases, { night, nowMs, actual }) {
  const head = [form(19, 'WEATHER BRIEF', W), ''], D = world.st.weather, S = briefSpan(D, night, nowMs);
  if (!S) return [...head, world.st.error.weather || 'WAITING FOR WEATHER', '', foot(19, W)];
  const rows = [], shut = [];
  for (const b of bases) {
    const h = world.at(b.code)?.hourly; if (!h) continue; let run = null; const q = { ceil: Infinity, vis: Infinity, gust: 0, code: 0, bad: false };
    h.time.forEach((s, i) => {
      const t = ms(s); if (t < S.t0 - 36e5 || t > S.t1) return; const n = at(h, i), why = cause(h, i);
      q.ceil = Math.min(q.ceil, ceiling(n) ?? Infinity); q.vis = Math.min(q.vis, n.visibility ?? Infinity); q.gust = Math.max(q.gust, n.wind_gusts_10m); q.code = Math.max(q.code, n.weather_code);
      if (!why) return; q.bad = true;
      if (run && t - run.t1 <= 36e5) run.t1 = t + 36e5; else { run = { code: b.code, t0: t, t1: t + 36e5, why }; shut.push(run); }
    });
    rows.push(`${q.bad ? '*' : ' '} ${pad(b.code, 11)}${lead(q.ceil === Infinity ? 'NONE' : q.ceil.toLocaleString('en-US'), 7)}${lead(q.vis === Infinity ? '-' : visText(q.vis), 6)}${lead(Math.round(q.gust), 6)}  ${wmo(q.code)}`.slice(0, W));
  }
  shut.sort((a, b) => a.t0 - b.t0);
  return [...head, `VALID ..... ${z(S.t0)} TO ${z(S.t1)}${S.night ? '' : ' (NEXT 24 HOURS)'}`, `SOURCE .... ${sourceText(D)}`, `PLAN ...... ${actual ? 'BASES CLOSE BY THIS FORECAST' : 'NOT USED. STORMS TONIGHT SIMULATED'}`, '',
    `1. LIKELY TO CLOSE${shut.length ? '' : ': NONE'}`, ...shut.map((c) => `   ${pad(c.code, 11)}${z(c.t0)} TO ${z(c.t1)}  ${c.why}`), '',
    '2. WORST EXPECTED', `  ${pad('BASE', 11)}${lead('CEIL FT', 7)}${lead('KM', 6)}${lead('GUST', 6)}  WEATHER`, ...rows, '', '* BELOW LIMITS. CEILING ESTIMATED.', '', foot(19, W)];
}
// the forecast at home for the hour of delivery: "-3C SNOW", or null when it does not reach that far
export function homeForecast(d, t) { const n = hourAt(d?.places[0]?.hourly, t); return n && `${Math.round(n.temperature_2m)}C ${wmo(n.weather_code)}`; }
