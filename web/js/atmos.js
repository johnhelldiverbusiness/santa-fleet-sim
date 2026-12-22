// International Standard Atmosphere to 47 km (ISO 2533). Mirrors pipeline/atmos.py. SI units.
export const G0 = 9.80665, R_AIR = 287.05287, GAMMA = 1.4, R_EARTH_ATM = 6356766;
const LAYERS = [
  [0, 288.15, -0.0065, 101325.0],
  [11000, 216.65, 0, 22632.06],
  [20000, 216.65, 0.001, 5474.889],
  [32000, 228.65, 0.0028, 868.0187],
  [47000, 270.65, 0, 110.9063],
];
export const geopotential = (z) => (R_EARTH_ATM * z) / (R_EARTH_ATM + z);

export function isa(z) {
  const h = geopotential(z);
  if (h < 0 || h > 51000) throw new Error('ISA implemented for 0-51 km');
  let b = LAYERS[0];
  for (const l of LAYERS) if (h >= l[0]) b = l;
  const [hb, tb, lapse, pb] = b;
  const T = tb + lapse * (h - hb);
  const p = lapse === 0 ? pb * Math.exp((-G0 * (h - hb)) / (R_AIR * tb)) : pb * (T / tb) ** (-G0 / (lapse * R_AIR));
  return { T, p, rho: p / (R_AIR * T), a: Math.sqrt(GAMMA * R_AIR * T) };
}
export const tasFromMach = (mach, z) => mach * isa(z).a;
