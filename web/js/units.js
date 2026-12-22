// Exact unit conversions. SI inside the code; these are for display. Mirrors pipeline/units.py.
export const FT = 0.3048;
export const MILE = 1609.344;
export const NMI = 1852;
export const KNOT = NMI / 3600;
export const LB = 0.45359237;
export const KMH = 1000 / 3600;

export const mToFt = (m) => m / FT;
export const ftToM = (ft) => ft * FT;
export const msToKt = (v) => v / KNOT;
export const ktToMs = (v) => v * KNOT;
export const msToKmh = (v) => v / KMH;
export const msToMph = (v) => (v * 3600) / MILE;
export const kmToMi = (km) => (km * 1000) / MILE;
export const kgToLb = (kg) => kg / LB;
export const kToC = (k) => k - 273.15;
export const kToF = (k) => ((k - 273.15) * 9) / 5 + 32;

// "24,384 m (80,000 ft)" style dual display
export function fmtAlt(m) {
  return `${Math.round(m).toLocaleString('en-US')} m (${Math.round(mToFt(m)).toLocaleString('en-US')} ft)`;
}
export function fmtDist(m) {
  const km = m / 1000;
  return `${fmtBig(km)} km (${fmtBig(kmToMi(km))} mi)`;
}

// 1.23 B / 456.0 M / 56,300 (three figures from 10,000 up) / 1,234
export function fmtBig(x) {
  const a = Math.abs(x);
  if (a >= 1e9) return `${(x / 1e9).toFixed(2)} B`;
  if (a >= 1e6) return `${(x / 1e6).toFixed(1)} M`;
  if (a >= 1e4) { const p = 10 ** (Math.floor(Math.log10(a)) - 2); return (Math.round(x / p) * p).toLocaleString('en-US'); }
  return Math.round(x).toLocaleString('en-US');
}
