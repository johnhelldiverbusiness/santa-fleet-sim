// Load scenario.json and the Stage 1 records; recompute homes live from the household sliders.

export async function loadScenario(url = '../scenario.json') {
  return (await fetch(url)).json();
}

export function val(sc, dotted) {
  let n = sc;
  for (const p of dotted.split('.')) n = n[p];
  if (!n || !('value' in n)) throw new Error(`${dotted} is not a {value, unit, note} leaf`);
  return n.value;
}

export async function loadRecords(base = './data/') {
  const [meta, buf, summary] = await Promise.all([
    fetch(base + 'records_meta.json').then((r) => r.json()),
    fetch(base + 'records.bin').then((r) => r.arrayBuffer()),
    fetch(base + 'summary.json').then((r) => r.json()),
  ]);
  const Ctor = { '<u2': Uint16Array, '<f4': Float32Array };
  const cols = {};
  for (const f of meta.layout) cols[f.name] = new Ctor[f.dtype](buf, f.offset, f.count);
  return { meta, cols, summary };
}

// Share of a country's children who get a visit (country override > region > default) x global slider, capped at 1.
export function visitShare(c, sc) {
  const hh = sc.households;
  const shReg = hh.santa_visit_share_by_region.value;
  const shCty = hh.santa_visit_share_by_country.value;
  const base = shCty[c.code] ?? shReg[c.region] ?? shReg._default;
  return Math.min(1, base * hh.santa_visit_share_global_multiplier.value);
}

export function kidsPerHome(c, sc) {
  const kph = sc.households.kids_per_household_by_region.value;
  return kph[c.region] ?? kph._default;
}

// Homes-per-child factor for each country: visit share / kids per household.
export function householdFactors(meta, sc) {
  return meta.countries.map((c) => visitShare(c, sc) / kidsPerHome(c, sc));
}

// Per-record homes, per-cell totals, per-zone totals.
export function computeHomes(data, sc) {
  const { meta, cols } = data;
  const f = householdFactors(meta, sc);
  const n = meta.count;
  const homes = new Float32Array(n);
  const cell = new Float32Array(meta.n_rows * meta.n_cols);
  const zone = new Float64Array(meta.zones.length);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const h = cols.children[i] * f[cols.ctry[i]];
    homes[i] = h;
    cell[cols.cell_row[i] * meta.n_cols + cols.cell_col[i]] += h;
    zone[cols.tz[i]] += h;
    total += h;
  }
  return { homes, cell, zone, total };
}

// Sanity check: every record belongs to exactly one zone with a valid window, so every home is counted once.
export function checkStage1(data, result, expectedWindowMin) {
  const { meta, cols } = data;
  const issues = [];
  let sumRecords = 0;
  for (let i = 0; i < meta.count; i++) sumRecords += result.homes[i];
  let sumCells = 0;
  for (const v of result.cell) sumCells += v;
  let sumZones = 0;
  for (const v of result.zone) sumZones += v;
  const rel = (a, b) => Math.abs(a - b) / Math.max(1, b);
  if (rel(sumCells, sumRecords) > 1e-4) issues.push(`cell total ${sumCells} ≠ record total ${sumRecords}`);
  if (rel(sumZones, sumRecords) > 1e-4) issues.push(`zone total ${sumZones} ≠ record total ${sumRecords}`);
  const noZone = result.zone[0];
  if (noZone > 0) issues.push(`${noZone.toFixed(0)} homes have no time zone`);
  for (let z = 1; z < meta.zones.length; z++) {
    const w = meta.zones[z];
    if (!(result.zone[z] > 0)) continue;
    // window length = configured local length, corrected only by a DST change inside the night
    const len = w.end - w.start + (w.off_end - w.off_start);
    if (len !== expectedWindowMin) issues.push(`window ${w.tzid} is ${w.end - w.start} min, expected ${expectedWindowMin}`);
  }
  return { ok: issues.length === 0, issues, sumRecords };
}
