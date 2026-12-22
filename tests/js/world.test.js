// Random nights, closures from real weather, dead reckoning of real aircraft, and keeping windows on the screen.
import { describe, it, expect } from 'vitest';
import { chooseNight, setNight, seedsOf, setSeeds } from '../../web/js/night.js';
import { closuresFrom, advance, rainLevel, stormSystems, inRing, kmBetween } from '../../web/js/live.js';
import { outlook, airHTML } from '../../web/js/world_panel.js';
import { fit } from '../../web/js/windows.js';

describe('which night', () => {
  const draw = () => 77;
  it('is random on ordinary days, kept over a style change, fixed on Christmas', () => {
    expect(chooseNight({ draw })).toEqual({ mode: 'random', n: 77 });
    expect(chooseNight({ draw, kept: 12 }).n).toBe(12);
    expect(chooseNight({ draw, christmas: true, kept: 12 })).toEqual({ mode: 'actual', n: null });
    expect(chooseNight({ draw, standard: true }).mode).toBe('standard');
    expect(chooseNight({ draw, christmas: true, seed: 5 }).n).toBe(5);
  });
  it('changes both seeds and can put them back', () => {
    const sc = { events: { tonight: { seed: { value: 2 }, actual: [] } }, layers: { spares: { seed: { value: 9 } } } }, was = seedsOf(sc);
    setNight(sc, 40); expect(sc.events.tonight.seed.value).toBe(40); expect(sc.layers.spares.seed.value).not.toBe(9); expect(sc.events.tonight.actual).toBeUndefined();
    setSeeds(sc, was); expect(seedsOf(sc)).toEqual(was);
  });
});
describe('real weather', () => {
  const hours = (gust, vis = 9000, code = 3) => ({ hourly: { time: gust.map((_, i) => `2026-12-24T${String(i).padStart(2, '0')}:00`), wind_gusts_10m: gust, visibility: gust.map(() => vis), snowfall: gust.map(() => 0), weather_code: gust.map(() => code) } });
  it('closes a base for the hours below limits and joins hours close together', () => {
    const c = closuresFrom([hours([10, 55, 60, 20, 52, 10, 10, 10, 70]), hours([10, 10])], [{ code: 'A' }, { code: 'B' }], 2026);
    expect(c).toEqual([{ base: 'A', t0: 60, t1: 300, why: 'HIGH WIND' }, { base: 'A', t0: 480, t1: 540, why: 'HIGH WIND' }]);
  });
  it('names the cause, and a missing visibility closes nothing', () => {
    expect(closuresFrom([hours([5], 9000, 95)], [{ code: 'A' }], 2026)[0].why).toBe('THUNDERSTORM');
    expect(closuresFrom([hours([5], 200)], [{ code: 'A' }], 2026)[0].why).toBe('LOW VISIBILITY');
    expect(closuresFrom([hours([5], null)], [{ code: 'A' }], 2026)).toEqual([]);
  });
});
it('moves an aircraft along its course, also over the date line', () => {
  const [la, lo] = advance(['X', 0, 179.5, 0, 250, 90], 600); expect(la).toBeCloseTo(0, 6); expect(lo).toBeCloseTo(-179.151, 2);
  const [n] = advance(['X', 10, 0, 0, 200, 0], 1000); expect(n).toBeCloseTo(11.799, 2);
});
it('keeps a window inside its area and above its smallest size', () => {
  expect(fit({ x: -20, y: 900, w: 50, h: 40 }, 800, 600, [100, 60])).toEqual({ x: 0, y: 540, w: 100, h: 60 });
  expect(fit({ x: 700, y: 595, w: 300, h: null }, 800, 600, [100, 60])).toEqual({ x: 500, y: 586, w: 300, h: null });
});
describe('storms from the satellite picture', () => {
  it('reads the colours of the NASA scale back to amounts', () => {
    expect([[0, 120, 75], [0, 145, 41], [133, 212, 0], [245, 224, 0], [255, 129, 23], [255, 38, 38], [69, 0, 0]].map(([r, g, b]) => rainLevel(r, g, b, 255))).toEqual([1, 1, 1, 2, 2, 3, 3]);
    expect([[152, 244, 244], [91, 149, 211], [74, 102, 201], [119, 7, 146]].map(([r, g, b]) => rainLevel(r, g, b, 255))).toEqual([4, 4, 5, 6]); expect(rainLevel(128, 128, 128, 0)).toBe(0);
  });
  it('joins one storm over the date line and puts its centre there', () => {
    const L = new Uint8Array(720 * 360); for (let y = 160; y < 180; y++) for (const x of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 710, 711, 712, 713, 714, 715, 716, 717, 718, 719]) L[y * 720 + x] = 3;
    const s = stormSystems(L); expect(s.length).toBe(1); expect(Math.abs(s[0].lon)).toBeGreaterThan(179.5); expect(s[0].lat).toBeCloseTo(5, 0); expect(s[0].heavy / (400 * 55.6 ** 2)).toBeCloseTo(1, 1);
  });
});
it('finds a place inside an area, distances, and the next hours below limits', () => {
  const box = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]; expect(inRing(box, 5, 5)).toBe(true); expect(inRing(box, 15, 5)).toBe(false);
  expect(kmBetween({ lat: 0, lon: 0 }, { lat: 0, lon: 90 })).toBeCloseTo(10007.5, 0);
  const h = { time: ['2026-12-22T06:00', '2026-12-22T09:00'], weather_code: [3, 95], wind_gusts_10m: [5, 5], snowfall: [0, 0], visibility: [9000, 9000] }, now = Date.parse('2026-12-22T06:30Z');
  expect(outlook(h, now)).toBe('THUNDERSTORM 220900Z'); expect(outlook({ ...h, weather_code: [3, 3] }, now)).toBe('OPEN');
});
it('call signs from outside cannot put markup on the page', () => {
  const x = { a: ['<img src=x>', 1, 1, 9000, 200, 90, 'A"<b>', 0, '7700'], lat: 1, lon: 1 }, html = airHTML({ st: { traffic: { as_of: 1 }, error: {} } }, [], [x], { lat: 0, lon: 0 });
  expect(html).not.toMatch(/<img|<b>/); expect(html).toContain('7700 EMERGENCY');
});
