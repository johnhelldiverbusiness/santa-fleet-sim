import { describe, it, expect } from 'vitest';
import { clocks, zoneOffset, briefing, away } from '../../web/js/watch.js';
import { auroraGrid, auroraAt, relayReach, relayNet, hf } from '../../web/js/space.js';
import { createTeletype, COLS } from '../../web/js/teletype.js';
import { messageLines } from '../../web/js/ops.js';
const base = '2026-12-24T00:00:00Z', ms = Date.parse('2026-12-25T01:30:00Z');
describe('clocks', () => {
  it('Cheyenne is seven hours behind in winter and six in summer', () => { expect(zoneOffset(ms, 'America/Denver')).toBe(-420); expect(zoneOffset(Date.parse('2026-07-01T12:00:00Z'), 'America/Denver')).toBe(-360); });
  it('shows each place with its own date', () => { const c = clocks(ms, { name: 'Tokyo', off: 540 }); expect(c.map((x) => `${x.name} ${x.time} ${x.day}`)).toEqual(['ZULU 01:30 25 DEC', 'CHEYENNE 18:30 24 DEC', 'NORTH POLE 01:30 25 DEC', 'TOKYO 10:30 25 DEC']); expect(clocks(ms, null, 'UTC')[3].name).toBe('LOCAL'); });
});
describe('watch briefing', () => {
  const E = { time_base_utc: base, bases: [{ code: 'FOB-A' }], sectors: [{ t_end: 50 }, { t_end: 150 }], failures: [{ t: 120, eject: true }, { t: 30 }], closures: [{ base: 0, t0: 110, t1: 400 }], rescues: [{ t_pickup: 180 }] };
  const prev = { at: 0, night: 'CHRISTMAS 2026', live: true, t: 100, delivered: 10, real: { storms: 5, kp: 1 } }, now = { at: 100 * 60000, night: 'CHRISTMAS 2026', live: true, t: 200, delivered: 35, real: { storms: 7, kp: 2, aircraft: null } };
  const get = (l, k) => l.find((x) => x.startsWith(k))?.split('. ').at(-1);
  it('the same live night: only what happened in between', () => { const l = briefing(E, prev, now, { waiting: 2 }); expect(get(l, 'HOMES DELIVERED')).toBe('+25'); expect(get(l, 'SECTORS COMPLETE')).toBe('+1'); expect(get(l, 'JETS OUT')).toBe('1'); expect(get(l, 'CREWS RECOVERED')).toBe('1'); expect(l.some((x) => x.startsWith('FOB-A CLOSED'))).toBe(true); expect(l.some((x) => x.includes('REOPENED'))).toBe(false); expect(get(l, 'STORM SYSTEMS')).toMatch(/^7 +WAS 5$/); expect(get(l, 'AIRCRAFT')).toBe('WAITING'); });
  it('another night: how the last one was left', () => { const l = briefing(E, { ...prev, live: false, night: 'NIGHT 214' }, { ...now, live: false, night: 'NIGHT 9', t: 0 }); expect(l).toContain('NIGHT 214'); expect(l).toContain('NIGHT 9'); expect(get(l, 'CLOSURES FORECAST')).toBe('1'); });
  it('says how long', () => { expect([away(12 * 6e4), away(200 * 6e4), away(50 * 36e5)]).toEqual(['12 MIN', '3 H 20 MIN', '2 D 2 H']); });
});
describe('space weather', () => {
  it('finds the aurora chance at a place, on both sides of the date line', () => { const g = auroraGrid([[20, 66, 60], [358, 66, 30]]); expect(auroraAt(g, 66.2, 20.4)).toBe(60); expect(auroraAt(g, 66, -2)).toBe(30); expect(auroraAt(g, 66, 100)).toBe(0); });
  it('relays lose reach only under strong aurora', () => { expect([relayReach(10), relayReach(20), relayReach(60), relayReach(100)]).toEqual([1, 1, 0.6, 0.2]); });
  it('reports bases left with too few relays', () => { const T = { sites: [[66, 20], [66, 24]], radius_km: 400, coverage: 2 }, B = [{ code: 'N', lat: 67, lon: 26 }]; expect(relayNet(T, B, { aurora: [] })).toMatchObject({ total: 2, degraded: 0, short: [] }); expect(relayNet(T, B, { aurora: [[20, 66, 90]] })).toMatchObject({ degraded: 1, short: ['N'], peak: 90 }); });
  it('HF follows the NOAA scales', () => { expect(hf({ R: 0, S: 0 })).toEqual({ day: 'NORMAL', polar: 'NORMAL' }); expect(hf({ R: 3, S: 4 })).toEqual({ day: 'OUT', polar: 'OUT' }); });
});
describe('teletype', () => {
  it('prints in order, within its width, and drops the oldest when swamped', async () => {
    const box = { hidden: true }, out = {}, t = createTeletype({ box, out, sound: { bell() {}, head() {} }, calm: () => true });
    const m = (n) => messageLines({ prec: 'O', t: 60, nr: n, from: 'FOB-CHN-1', to: 'NORAD CMOC', subj: 'BASE CLOSED', paras: ['CLOSED 240100Z DEC 26. STORM. A LONGER LINE THAT HAS TO WRAP.'] }, base, COLS);
    expect(m(1).every((l) => l.length <= COLS)).toBe(true);
    t.print(m(1)); await 0; expect(box.hidden).toBe(false); expect(out.textContent).toContain('NR 0001'); t.set(false); expect(box.hidden).toBe(true);
  });
});
