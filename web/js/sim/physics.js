// Aircraft physics for the engine (Stage 4 fuel model, ported from pipeline/fuel.py, plus Stage 5 layers). SI units.
import { isa, tasFromMach, G0 } from '../atmos.js';

export const G = G0;
const SIGMA = 5.670374419e-8;
const v = (o) => o.value;

export const cruiseBurnKgS = (mass, ld, eta, vms, lhv) => (mass * G * vms) / (ld * eta * lhv);
export const energyHeight = (h, vms) => h + (vms * vms) / (2 * G);
// idle glide from e0 down to e1: [time s, distance m]
export function glide(e0, e1, ld) {
  return [ld * (Math.sqrt((2 * e0) / G) - Math.sqrt((2 * Math.max(e1, 0)) / G)), ld * (e0 - e1)];
}
// climb and accelerate from e0 up to e1 at excess thrust nx (g): [time s, distance m]
export function accelerate(e0, e1, nx) {
  return [(Math.sqrt((2 * e1) / G) - Math.sqrt((2 * Math.max(e0, 0)) / G)) / nx, (e1 - e0) / nx];
}
export const accelFuelKg = (mass, e0, e1, eta, lhv) => (mass * G * (e1 - e0)) / (eta * lhv);

/**
 * SR-72S model for one cruise condition. cruise = {mach, alt, ld, eta}; defaults to the delivery cruise.
 * Same equations as pipeline/fuel.py JetModel (that file is the Stage 4 reference; tests compare the two).
 */
export function jetModel(sc, cruise = null) {
  const s = sc.fleet.sr72s, r = sc.refuel;
  const c = cruise || { mach: v(s.cruise_mach), alt: v(s.cruise_alt_m), ld: v(s.cruise_lift_to_drag), eta: v(s.cruise_overall_efficiency) };
  const lhv = v(sc.fuel.special_fuel_lhv_mj_kg) * 1e6;
  const zfw = v(s.zero_fuel_mass_kg), usable = v(s.usable_fuel_kg), reserve = v(s.reserve_fuel_kg);
  const m = { zfw, usable, reserve, lhv, cruise: c };
  m.v = tasFromMach(c.mach, c.alt);
  m.eCruise = energyHeight(c.alt, m.v);
  m.vRef = tasFromMach(v(r.mach), v(r.alt_m));
  m.eRef = energyHeight(v(r.alt_m), m.vRef);
  m.burn = cruiseBurnKgS(zfw + usable / 2, c.ld, c.eta, m.v, lhv); // kg/s at mean cruise mass
  m.burnPerM = m.burn / m.v;
  // idle burn is a fraction of the delivery-cruise burn (engines at idle do not depend on the cruise chosen)
  const fast = cruise ? jetModel(sc) : null;
  m.idle = v(s.idle_burn_fraction) * (fast ? fast.burn : m.burn);
  const gl = v(s.glide_lift_to_drag), nx = v(s.accel_excess_thrust_g), etaA = v(s.accel_efficiency);
  if (m.eCruise > m.eRef) {
    [m.descT, m.descD] = glide(m.eCruise, m.eRef, gl);
  } else { m.descT = 0; m.descD = 0; }
  m.descFuel = m.idle * m.descT;
  m.subBurn = cruiseBurnKgS(zfw + (reserve + usable) / 2, v(s.subsonic_lift_to_drag), v(s.subsonic_efficiency), m.vRef, lhv);
  m.joinT = v(r.join_min) * 60;
  m.joinFuel = m.subBurn * m.joinT;
  m.hookupMinT = v(r.hookup_min) * 60;
  m.boomRate = v(r.boom_rate_kg_min) / 60;
  [m.climbT, m.climbD] = m.eCruise > m.eRef ? accelerate(m.eRef, m.eCruise, nx) : [0, 0];
  m.climbFuel = accelFuelKg(zfw + usable, m.eRef, m.eCruise, etaA, lhv);
  [m.toT, m.toD] = accelerate(0, m.eCruise, nx);
  m.toFuel = accelFuelKg(zfw + usable, 0, m.eCruise, etaA, lhv);
  [m.landT, m.landD] = glide(m.eCruise, 0, gl);
  m.landFuel = m.idle * m.landT;
  m.bingo = reserve + m.descFuel + m.joinFuel;
  m.contact = (fuelAtContact) => {
    const deficit = usable - fuelAtContact;
    const t = Math.max(m.hookupMinT, deficit / (m.boomRate - m.subBurn));
    const burned = m.subBurn * t;
    return [t, deficit + burned, burned];
  };
  const fc = m.bingo - m.descFuel - m.joinFuel;
  const [ct, transfer, cburn] = m.contact(fc);
  m.cycle = {
    descent_s: m.descT, descent_km: m.descD / 1000, descent_kg: m.descFuel,
    join_s: m.joinT, join_kg: m.joinFuel,
    contact_s: ct, contact_kg: cburn, transfer_kg: transfer,
    climb_s: m.climbT, climb_km: m.climbD / 1000, climb_kg: m.climbFuel,
    total_s: m.descT + m.joinT + ct + m.climbT,
    fuel_after_kg: usable - m.climbFuel,
    cruise_between_s: (usable - m.climbFuel - m.bingo) / m.burn,
  };
  m.cycle.burn_kg = m.cycle.descent_kg + m.cycle.join_kg + m.cycle.contact_kg + m.cycle.climb_kg;
  m.summary = {
    tas_ms: m.v, burn_kg_s: m.burn, burn_kg_h: m.burn * 3600, burn_kg_km: m.burnPerM * 1000,
    refuel_tas_ms: m.vRef, bingo_kg: m.bingo, usable_kg: usable, reserve_kg: reserve,
    takeoff_s: m.toT, takeoff_km: m.toD / 1000, takeoff_kg: m.toFuel,
    landing_s: m.landT, landing_km: m.landD / 1000, landing_kg: m.landFuel,
    subsonic_burn_kg_h: m.subBurn * 3600, mach: c.mach, alt_m: c.alt, cycle: m.cycle,
  };
  return m;
}

