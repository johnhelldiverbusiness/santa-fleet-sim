// "Print summary": the night as a dot-matrix printout on green-bar fanfold paper. summaryLines() lays the report out as
// 96 columns of plain text (no DOM, so the tests check it); drawSummary() prints it dot by dot from the ROM font bits.
import { cp437 } from './ui.js';

export const COLS = 96;
const line = (c) => c.repeat(COLS);
const two = (l, r) => l + ' '.repeat(Math.max(1, COLS - l.length - r.length)) + r;
const wrapAt = (s, w) => { const out = []; let cur = ''; for (const x of s.split(' ')) { if (cur && cur.length + 1 + x.length > w) { out.push(cur); cur = x; } else cur = cur ? `${cur} ${x}` : x; } if (cur) out.push(cur); return out; };

// rows of { text, bold? } and one { picture: rows } for the globe
export function summaryLines({ E, mc, sc, tiles, checks, fmtBig, stamp }) {
  const out = [], add = (text = '', o = {}) => out.push({ text: cp437(text).slice(0, COLS), ...o });
  const S = E.support, T = E.totals, L = E.logistics;
  add('TOP SECRET // NORTH POLE EYES ONLY // OPERATION SILENT NIGHT', { bold: true });
  add(two('MISSION SUMMARY', `CHRISTMAS EVE ${sc.delivery_window.date_local.value.slice(0, 4)}`), { bold: true });
  const on = sc.layers.order.value.filter((k) => sc.layers[k].enabled.value).map((k) => k.replace(/_/g, ' '));
  add(two(`WINDOW ${sc.delivery_window.local_start.value}-${sc.delivery_window.local_end.value} LOCAL`, `SIMULATED TIME ${stamp}`));
  for (const l of wrapAt(`LAYERS ON: ${on.length ? on.join(', ') : 'none'}`.toUpperCase(), COLS)) add(l);
  add(line('=')); add('', { picture: 24 }); add(line('='));
  const col = COLS / 2 - 1;
  for (let i = 0; i < tiles.length; i += 2) add([tiles[i], tiles[i + 1]].filter(Boolean).map(([l, v, x]) => `${l.toUpperCase().padEnd(17)}${String(v).padStart(9)}  ${x}`.slice(0, col).padEnd(col)).join('  '));
  add(); add('FLEET BY TYPE               TONIGHT   SPARES', { bold: true });
  const rows = [['SR-72S SLEIGHBIRD', T.jets_scheduled, T.jet_spares], ['KC-25 MISTLETOE', T.tankers + (L ? L.supply.support_tankers : 0), T.tanker_spares]];
  if (S) rows.push(['E-25 POLARIS', S.e25.aircraft, S.e25.spares], ['RQ-24 SNOWGLOBE', S.rq24.drones, S.rq24.spares], ['TINSEL RELAYS', S.tinsel.relays, S.tinsel.spares], ['C-26 SLEIGHLIFTER', ...(L ? [L.supply.c26_total, Math.ceil((L.supply.c26_total * S.c26.spares) / Math.max(1, S.c26.aircraft))] : [S.c26.aircraft, S.c26.spares])], ['HH-28 GUARDIAN', S.hh28.aircraft, S.hh28.spares], ['C-27 SUGARPLUM', S.c27.aircraft, S.c27.spares]);
  const max = Math.max(...rows.map((r) => r[1] + r[2])), W = 46;
  for (const [n, a, b] of rows) { const x = Math.max(1, Math.round((a / max) * W)), y = Math.round((b / max) * W); add(`${n.padEnd(25)}${fmtBig(a).padStart(9)}${fmtBig(b).padStart(9)}  ${'#'.repeat(x)}${'+'.repeat(y)}`); }
  add();
  add(two('SPARES AGAINST A PERFECT NIGHT', 'TONIGHT'), { bold: true });
  const night = [`BASES CLOSED      ${T.closures}`, `DIVERSIONS        ${T.diversions}`, `JETS LOST         ${T.failures}`, `CREWS RESCUED     ${(E.rescues || []).length}`, `SPARE FLIGHTS     ${T.spare_flights}`, `HOMES MISSED      ${fmtBig(T.missed_homes)}`];
  const curve = mc ? mc.search.curve.map((c) => `${`${Math.round(c.share * 100)}%`.padStart(4)} ${`${(100 * c.p_perfect).toFixed(1)}%`.padStart(6)} ${'*'.repeat(Math.round(c.p_perfect * 40))}`) : ['MONTE CARLO STILL RUNNING WHEN PRINTED'];
  for (let i = 0; i < Math.max(curve.length, night.length); i++) add(two(curve[i] || '', (night[i] || '').padEnd(24)));
  if (mc) add(`${(100 * mc.p_perfect).toFixed(1)}% OF ${mc.runs} NIGHTS WERE PERFECT WITH THE SPARES HELD`);
  const n = (k) => checks.filter((c) => c.cls === k).length;
  add(); add(two('SANITY CHECKS', `${n('ok')} PASS  ${n('warn')} WARNINGS  ${n('fail')} FAIL`), { bold: true });
  const shown = [...checks.filter((c) => c.cls === 'fail'), ...checks.filter((c) => c.cls === 'warn'), ...checks.filter((c) => c.cls === 'ok')].slice(0, 8);
  for (const c of shown) wrapAt(cp437(c.text), COLS - 7).forEach((l, i) => add(`${i ? '      ' : { ok: '[OK]  ', warn: '[!]   ', fail: '[X]   ' }[c.cls]} ${l}`));
  add(line('-')); add(two('EVERY NUMBER IS TUNABLE IN SCENARIO.JSON', 'SOURCES: ASSUMPTIONS.MD'));
  return out;
}

