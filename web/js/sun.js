// Subsolar point (where the sun is overhead) for a UTC time.
// Low-precision solar coordinates from the Astronomical Almanac (also used by NOAA's simple calculator):
// accurate to ~0.01 deg in declination for 1950-2050, far finer than a 0.25 deg map cell.
const D2R = Math.PI / 180;
const norm180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

export function julianDay(ms) {
  return ms / 86400000 + 2440587.5;
}

export function subsolarPoint(ms) {
  const n = julianDay(ms) - 2451545.0; // days since J2000.0
  const L = (280.46 + 0.9856474 * n) % 360; // mean longitude
  const g = ((357.528 + 0.9856003 * n) % 360) * D2R; // mean anomaly
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R; // ecliptic longitude
  const eps = (23.439 - 0.0000004 * n) * D2R; // obliquity
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) / D2R;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda)) / D2R;
  const gmst = 280.46061837 + 360.98564736629 * n; // Greenwich mean sidereal time, deg
  return { lat: dec, lon: norm180(ra - gmst) };
}

// Solar elevation angle (deg) at a point, from the subsolar point.
export function solarElevation(lat, lon, sub) {
  const p1 = lat * D2R, p2 = sub.lat * D2R, dl = (lon - sub.lon) * D2R;
  const cosZ = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
  return 90 - Math.acos(Math.max(-1, Math.min(1, cosZ))) / D2R;
}
