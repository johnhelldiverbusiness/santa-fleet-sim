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

// a flat marker sits a little in front of the round Earth, or its lower half would sink into it
export function inFront(m) {
  m.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vec4 nearer = projectionMatrix * (mvPosition + vec4(0.0, 0.0, 0.03, 0.0)); gl_Position.z = nearer.z / nearer.w * gl_Position.w;'); };
  return m;
}

// country outlines -> line pieces [lon, lat, lon, lat]: a border shared by two countries is in the file twice, a coast once
export function splitBorders(rings) {
  const seen = new Map(), key = (a, b, c, d) => (a < c || (a === c && b < d) ? `${a},${b},${c},${d}` : `${c},${d},${a},${b}`);
  const each = (f) => { for (const r of rings) for (let i = 0; i + 3 < r.length; i += 2) f(r[i], r[i + 1], r[i + 2], r[i + 3]); };
  each((...s) => { const k = key(...s); seen.set(k, (seen.get(k) || 0) + 1); });
  const coast = [], inland = [];
  each((...s) => { if (s[1] < -89.9 && s[3] < -89.9) return; const n = seen.get(key(...s)); if (n > 1) { if (n < 1e9) { inland.push(s); seen.set(key(...s), 1e9); } } else coast.push(s); });
  return { coast, inland };
}

// centre of a grid cell
export function cellCenter(row, col, cellDeg) {
  return [90 - (row + 0.5) * cellDeg, -180 + (col + 0.5) * cellDeg];
}
