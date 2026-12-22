// Countdown, auto camera and after action map: what they show, without a screen.
import { describe, it, expect } from 'vitest';
import { reports, countdownRows, countdownEvents, counting, launchT } from '../../web/js/countdown.js';
import { bestEvent, cut, keyOf } from '../../web/js/director.js';
import { losses, mapLines, xy, MAP_W, MAP_H } from '../../web/js/aftermap.js';
const E = { time_base_utc: '2026-12-24T00:00:00Z', bases: [{ code: 'NPHQ' }, { code: 'FOB-RUS-4' }, { code: 'FOB-AUS-1' }], sectors: [{ base_dep: 2, t_depart: 400, window_end: 900 }, { base_dep: 1, t_depart: 600, window_end: 900 }],
  closures: [{ base: 1, t0: 390, t1: 500 }], rescues: [{ sector: 1, t_pickup: 800 }], spare_flights: [{ t_launch: 720 }],
  failures: [{ t: 700, sector: 0, jet: 3, cause: 'jet', lat: 1, lon: 2, missed_homes: 5 }, { t: 650, sector: 1, jet: 4, eject: true, lat: 3, lon: 4, missed_homes: 0 }] };
describe('countdown', () => {
  it('every base reports once, first to fly first, all before launch', () => { const R = reports(E); expect(R.map((r) => r.code)).toEqual(['FOB-AUS-1', 'FOB-RUS-4', 'NPHQ']); expect(R.every((r) => r.t < launchT(E) && r.t >= 345)).toBe(true); expect(R[1].go).toBe(false); });
  it('rows fit and count down', () => { expect(counting(E, 339)).toBe(false); expect(counting(E, 341)).toBe(true); expect(counting(E, 400)).toBe(false); for (const w of [20, 24]) { const l = countdownRows(E, 399.5, w, 7); expect(l.every((r) => r.text.length <= w)).toBe(true); expect(l[0].text).toMatch(/T-00:00:30$/); expect(l[1].text).toMatch(/2\/3$/); } });
  it('says so when a base cannot go', () => { expect(countdownEvents(E).map((e) => e.text)).toContain('2 OF 3 BASES READY'); });
});
describe('auto camera', () => {
  const tg = { kind: 'base', id: 0 }, F = [{ t: 1, kind: 'eject', text: 'a', target: tg }, { t: 9, kind: 'launch', text: 'b', target: tg }, { t: 10, kind: 'fault', text: 'c', target: tg }, { t: 12, kind: 'eject', text: 'd', target: tg }];
  it('takes the most important recent thing, never the future, never twice', () => { expect(bestEvent(F, 11, 1).text).toBe('c'); expect(bestEvent(F, 11, 1, new Set([keyOf(F[2])])).text).toBe('b'); expect(bestEvent(F, 5, 1)).toBe(null); });
  it('only something urgent cuts in early', () => { expect(cut(5, F[2])).toBe(false); expect(cut(5, F[3])).toBe(true); expect(cut(2, F[3])).toBe(false); expect(cut(10, null)).toBe(true); });
});
describe('after action map', () => {
  it('lists losses in order, only up to now', () => { expect(losses(E, 660).length).toBe(1); expect(losses(E, 750).map((x) => x.text)).toEqual([' 1 SLEIGH 104 10:50Z DOWN', ' 2 SLEIGH 103 11:40Z FAULT']); expect(losses(E, 900)[0].text).toMatch(/SAFE$/); });
  it('text fits a page, points fit the map', () => { const l = mapLines(E, 950, 100); expect(l[0]).toMatch(/^CMC FORM 16 .*MAP$/); expect(l.at(-1)).toMatch(/PAGE 1 OF 1$/); expect(l[2]).toBe('100 HOMES DELIVERED, 5 MISSED'); expect(l.every((x) => x.length <= 56)).toBe(true); for (const p of [[84, -180], [-58, 180]]) { const [x, y] = xy(...p); expect(x >= 0 && x < MAP_W && y >= 0 && y < MAP_H).toBe(true); } });
});
