// Keeps the Monte Carlo and layer-breakdown results between visits (localStorage). The key is a hash of the simulation
// code itself, the data files' dates and the scenario, so an edit to either one makes the saved result unusable instead of wrong.
const DATA = ['routes.bin', 'routes_lanes.bin', 'routes.json', 'routes_lanes.json', 'base_candidates.json', 'corridors.json', 'winds.json'];
const FILES = ['engine', 'montecarlo', 'physics', 'support', 'logistics', 'inputs', 'worker'];
let codeHash = null;
// size and date of a data file: enough to notice a new download without reading megabytes
const stamp = (f) => fetch(new URL(`../data/${f}`, import.meta.url), { method: 'HEAD', cache: 'no-cache' }).then((r) => `${f} ${r.status} ${r.headers.get('last-modified')} ${r.headers.get('content-length')}`);
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
// the parts of the scenario that cannot change these results: the night's own events, orders, and display settings
export function relevant(sc) {
  const s = structuredClone(sc);
  delete s.orders; delete s.viewer; delete s.globe; delete s._about; if (s.events) delete s.events.tonight;
  return JSON.stringify(s);
}
export async function cacheKey(kind, sc, summary) {
  if (!globalThis.crypto?.subtle) return null; // only on localhost or https
  try {
    codeHash ??= sha((await Promise.all([...FILES.map((f) => `./sim/${f}.js`), './atmos.js'].map((f) => fetch(new URL(f, import.meta.url), { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })).concat(DATA.map(stamp)))).join('\n'));
    return `osn.${kind}.${await sha(`${await codeHash}|${relevant(sc)}|${JSON.stringify(summary)}`)}`;
  } catch { codeHash = null; return null; } // could not read the code: just run the simulation
}
export function load(key) { try { return key ? JSON.parse(localStorage.getItem(key)) : null; } catch { return null; } }
export function save(kind, key, value) {
  if (!key) return;
  try {
    const mine = Object.keys(localStorage).filter((k) => k.startsWith(`osn.${kind}.`)); // keep the three newest scenarios
    for (const k of mine.slice(0, Math.max(0, mine.length - 2))) localStorage.removeItem(k);
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or blocked: it is only a cache */ }
}
