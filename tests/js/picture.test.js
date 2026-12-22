// Range rings, polar plot, data block, monitor controls and forms.
import { describe, it, expect } from 'vitest';
import { at, stepKm } from '../../web/js/rings.js';
import { unit, back } from '../../web/js/board.js';
import { dataBlock } from '../../web/js/desk.js';
import { form, foot } from '../../web/js/report.js';
import { latLonToXYZ } from '../../web/js/geo.js';
const ang = (a, b) => Math.acos(a.reduce((s, x, i) => s + x * b[i], 0) / Math.hypot(...a) / Math.hypot(...b));
describe('picture', () => {
  it('rings are at their distance, north is north, east is east', () => {
    for (const [la, lo] of [[0, 0], [51, 10], [-33, 151], [90, 0]]) { const p = latLonToXYZ(la, lo, 1); for (const b of [0, 1, 3, 5]) expect(ang(p, at(p, 500, b)) * 6371).toBeCloseTo(500, 1); }
    const p = latLonToXYZ(10, 20, 1), n = at(p, 300, 0), e = at(p, 300, Math.PI / 2); expect(ang(n, latLonToXYZ(10 + (300 / 6371) * 57.29578, 20, 1))).toBeLessThan(1e-4); expect(ang(e, latLonToXYZ(10, 22.7, 1))).toBeLessThan(0.002);
    expect([1.2, 1.5, 2, 2.5, 4].map(stepKm)).toEqual([50, 100, 250, 500, 1000]);
  });
  it('both plots go there and back; America is below the pole, east to its right', () => {
    for (const polar of [true, false]) for (const [la, lo] of [[40, -100], [-30, 150], [70, 20], [5, -179]]) { const [a, b] = back(...unit(la, lo, polar), polar); expect(a).toBeCloseTo(la, 6); expect(b).toBeCloseTo(lo, 6); }
    expect(unit(40, -100, true)[1]).toBeGreaterThan(0); expect(unit(40, -60, true)[0]).toBeGreaterThan(0);
  });
  it('data block: level in hundreds of feet, speed over the ground', () => {
    const v = 6371 / 60, it1 = { t0: 0, t1: 60, pos: (t) => latLonToXYZ(0, (t / 60) * 57.29578 * 0.5, 1) }; void v;
    expect(dataBlock(it1, 30, 24000)).toBe('FL787 1720KT'); expect(dataBlock({ t0: 0, t1: 9, pos: () => [1, 0, 0] }, 5, 7600, 0.8)).toBe('FL249 M0.8'); expect(dataBlock(null, 5, 1)).toBe(null);
  });
  it('form lines fill the width', () => { for (const w of [56, 69]) { expect(form(15, 'X', w).length).toBe(w); expect(foot(15, w).length).toBe(w); } });
});
