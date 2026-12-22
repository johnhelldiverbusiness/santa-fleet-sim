import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { runNight, withLayers } from '../../web/js/sim/engine.js';
import { nodeInputs, scenario } from './node_inputs.js';
import { buildLedger, buildFeed, nightSpan, zulu, midnightOffset, localClock, callSign, fmt } from '../../web/js/feed.js';

const meta = JSON.parse(readFileSync(new URL('../../web/data/records_meta.json', import.meta.url)));

describe('mission clock', () => {
  it('the night opens at 22:00 in UTC+14 (08:00Z on 24 Dec) and the last inhabited window closes at 05:00 in UTC−11 (16:00Z on 25 Dec)', () => {
    const n = nightSpan(meta.zones);
    expect(zulu(meta.time_base_utc, n.start)).toBe('24 DEC 08:00Z');
    expect(n.first.off_start).toBe(14 * 60);
    expect(zulu(meta.time_base_utc, n.end)).toBe('25 DEC 16:00Z');
    expect(n.last.off_end).toBe(-11 * 60);
    expect((n.end - n.start) / 60).toBe(32); // hand check: 22:00 at +14 to 05:00 at −11 = 25 h of offsets + 7 h window
    expect(zulu(meta.time_base_utc, n.end_any)).toBe('25 DEC 17:00Z'); // Baker Island, UTC−12, no homes
  });
  it('the midnight band centre: 08:00Z is midnight at UTC−8; 12:00Z at UTC+12 (and −12); 00:00Z at UTC+0', () => {
    expect(midnightOffset(480)).toBe(-480);
    expect(midnightOffset(720)).toBe(720);
    expect(midnightOffset(1440)).toBe(0);
    expect(localClock(meta.time_base_utc, 480, midnightOffset(480))).toBe('THU 00:00');
  });
  it('call signs and number formats', () => {
    expect(callSign.jet(1)).toBe('SLEIGH 101');
    expect(callSign.tanker(9)).toBe('MISTLETOE 09');
    expect(callSign.tinsel(0)).toBe('TINSEL 001');
    expect(fmt.t(31440)).toBe('31.4 T');
    expect(fmt.pct(0.12345)).toBe('12.3%');
  });
});

