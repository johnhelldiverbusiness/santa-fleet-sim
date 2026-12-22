// CALL a base: the duty officer's short answer, from what the plan says at that minute.
import { callSign, hhmmZ } from './feed.js';
export function answer(E, i, t, { wx = null } = {}) {
  const B = E.bases[i], z = (m) => hhmmZ(E.time_base_utc, m), L = E.logistics, l = L?.bases[i], k = l ? Math.max(0, Math.min(l.special_series.length - 1, Math.floor((t - L.series_t0) / L.series_step))) : 0;
  const shut = (E.closures || []).find((c) => c.base === i && t >= c.t0 && t < c.t1), soon = (E.closures || []).find((c) => c.base === i && t >= c.known && t < c.t0);
  const up = E.sectors.filter((s) => s.base_dep === i && !s.failed?.grounded && t >= s.t_depart && t < (s.failed?.t_land ?? s.t_land)).length, held = E.failures.filter((f) => f.grounded && f.closed_base === i && f.t <= t && t < (shut?.t1 ?? -1)).length;
  const next = E.sectors.filter((s) => s.base_dep === i && s.t_depart > t && !s.failed?.grounded).sort((a, b) => a.t_depart - b.t_depart)[0], land = E.sectors.filter((s) => s.base_arr === i && !s.failed && s.t_land > t && s.t_depart <= t).sort((a, b) => a.t_land - b.t_land)[0];
  const f = l?.fuel.special.start_kg > 0 ? `FUEL ${Math.round((100 * l.special_series[k]) / l.fuel.special.start_kg)} PERCENT. ` : '';
  return [`${B.code}, DUTY OFFICER.`, shut ? `WE ARE CLOSED TO ${z(shut.t1)}, ${shut.why || (shut.cause === 'storm' ? 'STORM' : 'YOUR ORDER')}.${held ? ` ${held} JETS HELD.` : ''}` : `OPEN. ${up} JETS UP${l ? `, ${l.parked_series[k]} ON THE RAMP` : ''}.`,
    `${f}${next ? `NEXT OFF ${callSign.jet(next.jet)} AT ${z(next.t_depart)}.` : 'NO MORE LAUNCHES.'}`, land && `NEXT IN ${callSign.jet(land.jet)} AT ${z(land.t_land)}.`, soon && `STORM DUE ${z(soon.t0)}. WE WILL CLOSE.`, wx && `WEATHER ${wx}.`, 'OUT.'].filter(Boolean);
}
