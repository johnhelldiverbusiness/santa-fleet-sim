// Ceiling, base colors, the weather brief, wind barbs and the forecast at home.
import { describe, it, expect } from 'vitest';
import { ceiling, state, boardRows, briefLines, homeForecast, hourAt } from '../../web/js/wx.js';
import { barb } from '../../web/js/winds.js';
import { parse } from '../../web/js/commands.js';
const fine = { temperature_2m: 5, dew_point_2m: 1, wind_speed_10m: 8, wind_direction_10m: 200, wind_gusts_10m: 12, weather_code: 1, visibility: 24000, cloud_cover_low: 10, cloud_cover_mid: 0, snowfall: 0 };
const T0 = Date.UTC(2026, 11, 24), hourly = (n, f = () => ({})) => { const L = Array.from({ length: n }, (_, i) => ({ ...fine, ...f(i) })); return { time: L.map((_, i) => new Date(T0 + i * 36e5).toISOString().slice(0, 16)), ...Object.fromEntries(Object.keys(fine).map((k) => [k, L.map((x) => x[k])])) }; };
const bases = [{ code: 'NPHQ' }, { code: 'FOB-RUS-2' }], W = (h) => { const places = h.map((x) => ({ now: { ...fine }, hourly: x })); return { st: { weather: { as_of: T0 / 1000, source: 'OPEN-METEO', places }, error: {} }, at: (c) => places[bases.findIndex((b) => b.code === c)] }; };
const night = { t0: T0 + 6 * 36e5, t1: T0 + 40 * 36e5 };
describe('weather', () => {
  it('ceiling', () => {
    expect(ceiling(fine)).toBe(null); expect(ceiling({ ...fine, cloud_cover_low: 90 })).toBe(1600); expect(ceiling({ ...fine, cloud_cover_mid: 90 })).toBe(10000);
    expect(ceiling({ ...fine, weather_code: 45 })).toBe(200); expect(ceiling({ ...fine, cloud_cover_low: null, cloud_cover_mid: null })).toBe(undefined);
  });
  it('colors', () => {
    const s = (x) => state({ ...fine, ...x });
    expect(s({})).toBe('GREEN'); expect(s({ visibility: 4000 })).toBe('YELLOW'); expect(s({ wind_gusts_10m: 36 })).toBe('YELLOW'); expect(s({ cloud_cover_low: 90, dew_point_2m: 3 })).toBe('YELLOW');
    expect(s({ cloud_cover_low: 90, dew_point_2m: 5 })).toBe('YELLOW'); expect(s({ cloud_cover_low: 90, dew_point_2m: 5, visibility: 3000 })).toBe('RED'); expect(s({ weather_code: 45 })).toBe('RED'); expect(s({ visibility: 1000 })).toBe('RED'); expect(s({ weather_code: 95 })).toBe('RED'); expect(s({ wind_gusts_10m: 50 })).toBe('RED'); expect(s({ visibility: null })).toBe('GREEN');
  });
  it('the brief names the base, the hours and the reason, and fits its form', () => {
    const w = W([hourly(72), hourly(72, (i) => (i >= 20 && i < 23 ? { wind_gusts_10m: 61 } : i === 2 ? { weather_code: 95 } : {}))]), L = briefLines(w, bases, { night, nowMs: T0, actual: true }), txt = L.join('\n');
    expect(txt).toMatch(/FOB-RUS-2 +24\/2000Z TO 24\/2300Z +HIGH WIND/); expect(txt).not.toMatch(/THUNDER/); expect(txt).toMatch(/BASES CLOSE BY THIS/); expect(txt).toMatch(/\* FOB-RUS-2/); for (const l of L) expect(l.length, l).toBeLessThanOrEqual(56);
    expect(briefLines(W([hourly(24), hourly(24)]), bases, { night, nowMs: T0, actual: false }).join('\n')).toMatch(/NEXT 24 HOURS[^]*SIMULATED[^]*CLOSE: NONE/);
    expect(briefLines({ st: { weather: null, error: { weather: 'NO ANSWER' } } }, bases, { night, nowMs: T0 }).join()).toMatch(/NO ANSWER/);
  });
  it('board: worst first, with six hours on', () => { const w = W([hourly(24), hourly(24, (i) => (i === 7 ? { visibility: 900 } : {}))]); w.at('FOB-RUS-2').now.visibility = 3000; const r = boardRows(w, bases, T0 + 36e5); expect(r.map((x) => [x.b.code, x.now, x.next])).toEqual([['FOB-RUS-2', 'YELLOW', 'RED'], ['NPHQ', 'GREEN', 'GREEN']]); });
  it('home: the hour of delivery, or nothing beyond the forecast', () => { const d = { places: [{ hourly: hourly(24, (i) => (i === 21 ? { temperature_2m: -3.2, weather_code: 73 } : {})) }] }; expect(homeForecast(d, T0 + 21.2 * 36e5)).toBe('-3C SNOW'); expect(homeForecast(d, T0 + 50 * 36e5)).toBe(null); expect(hourAt(undefined, T0)).toBe(null); });
  it('barbs: from the wind, right count, other side in the south', () => {
    const k = 1 / 1.943844, n = barb(0, -65 * k); expect(n[0].slice(2)).toEqual([expect.closeTo(0), 1]); expect(n.length).toBe(1 + 2 + 1 + 1); expect(n[1][2]).toBeGreaterThan(0); expect(barb(0, -65 * k, true)[1][2]).toBeLessThan(0); expect(barb(0.5, 0)).toEqual([]);
  });
  it('commands', () => { for (const c of ['FORECAST', 'CEILING', 'WINDS']) expect(parse(c)).toEqual({ cmd: c }); expect(parse('HIDE WINDS').name).toBe('winds'); expect(parse('PAGE 20').n).toBe(20); });
});
