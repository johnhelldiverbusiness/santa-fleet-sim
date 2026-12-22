// Traffic advisories: a tanker of ours close to a real aircraft. 10 NM and 3,000 ft, flying at the refueling level.
// Jets cruise at 24 km, far above anyone else, so they are left out. Only as true as the clock: exact when LIVE.
import { km } from './escort.js';
export const NEAR = { km: 18.5, m: 914, level: 7600 };
export function nearTraffic(tankers, aircraft, near = NEAR) {
  const low = aircraft.filter((x) => Math.abs(x.a[3] - near.level) <= near.m), out = [];
  for (const t of tankers) for (const x of low) {
    if (Math.abs(x.lat - t.lat) > 0.18) continue;
    const d = km(t, x); if (d <= near.km) out.push({ id: t.id, x, km: d, m: Math.abs(x.a[3] - near.level) });
  }
  return out;
}