// change of cruise condition between two models a -> b: extra time (s) and fuel (kg) beyond flying the same ground
// distance at b's cruise. Speeding up = climb/accelerate; slowing down = idle glide (never counted as a time saving).
export function modeChange(sc, a, b) {
  const s = sc.fleet.sr72s;
  if (b.eCruise > a.eCruise) {
    const [t, d] = accelerate(a.eCruise, b.eCruise, v(s.accel_excess_thrust_g));
    const f = accelFuelKg(a.zfw + a.usable / 2, a.eCruise, b.eCruise, v(s.accel_efficiency), a.lhv);
    return { dt: Math.max(0, t - d / b.v), dfuel: Math.max(0, f - (d / b.v) * b.burn), t, d };
  }
  const [t, d] = glide(a.eCruise, b.eCruise, v(s.glide_lift_to_drag));
  return { dt: Math.max(0, t - d / b.v), dfuel: Math.max(0, a.idle * t - (d / b.v) * b.burn), t, d };
}

export function sr71BurnKgH(sc) {
  const r = sc.fleet.sr71_reference;
  const tas = tasFromMach(v(r.cruise_mach), v(r.cruise_alt_m));
  return 3600 * cruiseBurnKgS(v(r.zero_fuel_mass_kg) + v(r.usable_fuel_kg) / 2, v(r.cruise_lift_to_drag),
    v(r.cruise_overall_efficiency), tas, v(sc.fuel.special_fuel_lhv_mj_kg) * 1e6);
}

// ---------------------------------------------------------------- layer 2: present glider
// Energy-height glide in two phases: hypersonic L/D from release down to the transition energy, then subsonic L/D.
export function glider(sc, release = null) {
  const p = sc.layers.present_release, s = sc.fleet.sr72s;
  const alt = release ? release.alt : v(s.cruise_alt_m);
  const vRel = release ? release.v : tasFromMach(v(s.cruise_mach), alt);
  const e0 = energyHeight(alt, vRel);
  const vTr = tasFromMach(v(p.transition_mach), v(p.transition_alt_m));
  const e1 = energyHeight(v(p.transition_alt_m), vTr);
  const [t1, d1] = glide(e0, e1, v(p.hypersonic_lift_to_drag));
  const d2 = v(p.subsonic_lift_to_drag) * e1;
  const t2 = d2 / v(p.terminal_speed_ms);
  const down = (d1 + d2) / 1000;
  return {
    release_alt_m: alt, release_v_ms: vRel, energy_height_m: e0, transition_energy_m: e1,
    hypersonic_km: d1 / 1000, hypersonic_min: t1 / 60, subsonic_km: d2 / 1000, subsonic_min: t2 / 60,
    downrange_km: down, crossrange_km: down * v(p.crossrange_fraction), flight_min: (t1 + t2) / 60,
  };
}

