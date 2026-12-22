import { describe, it, expect, beforeAll } from 'vitest';
import { coverLists, greedyCover, capacitatedCover, stationSorties } from '../../web/js/sim/support.js';
import { runNight, withLayers, unit, arcKm } from '../../web/js/sim/engine.js';
import { nodeInputs, scenario } from './node_inputs.js';

const sc = scenario();
const pts = (ll) => ll.map(([a, b]) => ({ vec: unit(a, b) }));

describe('cover algorithms', () => {
  it('coverLists finds points within the radius, including at the pole and across the date line', () => {
    const P = pts([[90, 0], [89, 45], [0, 179.5], [0, -179.5], [0, 0]]);
    const L = coverLists(P, [unit(90, 0), unit(0, 180)], 200, arcKm);
    expect([...L[0]].sort()).toEqual([0, 1]);
    expect([...L[1]].sort()).toEqual([2, 3]);
  });
  it('greedy cover: three clusters need three discs; double cover needs two discs each', () => {
    const P = pts([[0, 0], [0, 0.5], [10, 10], [10, 10.5], [-20, 40], [-20, 40.5]]);
    const L = coverLists(P, P.map((p) => p.vec), 100, arcKm);
    expect(greedyCover(P.length, L, 1).chosen.length).toBe(3);
    const two = greedyCover(P.length, L, 2);
    expect(two.chosen.length).toBe(6);
    expect(two.uncovered).toBe(0);
  });
  it('capacitated cover respects the capacity', () => {
    const P = pts([[0, 0], [0, 0.1], [0, 0.2], [0, 0.3], [0, 0.4]]);
    const C = P.map((p) => p.vec);
    const L = coverLists(P, C, 100, arcKm);
    expect(capacitatedCover(P.length, L, 2, C.map(() => 1), C, P, arcKm).chosen.length).toBe(3); // ceil(5 / 2)
  });
  it('station sorties cover the whole window with handovers', () => {
    const so = stationSorties(0, 1000, 300, 30, 0, 60);
    expect(so[0].on0).toBe(0);
    expect(so.at(-1).on1).toBe(1000);
    for (let i = 1; i < so.length; i++) expect(so[i].on0).toBe(so[i - 1].on1 - 30); // 30 min overlap
    expect(so.length).toBe(Math.ceil((1000 - 30) / (300 - 30)));
  });
});

describe('support fleet on a full night (all layers)', () => {
  let r;
  beforeAll(async () => { r = runNight(withLayers(sc, sc.layers.order.value), await nodeInputs()); }, 120000);
  it('every Stage 6 check passes', () => {
    const c = r.support.checks;
    expect(c.rescue_points_outside).toBe(0);
    expect(c.tinsel_points_under).toBe(0);
    expect(c.rq24_late_jobs).toBe(0);
    expect(c.rq24_over_endurance).toBe(0);
    expect(c.e25_all_covered).toBe(true);
    expect(c.e25_max_km).toBeLessThanOrEqual(c.e25_radius_km + 1e-6);
    expect(c.e25_over_duty).toBe(0);
    expect(c.c27_late).toBe(0);
  });
  it('HH-28 reach = speed x (response time - launch)', () => {
    const h = sc.support.hh28;
    expect(r.support.hh28.reach_km).toBeCloseTo(h.cruise_kmh.value * (h.response_h.value - h.launch_min.value / 60), 6);
  });
  it('E-25 on station is never below the controller-capacity floor', () => {
    for (const [, onSt, airborne] of r.support.e25.counts) expect(onSt).toBeGreaterThanOrEqual(Math.ceil(airborne / r.support.e25.capacity));
  });
  it('C-26 trips carry the whole pre-season tonnage', () => {
    const c = r.support.c26, pay = sc.support.c26.payload_kg.value;
    expect(c.trips * pay).toBeGreaterThanOrEqual(c.tonnes * 1000 - 1e-6);
    expect(c.trips).toBeLessThan(c.tonnes * 1000 / pay + c.per_base.length);
  });
  it('crews: second duties need the minimum rest', () => {
    for (const m of r.crew.moves.filter((x) => x.why === 'swap')) expect(m.need - m.ready).toBeGreaterThanOrEqual(m.ride - 1e-6);
    expect(r.crew.over_limit).toBe(0);
  });
});
