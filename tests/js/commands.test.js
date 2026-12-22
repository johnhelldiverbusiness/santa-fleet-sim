// The command line, the Santa tracker, the printout, the units and scenario files from before storms existed.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse, run, HELP, LAYERS } from '../../web/js/commands.js';
import { findPlaces, trackPlace } from '../../web/js/tracker.js';
import { summaryLines, COLS } from '../../web/js/summary_export.js';
import { relevant } from '../../web/js/result_cache.js';
import { validateScenario, upgradeScenario } from '../../web/js/scenario_io.js';
import { fmtBig } from '../../web/js/units.js';
import { logLine } from '../../web/js/boot.js';
import { runNight } from '../../web/js/sim/engine.js';
import { computeHomes } from '../../web/js/data.js';
import { nodeInputs, scenario, withLayers } from './node_inputs.js';

const read = (f) => readFileSync(new URL(`../../web/${f}`, import.meta.url));
describe('command line', () => {
  it('reads the documented commands', () => {
    expect(parse('goto sleigh 214')).toEqual({ cmd: 'GOTO', target: { kind: 'jet', n: 214, text: 'SLEIGH 214' } });
    expect(parse('TIME 23:00Z')).toEqual({ cmd: 'TIME', day: null, min: 1380 });
    expect(parse('time 25 03:30')).toEqual({ cmd: 'TIME', day: 25, min: 210 });
    expect(parse('time 25 dec 0330z')).toEqual({ cmd: 'TIME', day: 25, min: 210 });
    expect(parse('close fob-mex-1 6')).toEqual({ cmd: 'ORDER', type: 'close', base: 'FOB-MEX-1', hours: 6 });
    expect(parse('hide jets')).toEqual({ cmd: 'LAYER', name: 'jets', on: false });
    expect(parse('monitor amber')).toEqual({ cmd: 'MONITOR', name: 'amber' });
    expect(parse('track rio de janeiro')).toEqual({ cmd: 'TRACK', town: 'RIO DE JANEIRO' });
    expect(parse('   ')).toEqual({ cmd: 'NOP' });
  });
  it('explains what is wrong instead of guessing', () => {
    for (const l of ['time 25:00', 'speed 7', 'show snowmen', 'close fob-mex-1 40', 'close paris', 'goto', 'recall mistletoe 1', 'page 21', 'monitor vga', 'xyzzy']) expect(parse(l).error, l).toBeTruthy();
  });
  it('every example in HELP is a valid command and fits 80 columns', async () => {
    for (const [ex] of HELP) for (const one of ex.split(/ \/ |, /)) { const r = parse(one.replace(/^(SHOW|HIDE)$/, '$1 JETS')); expect(r.error, one).toBeUndefined(); }
    for (const l of await run('help', {})) expect(l.length).toBeLessThanOrEqual(80);
  });
  it('calls the page for the rest', async () => { expect(await run('page 3', { page: ({ n }) => `P${n}` })).toEqual(['P3']); expect(await run('', {})).toBe(null); });
  it('SHOW and HIDE name real map layers', () => { const html = read('index.html').toString(); for (const n of Object.values(LAYERS)) expect(html).toContain(`name="${n}"`); });
});

