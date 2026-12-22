// Tonight's storms, ejections and rescues, and commander orders given during the night.
import { describe, it, expect, beforeAll } from 'vitest';
import { runNight, unit, arcKm } from '../../web/js/sim/engine.js';
import { buildFeed, buildLedger } from '../../web/js/feed.js';
import { nodeInputs, scenario, withLayers } from './node_inputs.js';

const feedOf = (E) => buildFeed(E, buildLedger(E, E.plan.homes));
let inp, E, S;
beforeAll(async () => { inp = await nodeInputs(); S = withLayers(scenario(), 'all'); E = runNight(S, inp); }, 60000);
const withOrders = (list) => { const s = structuredClone(S); s.orders.value = list; return runNight(s, inp); };

describe('storms and rescues tonight', () => {
  it('the default night has storms and a rescue, and still delivers every home', () => {
    expect(E.closures.length).toBeGreaterThan(0);
    expect(E.rescues.length).toBeGreaterThan(0);
    expect(E.totals.missed_homes).toBe(0);
    expect(E.checks.visits_outside_window).toBe(0);
  });
  it('nothing takes off from or lands at a closed base', () => { expect(E.checks.flights_using_closed_base).toBe(0); });
  it('fuel still balances and no diverted jet runs dry', () => {
    expect(E.checks.fuel_conservation_rel_error).toBeLessThan(1e-9);
    expect(E.checks.min_fuel_after_divert_kg).toBeGreaterThan(0);
  });
  it('rescue time: launch delay plus distance / 500 km/h, inside the 3 h response limit', () => {
    for (const r of E.rescues) {
      const km = arcKm(unit(r.from_lat, r.from_lon), unit(r.at_lat, r.at_lon));
      const want = (r.orbit ? 0 : S.support.hh28.launch_min.value) + (60 * km) / S.support.hh28.cruise_kmh.value;
      expect(r.t_scene - r.t).toBeCloseTo(want, 6);
      expect(r.eta_min).toBeLessThanOrEqual(S.support.hh28.response_h.value * 60 + 1);
    }
  });
  it('storms and ejections off gives the calm night: the same fleet, no closures', () => {
    const s = structuredClone(S); s.events.tonight.storms.value = false; s.events.tonight.ejections.value = false;
    const C = runNight(s, inp);
    expect(C.closures.length + C.rescues.length).toBe(0);
    expect([C.totals.jets, C.totals.tankers, C.totals.sectors]).toEqual([E.totals.jets, E.totals.tankers, E.totals.sectors]);
  });
});

describe('commander orders', () => {
  const T0 = 1200;
  // everything the feed said before the order must still be true after it
  const past = (R) => feedOf(R).filter((e) => e.t < T0 && !e.members).map((e) => `${e.t.toFixed(3)} ${e.text}`);
  it('closing a base re-plans the night from that moment and leaves the past alone', () => {
    const counts = E.bases.map((b) => E.sectors.filter((s) => s.base_dep === b.id && s.t_depart > T0 && s.t_depart < T0 + 480).length);
    const b = E.bases[counts.indexOf(Math.max(...counts))];
    const O = withOrders([{ type: 'close', base: b.code, hours: 8, t: T0 }]);
    expect(O.closures.some((c) => c.base === b.id && c.cause === 'order')).toBe(true);
    expect(O.checks.flights_using_closed_base).toBe(0);
    expect(O.totals.grounded).toBeGreaterThan(E.totals.grounded);
    expect(O.checks.visits_outside_window).toBe(0);
    expect(O.spare_flights.filter((f) => !E.spare_flights.some((g) => g.t_launch === f.t_launch && g.sector === f.sector)).every((f) => f.t_launch >= T0 - 1e-6)).toBe(true);
    expect(past(O)).toEqual(past(E));
  });
  it('recalling a jet sends it home and a spare finishes its sector', () => {
    const k = E.sectors.findIndex((s) => !s.failed && s.t_start < T0 - 60 && s.t_end > T0 + 60);
    const O = withOrders([{ type: 'recall', sector: k, t: T0 }]);
    const f = O.failures.find((x) => x.sector === k);
    expect(f.cause).toBe('order');
    expect(f.spares.length).toBeGreaterThan(0);
    expect(past(O)).toEqual(past(E));
  });
  it('the same orders give the same night', () => {
    const o = [{ type: 'storm', base: E.bases[3].code, hours: 5, t: T0 }];
    expect(feedOf(withOrders(o)).map((e) => e.text)).toEqual(feedOf(withOrders(o)).map((e) => e.text));
  });
});
