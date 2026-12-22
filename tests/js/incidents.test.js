// Lost contact, a short tanker and children awake, on random nights only.
import { describe, it, expect, beforeAll } from 'vitest';
import { runNight, unit, arcKm } from '../../web/js/sim/engine.js';
import { buildFeed, buildLedger } from '../../web/js/feed.js';
import { buildTraffic, messageLines, WIDTH } from '../../web/js/ops.js';
import { setNight } from '../../web/js/night.js';
import { nodeInputs, scenario, withLayers } from './node_inputs.js';
let N = [], base, S;
beforeAll(async () => {
  const inp = await nodeInputs(); S = withLayers(scenario(), 'all'); base = runNight(S, inp);
  N = [1, 2, 3, 4, 5, 6, 214].map((n) => { const s = structuredClone(S); setNight(s, n); return runNight(s, inp); });
}, 90000);
describe('incidents', () => {
  it('none on the standard night; every kind turns up on random ones', () => {
    expect(base.lost).toBeUndefined(); expect(base.again).toBeUndefined();
    for (const k of ['lost', 'shortages', 'again']) expect(N.some((E) => E[k].length > 0), k).toBe(true);
  });
  it('fuel balances, everything lands in its window, nothing uses a closed base', () => {
    for (const E of N) { const c = E.checks; expect(c.fuel_conservation_rel_error).toBeLessThan(1e-9); expect(c.visits_outside_window).toBe(0); expect(c.flights_using_closed_base).toBe(0); expect(c.requests_beyond_glide).toBe(0); expect(c.tanker_min_fuel_left_kg).toBeGreaterThanOrEqual(0); expect(c.tanker_sorties_over_endurance).toBe(0); expect(c.crew_over_limit).toBe(0); expect(c.min_fuel_at_landing_kg).toBeGreaterThanOrEqual(c.reserve_kg - 1e-6); }
  });
  it('a held point is delivered later, by the same jet, after the rest of its sector', () => {
    for (const E of N) for (const a of E.again) { const s = E.sectors[a.sector]; expect(a.t).toBeGreaterThan(s.t_end - 1e-6); expect(a.t - a.t_hold).toBeGreaterThan(15); expect(E.visit[a.node]).toBeCloseTo(a.t, 2); expect(s.t_land).toBeGreaterThan(a.t); }
  });
  it('a short tanker: its jets meet another within the glide, one at a time on each boom', () => {
    for (const E of N) for (const h of E.shortages) {
      expect(h.moved.length).toBeGreaterThan(0); expect(E.requests.filter((r) => r.sortie === h.sortie && r.t > h.t && !r.off).length).toBe(0);
      for (const m of h.moved) { const r = E.requests.find((q) => q.sector === m.sector && q.t === m.t), so = E.sorties[r.sortie]; expect(so.track).toBe(m.track); expect(so.track).not.toBe(h.track); expect(r.t >= so.arrive && r.t + r.dur <= so.leave + 1e-6).toBe(true); const L = E.requests.filter((q) => q.sortie === r.sortie).sort((a, b) => a.t - b.t); L.forEach((q, i) => { if (i) expect(q.t).toBeGreaterThanOrEqual(L[i - 1].t + L[i - 1].dur - 1e-6); }); }
    }
  });
  it('a silent jet comes back, or its crew is found down at the end of the silence and not before', () => {
    for (const E of N) for (const l of E.lost) { expect(l.jet).not.toBeNull(); const f = E.failures.find((q) => q.sector === l.sector); if (l.down) { expect(f.eject).toBe(true); expect(f.t).toBeCloseTo(l.t1, 6); } else expect(f).toBeUndefined(); }
  });
  it('feed and messages say it, in their widths', () => {
    for (const E of N) { const t = buildFeed(E, buildLedger(E, E.plan.homes)).map((e) => e.text).join('\n'), M = buildTraffic(E); if (E.lost.length) expect(t).toMatch(/NO CONTACT SLEIGH \d+/); if (E.shortages.length) expect(t).toMatch(/SHORT OF FUEL/); if (E.again.length) expect(t).toMatch(/CHILD AWAKE/); for (const m of M) for (const l of messageLines(m, E.time_base_utc)) expect(l.length).toBeLessThanOrEqual(WIDTH); }
  });
  it('totals stay whole', () => { for (const E of N) expect(Math.abs(E.totals.homes_delivered + E.totals.missed_homes - E.totals.homes)).toBeLessThan(1); void unit; void arcKm; });
});