describe('Santa tracker and printout on the full night', () => {
  let E, S, data, res, places, routes;
  beforeAll(async () => {
    S = withLayers(scenario(), 'all'); E = runNight(S, await nodeInputs());
    const load = (json, bin) => { const meta = JSON.parse(read(json)), b = read(bin), buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), C = { '<u2': Uint16Array, '<u4': Uint32Array, '<f4': Float32Array }, cols = {}; for (const f of meta.layout) cols[f.name] = new C[f.dtype](buf, f.offset, f.count); return { meta, cols }; };
    data = load('data/records_meta.json', 'data/records.bin'); res = computeHomes(data, S);
    const L = load('data/routes_lanes.json', 'data/routes_lanes.bin'); routes = { cols: L.cols, info: L.meta };
    places = JSON.parse(read('data/places.json')).places;
  }, 60000);
  it('finds towns by name, with accents, region or country, biggest first', () => {
    expect(findPlaces(places, 'london')[0].country).toBe('UNITED KINGDOM');
    expect(findPlaces(places, 'London, Canada')[0].country).toBe('CANADA');
    expect(findPlaces(places, 'São Paulo')[0].name).toBe('SAO PAULO');
    expect(findPlaces(places, 'qqqq')).toEqual([]);
  });
  it('gives big cities a delivery inside their own 22:00-05:00 window, by the aircraft that flies there', () => {
    for (const q of ['Tokyo', 'London', 'New York', 'Sydney', 'Nairobi', 'Sao Paulo', 'Mumbai', 'Honolulu', 'Reykjavik']) {
      const p = findPlaces(places, q)[0], r = trackPlace(p, { data, homes: res.homes, routes, E });
      expect(r, q).toBeTruthy(); expect(r.t, q).toBeGreaterThanOrEqual(r.open - 1e-6); expect(r.t, q).toBeLessThanOrEqual(r.close + 1e-6);
      const local = ((r.t + r.off) % 1440 + 1440) % 1440; expect(local >= 1320 || local <= 300, `${q} ${local}`).toBe(true);
      expect(r.from_km, q).toBeLessThan(250); expect(r.who, q).toMatch(/^SLEIGH \d+$/);
      const s = E.sectors[r.sector]; expect(r.node).toBeGreaterThanOrEqual(s.n0); expect(r.node).toBeLessThanOrEqual(s.n1);
    }
  });
  it('names the spare when the first jet dropped out before a town', () => {
    const f = E.failures.find((x) => x.spares.length), s = E.sectors[f.sector]; let seen = 0;
    for (let i = 0; i < data.meta.count && seen < 5; i += 1) {
      const n = routes.cols.record_node[i]; if (n < s.n0 || n > s.n1 || !(res.homes[i] > 0) || !(n > s.failed.node)) continue; seen++;
      const g = data.meta.grid_deg, r = trackPlace({ lat: 90 - (data.cols.cell_row[i] + 0.5) * g, lon: (data.cols.cell_col[i] + 0.5) * g - 180 }, { data, homes: res.homes, routes, E });
      if (r.sector === f.sector && r.node > s.failed.node) expect(r.spare).not.toBe(null);
    }
    expect(seen).toBeGreaterThan(0);
  });
  it('the printout fits its 96 columns, in printable characters', () => {
    const rows = summaryLines({ E, mc: null, sc: S, tiles: [['Homes tonight', '1.2 B', '0 late'], ['Cost', '12 M', 'in cookies']], checks: [{ cls: 'ok', text: 'All good' }, { cls: 'warn', text: 'x '.repeat(120).trim() }], fmtBig, stamp: '24 DEC 12:00Z' });
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) { expect(r.text.length).toBeLessThanOrEqual(COLS); expect(r.text).toMatch(/^[\x20-\x7e·°±²]*$/); }
  });
});

describe('small things', () => {
  it('large amounts are whole numbers with three figures, never "24 k m"', () => {
    expect([56321, 24000, 999999, 9999, 1234567, 2.345e9].map(fmtBig)).toEqual(['56,300', '24,000', '1,000,000', '9,999', '1.2 M', '2.35 B'].map(String));
  });
  it('orders and tonight-only events do not change the saved Monte Carlo; a fleet setting does', () => {
    const a = scenario(), b = scenario(), c = scenario(); b.orders.value.push({ type: 'close', base: 'NPHQ', hours: 3, t: 0 }); b.events.tonight.seed.value++; c.layers.spares.spare_share.value += 0.01;
    expect(relevant(b)).toBe(relevant(a)); expect(relevant(c)).not.toBe(relevant(a));
  });
  it('a scenario saved before storms and orders existed still loads; broken orders are dropped', () => {
    const base = scenario(), old = scenario(); delete old.orders; delete old.events.tonight;
    expect(validateScenario(base, old).length).toBeGreaterThan(0);
    expect(validateScenario(base, upgradeScenario(base, old))).toEqual([]);
    const bad = scenario(); bad.orders.value = [{ type: 'close', base: 'NPHQ', hours: 3, t: 5 }, { type: 'close', base: 'NPHQ' }, null, { type: 'recall', sector: 2, t: 9 }];
    expect(upgradeScenario(base, bad).orders.value.length).toBe(2);
  });
  it('start-up log lines line up and fit in 80 columns with their time stamp', () => { const a = logLine('LOAD  SCENARIO', 57713, 'COMPLETE'), b = logLine('RUN   NIGHT PLAN', 0, 'COMPLETE'); expect(a.indexOf('COMPLETE')).toBe(b.indexOf('COMPLETE')); expect(a.length + 11 + 4).toBeLessThanOrEqual(80); expect(a).toContain('57,713 BYTES'); });
  it('the page loads nothing from other sites', () => { for (const f of ['index.html', 'viewer.html', 'css/ega.css']) expect(read(f).toString()).not.toMatch(/(src|href|url|from|:)\s*[=(:]?\s*["']https?:/); });
});
