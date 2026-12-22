import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { jetModel, glider, carlsonPa, calibratedKs, boomSummary, machCutoff, heatSummary, PSF, modeChange } from '../../web/js/sim/physics.js';
import { runNight, withLayers, rng, segDistKm, unit, arcKm } from '../../web/js/sim/engine.js';
import { nodeInputs, scenario } from './node_inputs.js';

const sc = scenario();

describe('physics (Stage 4 port matches pipeline/fuel.py)', () => {
  const m = jetModel(sc);
  it('cruise burn and cycle', () => {
    expect(m.burn * 3600).toBeCloseTo(35899, -1);
    expect(m.cycle.total_s / 60).toBeCloseTo(50.7, 1);
    expect(m.bingo).toBeCloseTo(4896, -1);
  });
  it('boom transfer never exceeds the boom rate', () => {
    expect(m.cycle.transfer_kg / (m.cycle.contact_s / 60)).toBeLessThanOrEqual(sc.refuel.boom_rate_kg_min.value + 1e-9);
  });
  it('speeding up costs time and fuel; slowing down never saves time', () => {
    const q = jetModel(sc, { mach: 1.1, alt: 18000, ld: 7, eta: 0.3 });
    const up = modeChange(sc, q, m), down = modeChange(sc, m, q);
    expect(up.dt).toBeGreaterThan(0);
    expect(up.dfuel).toBeGreaterThan(0);
    expect(down.dt).toBeGreaterThanOrEqual(0);
  });
});

describe('layer 2: glider', () => {
  it('down-range = L/D x energy height, by hand', () => {
    const g = glider(sc);
    const e0 = 24000 + 1786.32 ** 2 / (2 * 9.80665);
    expect(g.energy_height_m).toBeCloseTo(e0, -1);
    const hand = (2.5 * (e0 - g.transition_energy_m) + 5 * g.transition_energy_m) / 1000;
    expect(g.downrange_km).toBeCloseTo(hand, 2); // integration step vs closed form
    expect(g.crossrange_km).toBeCloseTo(0.35 * g.downrange_km, 6);
  });
});

describe('layer 3: sonic boom (Carlson, NASA TP-1122)', () => {
  it('calibrated shape factor reproduces the SR-71 0.9 psf', () => {
    const ks = calibratedKs(sc);
    expect(carlsonPa({ mach: 3, alt: 24384, length: 32.74, ks }) / PSF).toBeCloseTo(0.9, 6);
  });
  it('boom scales by hand from the SR-71 to the SR-72S', () => {
    const b = boomSummary(sc);
    const ratio = Math.sqrt(2930.6 / 2788.4) * (35 / 8) ** 0.125 * (24000 / 24384) ** -0.75 * (33 / 32.74) ** 0.75;
    expect(b.fast_psf / (0.9 * ratio)).toBeCloseTo(1, 2);
  });
  it('Mach cutoff at 18 km is a_ground / a_alt', () => {
    expect(machCutoff(18000)).toBeCloseTo(340.294 / 295.07, 2);
    expect(boomSummary(sc).quiet_pa).toBe(0); // Mach 1.1 < cutoff: no boom on the ground
  });
});

describe('layer 4: heat', () => {
  it('stagnation temperature and a skin between ambient and recovery', () => {
    const m = jetModel(sc), h = heatSummary(sc, m, m.landT);
    expect(h.stagnation_k).toBeCloseTo(220.65 * (1 + 0.2 * 36), -1);
    expect(h.skin_equilibrium_k).toBeGreaterThan(800);
    expect(h.skin_equilibrium_k).toBeLessThan(h.recovery_k);
    expect(h.cooldown_min).toBeGreaterThan(0);
  });
});

