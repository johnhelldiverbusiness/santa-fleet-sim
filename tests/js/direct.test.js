// The browser's own reading of MET Norway must match serve.py's (same cases as tests/test_serve.py).
import { describe, it, expect } from 'vitest';
import { wmoOf, metHours, atHour, direct } from '../../web/js/direct.js';
const met = (symbol) => { const d = { air_temperature: -3, dew_point_temperature: -4, wind_speed: 10, wind_from_direction: 90, cloud_area_fraction_low: 80 }, step = (time, k) => ({ time, data: { instant: { details: d }, [k]: { summary: { symbol_code: symbol }, details: { precipitation_amount: 6 } } } });
  return { properties: { timeseries: [step('2026-12-24T12:00:00Z', 'next_1_hours'), step('2026-12-24T13:00:00Z', 'next_6_hours'), step('2026-12-24T19:00:00Z', 'next_6_hours')] } }; };
describe('without serve.py', () => {
  it('MET Norway in the shape of Open-Meteo', () => {
    const h = metHours(met('snow'), '2026-12-24', '2026-12-24'); expect(h.time).toEqual([12, 13, 14, 15, 16, 17, 18, 19].map((x) => `2026-12-24T${x}:00`));
    expect(h.snowfall.slice(0, 2)).toEqual([4.2, 0.7]); expect([h.wind_speed_10m[0], h.wind_gusts_10m[0], h.visibility[0], h.cloud_cover_mid[0]]).toEqual([19.4, 29.2, null, null]); expect(new Set(Object.values(h).map((v) => v.length)).size).toBe(1);
    expect(atHour(h, Date.UTC(2026, 11, 24, 13, 10)).time).toBe('2026-12-24T13:00');
  });
  it('symbols', () => { const c = { clearsky_day: 0, partlycloudy_night: 2, cloudy: 3, fog: 45, lightrain: 61, heavysnow: 75, rainshowers_day: 80, heavyrainandthunder: 95 }; for (const k in c) expect(wmoOf(k)).toBe(c[k]); });
  it('says what the web page cannot have', async () => { await expect(direct('traffic', '')).rejects.toThrow('NOT AVAILABLE ONLINE'); });
});
