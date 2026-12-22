// The War Room board, message traffic and launch authorization read the simulated night and nothing else.
import { describe, it, expect, beforeAll } from 'vitest';
import { runNight } from '../../web/js/sim/engine.js';
import { sleighcon, boardLines, baseLines, buildTraffic, messageLines, checklist, authCodes, dtg, WIDTH } from '../../web/js/ops.js';
import { nodeInputs, scenario, withLayers } from './node_inputs.js';

import { realTime } from '../../web/js/timewindow.js';

describe('Christmas in real time', () => {
  const U = Date.parse, base = U('2026-12-24T00:00Z'), t0 = U('2026-12-24T06:00Z'), t1 = U('2026-12-25T17:30Z'), at = (s, day = '12-24') => realTime(U(s), base, t0, t1, day);
  it('follows the real clock through the night, in any year', () => {
    expect(at('2026-12-25T01:22:07Z', '12-25')).toBe(U('2026-12-25T01:22:07Z')); expect(at('2031-12-24T21:00Z')).toBe(U('2026-12-24T21:00Z'));
  });
  it('noon and midnight on Christmas Eve in New York are 17:00 and 05:00 Zulu', () => {
    expect(at('2026-12-24T12:00:00-05:00')).toBe(U('2026-12-24T17:00Z')); expect(at('2026-12-24T00:00:00-05:00')).toBe(U('2026-12-24T05:00Z')); expect(at('2026-12-25T00:00:00-05:00', '12-25')).toBe(U('2026-12-25T05:00Z'));
  });
  it('covers 24 and 25 December where the viewer is, from Kiritimati to Baker Island, and nothing else', () => {
    expect(at('2026-12-23T10:01Z', '12-24')).toBe(U('2026-12-23T10:01Z')); expect(at('2026-12-24T10:01Z', '12-25')).not.toBe(null); expect(at('2026-12-26T11:59Z', '12-25')).toBe(U('2026-12-26T11:59Z'));
    for (const [s, d] of [['2026-12-24T04:59Z', '12-23'], ['2026-12-25T18:00Z', '12-26'], ['2026-12-26T12:00Z', '12-26'], ['2026-07-04T12:00Z', '7-4'], ['2027-01-01T00:00Z', '1-1']]) expect(at(s, d), s).toBe(null);
  });
});

let E, S, inp;
beforeAll(async () => { inp = await nodeInputs(); S = withLayers(scenario(), 'all'); E = runNight(S, inp); }, 60000);

describe('war room', () => {
  it('writes military date-time groups in Zulu, across midnight', () => {
    expect(dtg('2026-12-24T00:00:00Z', 1260)).toBe('242100Z DEC 26'); expect(dtg('2026-12-24T00:00:00Z', 1445)).toBe('250005Z DEC 26');
  });
  it('SLEIGHCON follows the night: normal, forecast, base closed, crew down', () => {
    const first = Math.min(...E.closures.map((c) => c.known), ...E.failures.map((f) => f.t));
    expect(sleighcon(E, first - 1).level).toBe(5);
    const c = [...E.closures].sort((a, b) => a.known - b.known)[0]; expect(sleighcon(E, c.known).level).toBe(4);
    for (const x of E.closures) expect(sleighcon(E, x.t0 + 1).level).toBeLessThanOrEqual(3);
    for (const r of E.rescues) { expect(sleighcon(E, r.t + 1).level).toBe(2); expect(sleighcon(E, r.t_pickup + 1).level).toBeGreaterThan(2); }
    const bad = { ...E, failures: [{ ...E.failures[0], missed_homes: 1200 }] };
    expect(sleighcon(bad, E.sectors[E.failures[0].sector].window_end + 1)).toEqual({ level: 1, why: '1,200 HOMES MISSED' });
  });
  it('lists every base once, closed ones first, and fits its columns', () => {
    const c = E.closures[0], B = baseLines(E, c.t0 + 1);
    expect(new Set(B.map((b) => b.code)).size).toBe(E.bases.length); expect(B[0].st).toBe('CLS'); expect(B.filter((b) => b.st === 'CLS').map((b) => b.i)).toContain(c.base);
    for (const b of B) { expect(b.text.length).toBeLessThanOrEqual(24); expect(b.text).not.toMatch(/NaN|undefined/); }
    for (const l of boardLines(E, 1260, { jets: 265, tankers: 45, station: 3, delivered: 113773784 }, 55)) expect(l.length).toBeLessThanOrEqual(55);
  });
});

describe('message traffic', () => {
  it('has one message for each real event, in time order, numbered', () => {
    const M = buildTraffic(E), n = (s) => M.filter((m) => m.subj === s).length;
    expect(n('BASE CLOSED')).toBe(E.closures.length); expect(n('CREW EJECTION')).toBe(E.totals.ejections); expect(n('CREW RECOVERED')).toBe(E.rescues.length);
    M.forEach((m, i) => { expect(m.nr).toBe(i + 1); if (i) expect(m.t).toBeGreaterThanOrEqual(M[i - 1].t); });
    expect(new Set(M.map((m) => m.key)).size).toBe(M.length);
  });
  it('fits a teletype line and never prints a hole in the data', () => {
    for (const m of buildTraffic(E, { authorized: 360 })) for (const l of messageLines(m, E.time_base_utc)) { expect(l.length).toBeLessThanOrEqual(WIDTH); expect(l).not.toMatch(/undefined|NaN|null/); }
  });
  it('an order goes out and the base answers it', () => {
    const s = structuredClone(S), o = { type: 'close', base: 'FOB-MEX-1', hours: 6, t: 1500 }; s.orders.value = [o];
    const M = buildTraffic(runNight(s, inp), { orders: [o], results: new Map([[o, '+22 JETS HELD.']]) }), a = M.find((m) => m.subj === 'BASE CLOSURE ORDER'), b = M.find((m) => m.subj === 'BASE CLOSED' && m.from === 'FOB-MEX-1');
    expect(a.to).toBe('FOB-MEX-1'); expect(a.paras.at(-1)).toContain('+22 JETS HELD'); expect(b.nr).toBeGreaterThan(a.nr); expect(b.paras[0]).toContain('YOUR ORDER');
  }, 30000);
});

describe('launch authorization', () => {
  it('checks the real plan, and its codes change with the plan', () => {
    const C = checklist(E); expect(C.find((c) => c.what === 'WEATHER').ok).toBe(false); for (const w of ['NIGHT PLAN', 'FUEL AT BASES']) expect(C.find((c) => c.what === w).ok, w).toBe(true);
    for (const c of C) expect(c.text.length).toBeLessThanOrEqual(76);
    const [a, b] = authCodes(E); expect(a).toMatch(/^[A-Z2-9]{4}$/); expect(b).toMatch(/^[A-Z2-9]{4}$/); expect(a).not.toBe(b); expect(authCodes(E)).toEqual([a, b]);
    expect(authCodes({ ...E, sectors: E.sectors.slice(1) })).not.toEqual([a, b]);
  });
});
