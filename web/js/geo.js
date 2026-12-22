// Sphere geometry. Mirrors pipeline/geo.py.
export const R_EARTH = 6371008.8; // m, IUGG mean radius

const rad = (d) => (d * Math.PI) / 180;

export function haversineM(lat1, lon1, lat2, lon2, r = R_EARTH) {
  const p1 = rad(lat1), p2 = rad(lat2);
  const dp = p2 - p1, dl = rad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a))); // atan2 form stays exact near antipodes
}

// lat/lon (deg) -> xyz, y up. Matches THREE.SphereGeometry's equirectangular UVs:
// lon 0 -> +x, lon -90 -> +z, lon ±180 -> -x (texture seam).
export function latLonToXYZ(lat, lon, radius = 1) {
  const phi = rad(90 - lat);
  const theta = rad(lon + 180);
  return [
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  ];
}

// centre of a grid cell
export function cellCenter(row, col, cellDeg) {
  return [90 - (row + 0.5) * cellDeg, -180 + (col + 0.5) * cellDeg];
}