export function drawSummary(ctx) {
  const rows = summaryLines(ctx), P = 2, CW = 8 * P, RH = 14 * P, side = 56, top = RH;
  const height = rows.reduce((a, r) => a + (r.picture || 1), 0) * RH + 2 * top;
  const W = COLS * CW + 2 * side, c = document.createElement('canvas'); c.width = W; c.height = height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#f8f6ec'; g.fillRect(0, 0, W, height);
  g.fillStyle = '#dcecd8'; for (let y = top; y < height - top; y += RH * 6) g.fillRect(side, y, W - 2 * side, Math.min(RH * 3, height - top - y)); // green bars
  g.fillStyle = '#8a8a84'; for (let y = 24; y < height; y += 48) for (const x of [side / 2, W - side / 2]) { g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); } // tractor holes
  for (let y = 4; y < height; y += 10) { g.fillRect(side - 1, y, 1, 5); g.fillRect(W - side, y, 1, 5); }
  for (let x = 0; x < W; x += 12) { g.fillRect(x, 0, 7, 1); g.fillRect(x, height - 1, 7, 1); }
  // one ink dot per font pixel; the ribbon is a little uneven, and bold is a second strike half a dot to the right
  let seed = 9; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dot = (x, y, k = 1) => { g.fillStyle = `rgba(38,38,52,${(0.72 + rnd() * 0.24) * k})`; g.fillRect(x, y, P * 0.95, P * 0.95); };
  const off = document.createElement('canvas'); off.width = COLS * 8; off.height = 14;
  const o = off.getContext('2d', { willReadFrequently: true }); o.font = '14px "IBM EGA"'; o.textBaseline = 'alphabetic';
  let y = top;
  for (const r of rows) {
    if (r.picture) { printPicture(ctx.globeCanvas, r.picture * RH); y += r.picture * RH; continue; }
    o.clearRect(0, 0, off.width, 14); o.fillStyle = '#000'; o.fillText(r.text, 0, 11);
    const d = o.getImageData(0, 0, off.width, 14).data;
    for (let j = 0; j < 14; j++) for (let i = 0; i < off.width; i++) if (d[(j * off.width + i) * 4 + 3] > 127) { dot(side + i * P, y + j * P); if (r.bold) dot(side + i * P + 1, y + j * P); }
    y += RH;
  }
  // the globe as the printer would do it: lit parts are inked (a night picture in negative), 4 x 4 ordered dither
  function printPicture(src, h) {
    const n = Math.floor(h / P), t = document.createElement('canvas'); t.width = t.height = n;
    const x = t.getContext('2d', { willReadFrequently: true }), s = Math.min(src.width, src.height);
    x.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, n, n);
    const d = x.getImageData(0, 0, n, n).data, B = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], x0 = Math.round((W - n * P) / 2);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = (j * n + i) * 4, lum = (d[q] * 0.3 + d[q + 1] * 0.59 + d[q + 2] * 0.11) / 255;
      if (lum > 0.015 && lum * 1.5 > (B[(j % 4) * 4 + (i % 4)] + 0.5) / 16) dot(x0 + i * P, y + j * P);
    }
  }
  return c;
}
