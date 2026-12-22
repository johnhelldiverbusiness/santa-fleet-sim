import { describe, it, expect, beforeAll } from 'vitest';
import { validateScenario } from '../../web/js/scenario_io.js';
import { runNight, withLayers } from '../../web/js/sim/engine.js';
import { nodeInputs, scenario } from './node_inputs.js';

describe('scenario save/load', () => {
  const base = scenario();
  it('a saved scenario (round trip through JSON) loads with no problems', () => {
    const saved = JSON.parse(JSON.stringify(base));
    saved.layers.spares.spare_share.value = 0.2;
    expect(validateScenario(base, saved)).toEqual([]);
  });
  it('a scenario with a missing or mistyped value is refused, naming it', () => {
    const bad = structuredClone(base);
    delete bad.fleet.sr72s.length_m;
    bad.refuel.mach.value = 'fast';
    const errs = validateScenario(base, bad);
    expect(errs).toContain('missing fleet.sr72s.length_m');
    expect(errs).toContain('refuel.mach should be number');
  });
  it('something that is not a scenario at all is refused', () => {
    expect(validateScenario(base, { hello: 1 }).length).toBeGreaterThan(10);
  });
});

describe('dashboard series', () => {
  let E;
  beforeAll(async () => { const s = scenario(); E = runNight(withLayers(s, s.layers.order.value), await nodeInputs()); }, 300000);
  it('cool-down and service bays in use never exceed the bays; parking never exceeds the spots', () => {
    for (const b of E.logistics.bases) {
      expect(Math.max(...b.cool_series)).toBeLessThanOrEqual(b.cool_bays);
      expect(Math.max(...b.svc_series)).toBeLessThanOrEqual(b.svc_bays);
      expect(Math.max(...b.parked_series)).toBeLessThanOrEqual(b.parking_max);
      expect(Math.min(...b.open_bays)).toBeGreaterThanOrEqual(0);
    }
  });
  it('fuel stock through the night stays between the reserve and the storage limit', () => {
    for (const b of E.logistics.bases) for (const t of ['special', 'jet']) {
      const s = b[`${t}_series`];
      expect(Math.min(...s)).toBeGreaterThanOrEqual(b.fuel[t].reserve_kg - 1e-6);
      expect(Math.max(...s)).toBeLessThanOrEqual(b.fuel[t].cap_kg + 1e-6);
    }
  });
  it('cool-downs at a base add up to SR-72S landings × cool-down time (hand check)', () => {
    const P = E.plan, L = E.logistics;
    const landings = E.sectors.length + E.jet_ferries.length + E.spare_flights.length;
    const sampled = L.bases.reduce((a, b) => a + b.cool_series.reduce((x, y) => x + y, 0), 0) * L.series_step;
    expect(sampled / (landings * P.cool_min)).toBeGreaterThan(0.9);
    expect(sampled / (landings * P.cool_min)).toBeLessThan(1.1);
  });
});
