import { describe, it, expect } from 'vitest';
import { bar, nextRows, statusRows, lastDown, standDownLines } from '../../web/js/desk.js';
import { refAt } from '../../web/js/links.js';
const E = { time_base_utc: '2026-12-24T00:00:00Z', totals: { homes: 1000, jets_scheduled: 5, tankers: 2, missed_homes: 0 }, bases: [{ code: 'FOB-MRT-1' }, { code: 'NPHQ' }],
  sectors: [{ off: 540, jet: 0, t_depart: 10, t_start: 50, t_end: 90, t_land: 120, window_end: 200 }, { off: 0, jet: 1, t_depart: 30, t_start: 80, t_end: 130, t_land: 400, window_end: 300, failed: { t: 100, t_land: 150 } }],
  failures: [{ t: 100, sector: 1, spares: [], eject: false }], closures: [{ base: 0, known: 60, t0: 110, t1: 180, cause: 'storm' }], rescues: [], requests: [{ t: 70, sector: 0 }], sorties: [{ home: 220 }], spare_flights: [] };
describe('next', () => {
  const at = (t) => nextRows(E, t, { last: 130 }, 21, 99).map((r) => r.text);
  it('is in time order and fits the column', () => { const l = at(0); expect([...l].sort()).toEqual(l); expect(l.every((x) => x.length <= 21)).toBe(true); expect(l[0]).toBe('00:10 SLEIGH 100 UP'); });
  it('does not give away a storm before its forecast, nor a failure', () => { expect(at(0).join()).not.toMatch(/MRT|FAIL|FAULT/); expect(at(61).join()).toContain('01:50 MRT-1 CLOSES'); });
  it('ends with the last aircraft down', () => { expect(lastDown(E)).toBe(220); expect(at(210)).toContain('03:40 ALL DOWN'); });
});
describe('status', () => {
  const o = { st: { deliver: 1, quiet: 0, refuel: 1, transit: 0, spare: 0, tAir: 1 }, delivered: 500, waiting: 2 };
  it('every row fits, tight or not', () => { for (const n of [6, 99]) { const l = statusRows(E, 120, o, 20, n); expect(l.length).toBeLessThanOrEqual(n); expect(l.every((r) => r.text.length <= 20)).toBe(true); } });
  it('colors only what needs attention', () => { const l = statusRows(E, 120, o, 20); expect(l.find((r) => r.text.startsWith('BASES')).cls).toBe('care'); expect(l.find((r) => r.text.startsWith('TANKERS')).cls).toBe(''); });
  it('bar', () => { expect(bar(0.5, 4)).toBe('██░░'); expect(bar(2, 3)).toBe('███'); });
});
describe('stand down', () => { it('adds up', () => { const l = standDownLines(E, { delivered: 999.4, last: 130 }).join('\n'); expect(l).toContain('HOMES DELIVERED .......... 1,000'); expect(l).toContain('240340Z DEC 26'); expect(l).toContain('MISSION COMPLETE.'); }); });
describe('links', () => {
  const s = 'GUARDIAN 03 TO MRT-1, SLEIGH 214, SLEIGH 01. TRACK ASIA-29', f = (w) => refAt(s, s.indexOf(w) + 1, (c) => c === 'FOB-MRT-1');
  it('finds what is under the pointer', () => { expect(f('GUARDIAN')).toMatchObject({ kind: 'hh28', n: 3 }); expect(f('MRT')).toMatchObject({ kind: 'base', code: 'FOB-MRT-1' }); expect(f('SLEIGH 214')).toMatchObject({ kind: 'jet', n: 214 }); expect(f('SLEIGH 01')).toMatchObject({ kind: 'reindeer' }); expect(f('TRACK')).toMatchObject({ kind: 'track', name: 'ASIA-29' }); });
  it('and nothing between or unknown', () => { expect(f(' TO')).toBe(null); expect(refAt('ABC-1', 1, () => false)).toBe(null); });
});