// ---------------------------------------------------------------- layer 3: sonic boom (Carlson, NASA TP-1122, 1978)
// dp = Kp Kr sqrt(pv pg) (M^2 - 1)^(1/8) h^(-3/4) l^(3/4) Ks
export function carlsonPa({ mach, alt, length, ks, kr = 2.0, kp = 1.0 }) {
  if (mach <= 1) return 0;
  const pv = isa(alt).p, pg = isa(0).p;
  return kp * kr * Math.sqrt(pv * pg) * (mach * mach - 1) ** 0.125 * alt ** -0.75 * length ** 0.75 * ks;
}
export const PSF = 47.88025898; // Pa per lb/ft^2
// shape factor calibrated so the SR-71 (32.74 m) at Mach 3, 80,000 ft gives the measured 0.9 psf (NASA Dryden FS-016)
export function calibratedKs(sc) {
  const b = sc.layers.sonic_boom;
  if (v(b.shape_factor) != null) return v(b.shape_factor);
  const unit = carlsonPa({ mach: 3.0, alt: 80000 * 0.3048, length: 32.74, ks: 1, kr: v(b.reflection_factor), kp: v(b.amplification_factor) });
  return (0.9 * PSF) / unit;
}
// Mach cutoff: the lowest Mach at which the boom reaches the ground (no wind) = a_ground / a_altitude
export const machCutoff = (alt) => isa(0).a / isa(alt).a;
export function boomSummary(sc) {
  const b = sc.layers.sonic_boom, s = sc.fleet.sr72s;
  const ks = calibratedKs(sc), L = v(s.length_m);
  const args = { ks, kr: v(b.reflection_factor), kp: v(b.amplification_factor), length: L };
  const fastPa = carlsonPa({ ...args, mach: v(s.cruise_mach), alt: v(s.cruise_alt_m) });
  const qm = v(b.quiet_mach), qa = v(b.quiet_alt_m), cutoff = machCutoff(qa);
  const quietPa = qm < cutoff ? 0 : carlsonPa({ ...args, mach: qm, alt: qa });
  return {
    ks, fast_pa: fastPa, fast_psf: fastPa / PSF, quiet_pa: quietPa, quiet_mach: qm, quiet_alt_m: qa, cutoff_mach: cutoff,
    limit_pa: v(b.limit_pa), needs_slowdown: fastPa > v(b.limit_pa),
    sr71_check_pa: carlsonPa({ ...args, length: 32.74, mach: 3.0, alt: 80000 * 0.3048 }),
  };
}

// ---------------------------------------------------------------- layer 4: heating and cool-down
const sutherland = (T) => (1.458e-6 * T ** 1.5) / (T + 110.4);
export function heatSummary(sc, model, landGlideS) {
  const h = sc.layers.heat, c = model.cruise;
  const atm = isa(c.alt), M = c.mach, Pr = 0.71, cp = 1005, gm = 1.4;
  const tStag = atm.T * (1 + ((gm - 1) / 2) * M * M);
  const tRec = atm.T * (1 + v(h.recovery_factor) * ((gm - 1) / 2) * M * M);
  // flat-plate turbulent heating (Reynolds analogy), radiative equilibrium skin: eps sigma T^4 = hc (Tr - T)
  const x = v(h.reference_length_m);
  const re = (atm.rho * model.v * x) / sutherland(atm.T);
  const st = 0.0296 * re ** -0.2 * Pr ** (-2 / 3);
  const hc = st * atm.rho * model.v * cp;
  const eps = v(h.skin_emissivity);
  let lo = atm.T, hi = tRec;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (eps * SIGMA * mid ** 4 > hc * (tRec - mid)) hi = mid; else lo = mid;
  }
  const tSkin = (lo + hi) / 2;
  const ta = v(h.ground_ambient_k);
  const tSoak = atm.T + v(h.soak_fraction) * (tSkin - atm.T);
  const tLand = ta + (tSoak - ta) * Math.exp(-landGlideS / 60 / v(h.air_cooling_tau_min));
  const safe = v(h.safe_temp_k);
  const cool = tLand <= safe ? 0 : v(h.ground_cooling_tau_min) * Math.log((tLand - ta) / (safe - ta));
  return {
    stagnation_k: tStag, recovery_k: tRec, reynolds: re, h_w_m2k: hc, skin_equilibrium_k: tSkin,
    soak_k: tSoak, at_landing_k: tLand, safe_k: safe, cooldown_min: cool,
  };
}
