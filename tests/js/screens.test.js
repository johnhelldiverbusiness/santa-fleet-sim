// Aircraft sheet, radar station, console log and the telephone.
import { describe, it, expect, beforeAll } from 'vitest';
import { runNight } from '../../web/js/sim/engine.js';
import { buildFeed, buildLedger } from '../../web/js/feed.js';
import { sheetLines, fuelAt } from '../../web/js/sheet.js';
import { SITES, seen, horizon, polar, rowsOf } from '../../web/js/station.js';
import { sheet, file } from '../../web/js/paperlog.js';
import { answer } from '../../web/js/phone.js';
import { parse } from '../../web/js/commands.js';
import { setNight } from '../../web/js/night.js';
import { nodeInputs, scenario, withLayers } from './node_inputs.js';
let E;
beforeAll(async () => { const s = withLayers(scenario(), 'all'); setNight(s, 7); E = runNight(s, await nodeInputs()); }, 60000);
describe('screens', () => {
  it('fuel: full at take-off or nearly, never empty, right at landing', () => {
    let n = 0, good = 0; for (const s of E.sectors) { if (s.failed || s.divert) continue; n++; if (fuelAt(E, s, s.t_depart) > 0.9 * E.models[0].usable_kg) good++; expect(Math.abs(fuelAt(E, s, s.t_land) - s.fuel_land)).toBeLessThan(5); for (let k = 0; k <= 8; k++) expect(fuelAt(E, s, s.t_depart + ((s.t_land - s.t_depart) * k) / 8)).toBeGreaterThan(0); }
    expect(good / n).toBeGreaterThan(0.75);
  });
  it('every sheet fits its form, at any time', () => { for (const j of E.jets.slice(0, 60)) for (const t of [300, 1200, 2000]) for (const l of sheetLines(E, j, t, { status: 'DELIVERING', block: 'FL787 3510KT' })) expect(l.length, l).toBeLessThanOrEqual(56); });
  it('a silent jet shows nothing it could not have reported', () => { const l = E.lost[0], txt = sheetLines(E, E.jets.find((j) => j.id === l.jet), l.t0 + 1, { status: 'X', block: 'FL787 3510KT' }).join('\n'); expect(txt).toMatch(/NO CONTACT SINCE/); expect(txt).not.toMatch(/FUEL, EST|LEVEL|NEXT STOP/); });
  it('radar: only what is above its horizon', () => {
    const s = SITES.find((x) => x.name === 'EGLIN'), p = (km, alt, kind) => ({ lat: s.lat + km / 111.19, lon: s.lon, alt, kind, name: `T${km}` });
    expect(horizon(0, 24000)).toBeCloseTo(638, 0); expect(polar(s, p(300, 0)).km).toBeCloseTo(300, 0); expect(polar(s, p(300, 0)).brg).toBeCloseTo(0, 3);
    const l = seen(s, [p(600, 24000, 'jet'), p(600, 10000, 'civil'), p(300, 10000, 'civil'), p(790, 24000, 'jet')]); expect(l.map((x) => x.name)).toEqual(['T600', 'T300']); expect(rowsOf([], 5)).toContain('NO TRACKS');
  });
  it('log: a torn sheet holds exactly the lines since the last one', () => {
    const F = buildFeed(E, buildLedger(E, E.plan.homes)), a = sheet(E.time_base_utc, F, -Infinity, 900), b = sheet(E.time_base_utc, F, 900, 1500), all = sheet(E.time_base_utc, F, -Infinity, 1500); expect([...a, ...b]).toEqual(all); expect(file(E.time_base_utc, a, 1, -Infinity, 900)).toMatch(/SHEET 1/); expect(/[^\x20-\x7e]/.test(all.join(''))).toBe(false);
  });
  it('every base answers the telephone, shortly', () => { E.bases.forEach((b, i) => { for (const t of [500, 1300, 2100]) { const r = answer(E, i, t); expect(r[0]).toContain(b.code); expect(r.at(-1)).toBe('OUT.'); expect(r.length).toBeLessThanOrEqual(7); expect(r.join(' ')).not.toMatch(/undefined|NaN|null/); } }); const c = E.closures[0]; if (c) expect(answer(E, c.base, c.t0 + 1).join(' ')).toMatch(/CLOSED TO/); });
  it('commands', () => { expect(parse('CALL RUS-2')).toEqual({ cmd: 'CALL', base: 'FOB-RUS-2' }); expect(parse('CALL PARIS').error || parse('CALL PARIS').cmd).toBeTruthy(); expect(parse('SHEET 214').n).toBe(214); expect(parse('RADAR THULE').site).toBe('THULE'); expect(parse('PAGE 18').n).toBe(18); });
});
