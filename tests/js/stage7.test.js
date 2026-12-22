import { describe, it, expect, beforeAll } from 'vitest';
import { peak, queue, poissonQ } from '../../web/js/sim/logistics.js';
import { prepareMC, oneNight, monteCarlo, wilson } from '../../web/js/sim/montecarlo.js';
import { runNight, withLayers } from '../../web/js/sim/engine.js';
import { nodeInputs, scenario } from './node_inputs.js';

describe('logistics helpers', () => {
  it('peak counts the most overlapping intervals', () => {
    expect(peak([[0, 10], [5, 15], [10, 20]])).toBe(2); // [0,10) and [10,20) touch but do not overlap
    expect(peak([[0, 10], [1, 9], [2, 8]])).toBe(3);
    expect(peak([])).toBe(0);
  });
  it('queue: two bays, three jobs at once; the third waits for the first bay', () => {
    const q = queue([{ t: 0, dur: 10 }, { t: 0, dur: 20 }, { t: 0, dur: 5 }], 2);
    expect(q.done).toEqual([10, 20, 15]);
    expect(q.maxWait).toBe(10);
    expect(q.waited).toBe(1);
  });
  it('Poisson 99.9% quantile matches tables', () => {
    expect(poissonQ(1, 0.999)).toBe(5); // P(X<=4)=0.99634, P(X<=5)=0.99941
    expect(poissonQ(10, 0.999)).toBe(21); // P(X<=20)=0.99841, P(X<=21)=0.99919
    expect(poissonQ(0, 0.999)).toBe(0);
  });
  it('Wilson interval for 0 of 500 and 500 of 500', () => {
    const [lo0, hi0] = wilson(0, 500);
    expect(lo0).toBeCloseTo(0, 6);
    expect(hi0).toBeCloseTo(0.00762, 4);
    const [lo1] = wilson(500, 500);
    expect(lo1).toBeCloseTo(0.99238, 4);
  });
});

describe('the full night: logistics', () => {
  let E, sc;
  beforeAll(async () => {
    sc = (() => { const s = scenario(); return withLayers(s, s.layers.order.value); })();
    E = runNight(sc, await nodeInputs());
  }, 300000);
  it('no base over fuel storage or parking, no fuel below reserve, no departure late for a bay', () => {
    const c = E.logistics.checks;
    expect(c.fuel_below_reserve).toBe(0);
    expect(c.fuel_over_storage).toBe(0);
    expect(c.parking_over).toEqual([]);
    expect(c.departures_delayed_by_bays).toBe(0);
    expect(c.runway_short).toEqual([]);
  });
  it('fuel drawn at the bases equals what the aircraft use: every SR-72S departure fills up, tankers carry their offload', () => {
    const L = E.logistics, P = E.plan;
    const special = L.bases.reduce((a, b) => a + b.fuel.special.need_kg, 0);
    const departures = E.sectors.length - E.totals.grounded + E.jet_ferries.length + E.spare_flights.length;
    const transfer = E.sorties.reduce((a, s) => a + s.transferred, 0) + E.totals.divert_topup_kg;
    expect(special).toBeCloseTo(departures * P.usable_kg + transfer, -1);
  });
  it('every base starts with enough fuel or is topped up, and stock never goes negative', () => {
    for (const b of E.logistics.bases) for (const t of ['special', 'jet']) {
      expect(b.fuel[t].min_kg).toBeGreaterThanOrEqual(b.fuel[t].reserve_kg - 1e-6);
      expect(b.fuel[t].start_kg).toBeLessThanOrEqual(b.fuel[t].cap_kg + 1e-6);
    }
  });
  it('ships carry at least the fuel stockpiled', () => {
    const S = E.logistics.supply;
    const fuel = E.logistics.bases.reduce((a, b) => a + b.fuel.special.start_kg + b.fuel.jet.start_kg, 0);
    expect(S.ship_trips * sc.logistics.supply.ship_capacity_t.value * 1000).toBeGreaterThanOrEqual(fuel);
  });
  it('people total adds up', () => {
    const P = E.logistics.people;
    expect(P.total).toBe(P.flight_total + P.ground_crews + P.planners + P.forecasters + P.controllers + P.comms + P.medical + P.cooks);
  });
  it('parts stock covers expected use', () => {
    for (const p of E.logistics.maintenance.parts) expect(p.stock).toBeGreaterThanOrEqual(Math.ceil(p.expected));
  });
});

describe('Monte Carlo', () => {
  let M, sc;
  beforeAll(async () => {
    sc = (() => { const s = scenario(); return withLayers(s, s.layers.order.value); })();
    const E = runNight(sc, await nodeInputs(), { noFailures: true, logistics: false });
    M = prepareMC(E, sc);
  }, 300000);
  it('the planned night without failures delivers everything', () => {
    expect(M.E.totals.missed_homes ?? 0).toBe(0);
  });
  it('with every event switched off, every night is perfect', () => {
    const quiet = structuredClone(sc);
    for (const k of ['jet_failure_per_fh', 'tanker_failure_per_fh', 'storm_close_cold', 'storm_close_warm', 'outages_per_night', 'naughty_changes_per_home']) quiet.events[k].value = 0;
    const Mq = { ...M, sc: quiet };
    for (let s = 0; s < 5; s++) {
      const n = oneNight(Mq, s);
      expect(n.late).toBe(0);
      expect(n.jets_lost).toBe(0);
    }
  });
  it('is deterministic for a seed', () => {
    const a = oneNight(M, 42), b = oneNight(M, 42);
    expect(a.late).toBe(b.late);
    expect(a.log.map((l) => l.text)).toEqual(b.log.map((l) => l.text));
  });
  it('more spares never make things worse on average; no spares leaves homes late', () => {
    const none = monteCarlo(M, 100, 7, { spareJets: 0, spareTankers: 0 });
    const plan = monteCarlo(M, 100, 7);
    expect(none.p_perfect).toBeLessThan(0.05);
    expect(plan.p_perfect).toBeGreaterThan(0.95);
    expect(plan.late_mean).toBeLessThan(none.late_mean);
  });
  it('jet failures per night match the rate × delivering hours', () => {
    const m = monteCarlo(M, 300, 3);
    const hours = M.sectors.reduce((a, s) => a + (s.t_end - s.t_start), 0) / 60;
    const lam = sc.events.jet_failure_per_fh.value;
    const expected = M.sectors.reduce((a, s) => a + (1 - Math.exp(-lam * (s.t_end - s.t_start) / 60)), 0);
    expect(m.mean.jet_failures).toBeGreaterThan(expected * 0.85);
    expect(m.mean.jet_failures).toBeLessThan(expected * 1.15);
    expect(expected).toBeLessThan(lam * hours + 1e-9);
  });
});