describe('engine helpers', () => {
  it('seeded random numbers repeat', () => {
    const a = rng(42), b = rng(42);
    for (let i = 0; i < 5; i++) expect(a()).toBe(b());
  });
  it('distance to a segment', () => {
    // 1 degree north of the middle of an equator segment: ~111 km
    expect(segDistKm(unit(1, 0.5), unit(0, 0), unit(0, 1))).toBeCloseTo(111.2, 0);
    // beyond the end: distance to the end point
    expect(segDistKm(unit(0, 3), unit(0, 0), unit(0, 1))).toBeCloseTo(arcKm(unit(0, 3), unit(0, 1)), 6);
  });
});

describe('engine runs (all layers and Stage 4 only)', () => {
  let inp, all, s4;
  beforeAll(async () => {
    inp = await nodeInputs();
    all = runNight(withLayers(sc, sc.layers.order.value), inp);
    s4 = runNight(withLayers(sc, ['refuel']), inp, { exactBases: true });
  }, 120000);

  it('Stage 4 parity with pipeline/build_fleet.py', () => {
    const py = JSON.parse(readFileSync(new URL('../../web/data/fleet.json', import.meta.url)));
    expect(s4.totals.sectors).toBe(py.totals.sectors);
    expect(s4.totals.jets).toBe(py.totals.jets);
    expect(Math.abs(s4.totals.refuels / py.totals.refuels - 1)).toBeLessThan(0.01); // JS books transfers from fuel on board
    expect(Math.abs(s4.totals.tankers / py.totals.tankers - 1)).toBeLessThan(0.03);
  });
  for (const name of ['all', 's4']) {
    it(`${name}: every home counted once, nobody outside the window, fuel and duty kept`, () => {
      const r = name === 'all' ? all : s4, c = r.checks, T = r.totals;
      expect(Math.abs(T.homes_delivered + T.missed_homes - T.homes) / T.homes).toBeLessThan(1e-9);
      expect(c.visits_outside_window).toBe(0);
      expect(c.min_fuel_at_contact_kg).toBeGreaterThanOrEqual(c.reserve_kg - 1e-6);
      expect(c.min_fuel_at_landing_kg).toBeGreaterThanOrEqual(c.reserve_kg - 1e-6);
      expect(c.fuel_conservation_rel_error).toBeLessThan(1e-9);
      expect(c.requests_beyond_glide).toBe(0);
      expect(c.tracks_out_of_tanker_reach).toEqual([]);
      expect(c.tanker_sorties_over_endurance).toBe(0);
      expect(c.crew_over_limit).toBe(0);
      expect(c.separation_conflicts_left).toBe(0);
    });
  }
  it('spares: with the planned reserve no home is missed, and spares held cover the sorties', () => {
    expect(all.totals.failures).toBeGreaterThan(0);
    expect(all.totals.missed_homes).toBe(0);
    expect(all.totals.spares_used).toBeLessThanOrEqual(all.totals.jet_spares);
  });
  it('present release keeps the door rate and duty limits', () => {
    expect(all.checks.release_rate_peak_per_s).toBeLessThanOrEqual(all.checks.release_rate_max_per_s + 1e-6);
    expect(all.checks.longest_duty_min).toBeLessThanOrEqual(all.checks.duty_limit_min + 1e-6);
  });
  it('same scenario, same night (seeded)', () => {
    const again = runNight(withLayers(sc, sc.layers.order.value), inp);
    expect(again.totals).toEqual(all.totals);
    expect(again.failures.map((f) => f.t)).toEqual(all.failures.map((f) => f.t));
  });
  it('fleet adds up: scheduled + spares = total, bases account for every departure', () => {
    const T = all.totals;
    expect(T.jets + T.jet_spares).toBe(T.jets_total);
    expect(all.bases.reduce((a, b) => a + b.departures, 0)).toBe(T.sectors);
    expect(all.bases.reduce((a, b) => a + b.tanker_sorties, 0)).toBe(T.tanker_sorties);
    expect(all.requests.reduce((a, r) => a + r.kg, 0) + all.totals.divert_topup_kg).toBeCloseTo(T.special_fuel_transferred_kg, 3);
  });
});