describe('ledger and feed on the full night', () => {
  let E, L, F, nodeHomes;
  beforeAll(async () => {
    const s = scenario();
    E = runNight(withLayers(s, s.layers.order.value), await nodeInputs());
    nodeHomes = E.plan.homes;
    L = buildLedger(E, nodeHomes);
    F = buildFeed(E, L, { zones: meta.zones });
  }, 300000);
  it('the homes counter equals the sum over sectors at several points in the night', () => {
    for (const f of [0.1, 0.3, 0.5, 0.7, 0.9, 1.01]) {
      const t = L.tFirst + f * (L.tLast - L.tFirst);
      const sum = E.sectors.reduce((a, _, k) => a + L.sectorDeliveredBy(k, t), 0);
      expect(L.deliveredBy(t)).toBeCloseTo(sum, 3);
    }
  });
  it('every SECTOR COMPLETE message adds up: their homes sum to the final total; delivered + missed = all homes', () => {
    const done = F.filter((e) => e.kind === 'sector');
    expect(done.length).toBe(E.sectors.filter((_, k) => L.sectors[k].homes > 0).length);
    expect(done.reduce((a, e) => a + e.homes, 0)).toBeCloseTo(L.total, 3);
    const all = nodeHomes.reduce((a, b) => a + b, 0), missed = L.sectors.reduce((a, s) => a + s.missed, 0);
    expect(L.total + missed).toBeCloseTo(all, 3);
  });
  it('when a sector completes, the counter includes all of that sector\'s homes', () => {
    for (const e of F.filter((x) => x.kind === 'sector')) expect(L.sectorDeliveredBy(e.sector, e.t)).toBeCloseTo(e.homes, 6);
  });
  it('the feed uses only the fixed templates, in time order, with valid levels and real objects', () => {
    const T = [/^SLEIGH \d+ LAUNCHED FROM \S+, SECTOR \d+$/, /^\d+ AIRCRAFT LAUNCHED FROM \S+ \(\d\d:\d\dZ–\d\d:\d\dZ\)$/,
      /^MISTLETOE \d\d+ ON STATION, TRACK \S+$/, /^\d+ TANKERS ON STATION \(\d\d:\d\dZ–\d\d:\d\dZ\)$/,
      /^SLEIGH \d+ REFUELING WITH MISTLETOE \d\d+$/, /^SLEIGH \d+ REFUEL COMPLETE, \d+\.\d T TRANSFERRED$/,
      /^SECTOR \d+ COMPLETE, [\d,]+ HOMES$/, /^SLEIGH \d+ ENGINE FAULT, RETURNING TO \S+$/,
      /^SLEIGH \d+ \(SPARE\) LAUNCHED TO COVER SECTOR \d+$/, /^\d+ SPARES LAUNCHED/, /^MILESTONE: [\d,]+ HOMES DELIVERED$/,
      /^FIRST PRESENT DELIVERED/, /^LAST PRESENT DELIVERED, [\d,]+ HOMES IN ALL$/, /^SECTOR \d+: [\d,]+ HOMES MISSED THEIR WINDOW$/,
      /^STORM FORECAST FOR \S+ AT \d\d:\d\dZ$/, /^\S+ CLOSED: (STORM|BY ORDER)\. (\d+ AIRCRAFT DIVERTING|REOPENS \d\d:\d\dZ)$/, /^\S+ REOPENED$/,
      /^SECTOR \d+ JET HELD AT \S+: BASE CLOSED$/, /^\d+ JETS HELD AT \S+: BASE CLOSED \(\d\d:\d\dZ–\d\d:\d\dZ\)$/, /^SECTOR \d+ BEHIND SCHEDULE, (\d+ H )?\d+ MIN$/,
      /^SLEIGH \d+: CREW EJECTION \d+°[NS] \d+°[EW]\. GUARDIAN \d+ (CALLED|DIVERTED), ETA (\d+ H )?\d+ MIN$/, /^GUARDIAN \d+ (LAUNCHED|LEFT ITS ALERT ORBIT), [\d,]+ KM TO GO$/,
      /^ALERT KC-25 LAUNCHED FROM \S+ TO TOP UP SLEIGH \d+, \d+\.\d T$/, /^GUARDIAN \d+ ON SCENE$/, /^GUARDIAN \d+: 2 CREW ABOARD, BOUND FOR \S+$/, /^MISTLETOE \d\d+ LAUNCHED FROM \S+, \S+ CLOSED$/, /^SLEIGH \d+ (TANKER LATE|RECALLED BY ORDER), RETURNING TO \S+$/];
    for (const e of F) {
      expect(T.some((r) => r.test(e.text)), e.text).toBe(true);
      expect(['info', 'caution', 'warning']).toContain(e.level);
      if (e.target?.kind === 'jet') expect(E.jets.some((j) => j.id === e.target.id)).toBe(true);
      if (e.target?.kind === 'tanker') expect(E.tankers.some((j) => j.id === e.target.id)).toBe(true);
    }
    for (let i = 1; i < F.length; i++) expect(F[i].t).toBeGreaterThanOrEqual(F[i - 1].t);
    expect(F.filter((e) => ['fault', 'eject'].includes(e.kind)).length).toBe(E.totals.failures);
    expect(F.filter((e) => e.kind === 'eject').length).toBe(E.rescues.length);
    expect(F.filter((e) => e.kind === 'closed').length).toBe(E.closures.length);
    expect(F.filter((e) => e.kind === 'closed').reduce((a, e) => a + e.diverting, 0)).toBe(E.totals.diversions);
  });
  it('milestones land when the counter passes them', () => {
    for (const e of F.filter((x) => x.kind === 'milestone')) {
      expect(L.deliveredBy(e.t)).toBeGreaterThanOrEqual(e.milestone);
      expect(L.deliveredBy(e.t - 0.01)).toBeLessThan(e.milestone);
    }
  });
  it('the same scenario gives the same feed (fixed seed)', async () => {
    const s = scenario();
    const E2 = runNight(withLayers(s, s.layers.order.value), await nodeInputs());
    const F2 = buildFeed(E2, buildLedger(E2, E2.plan.homes), { zones: meta.zones });
    expect(F2.map((e) => `${e.t.toFixed(4)} ${e.text}`)).toEqual(F.map((e) => `${e.t.toFixed(4)} ${e.text}`));
  });
});
