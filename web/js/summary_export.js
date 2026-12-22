// Stage 9: one-page "Mission summary" image, A4 landscape at 150 dpi (1754 x 1240 px), drawn on a 2D canvas:
// header, a snapshot of the globe, the headline numbers, the fleet by type, the spare curve and the sanity checks.

const W = 1754, H = 1240, M = 56;
const INK = '#1b1d22', INK2 = '#5b616b', RULE = '#d9dce1', BLUE = '#1757ac', BLUE_L = '#84b9f3', GOOD = '#0a7d1f', WARN = '#b36b00', BAD = '#c0282a';
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif';

export function drawSummary({ E, mc, sc, result, data, globeCanvas, tiles, checks, fmtBig }) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  const text = (s, x, y, { size = 20, weight = 400, color = INK, align = 'left', max } = {}) => {
    g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'alphabetic';
    if (max) { let t = String(s); while (g.measureText(t).width > max && t.length > 4) t = t.slice(0, -2); if (t !== String(s)) t = t.slice(0, -1) + '…'; g.fillText(t, x, y); } else g.fillText(s, x, y);
  };
  const wrap = (s, x, y, maxW, lh, opts) => {
    g.font = `${opts?.weight || 400} ${opts?.size || 18}px ${FONT}`;
    const words = String(s).split(' '); let line = '', yy = y;
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (g.measureText(t).width > maxW && line) { text(line, x, yy, opts); line = w; yy += lh; } else line = t;
    }
    if (line) text(line, x, yy, opts);
    return yy + lh;
  };
  const rule = (y) => { g.fillStyle = RULE; g.fillRect(M, y, W - 2 * M, 2); };

  // ---- header
  const layersOn = sc.layers.order.value.filter((L) => sc.layers[L].enabled.value);
  text('Operation Silent Night', M, M + 30, { size: 22, weight: 600, color: INK2 });
  text('Mission summary · Christmas Eve 2026', M, M + 78, { size: 44, weight: 700 });
  text(`Realism layers on: ${layersOn.length ? layersOn.join(', ').replace(/_/g, ' ') : 'none'} · sonic boom option ${sc.layers.sonic_boom.mode.value === 'magic' ? 'a (magic suppression)' : 'b (slow down over land)'} · window ${sc.delivery_window.local_start.value}–${sc.delivery_window.local_end.value} local`, M, M + 114, { size: 18, color: INK2, max: W - 2 * M });
  rule(M + 136);

  // ---- globe snapshot (square crop of the centre of the WebGL canvas)
  const top = M + 164, gs = 700;
  try {
    const sw = globeCanvas.width, sh = globeCanvas.height, side = Math.min(sw, sh);
    g.fillStyle = '#0d0f14'; g.fillRect(M, top, gs, gs);
    g.drawImage(globeCanvas, (sw - side) / 2, (sh - side) / 2, side, side, M, top, gs, gs);
  } catch { g.fillStyle = '#0d0f14'; g.fillRect(M, top, gs, gs); }
  const base = Date.parse(data.meta.time_base_utc);
  text('The globe at the moment of export: jets, tankers, bases and the local-midnight band', M, top + gs + 28, { size: 16, color: INK2, max: gs });

  // ---- headline tiles, 4 x 2
  const x0 = M + gs + 48, colW = (W - M - x0) / 4, tileH = 118;
  tiles.forEach(([label, value, sub], i) => {
    const x = x0 + (i % 4) * colW, y = top + Math.floor(i / 4) * (tileH + 14);
    g.fillStyle = '#f3f5f8'; roundRect(g, x, y, colW - 14, tileH, 10); g.fill();
    text(label, x + 16, y + 30, { size: 16, color: INK2, max: colW - 40 });
    text(String(value).replace(' 🍪', ''), x + 16, y + 72, { size: 34, weight: 700, max: colW - 40 });
    text(sub, x + 16, y + 100, { size: 14, color: INK2, max: colW - 40 });
  });

  // ---- fleet by type: horizontal bars (fleet dark, spares light), value labels in ink
  let y = top + 2 * (tileH + 14) + 30;
  text('Fleet by type, sized by the simulation', x0, y, { size: 22, weight: 600 });
  const S = E.support, T = E.totals, L = E.logistics;
  const rows = [
    ['SR-72S Sleighbird', T.jets_scheduled, T.jet_spares],
    ['KC-25 Mistletoe', T.tankers + (L ? L.supply.support_tankers : 0), T.tanker_spares],
  ];
  if (S) rows.push(['E-25 Polaris', S.e25.aircraft, S.e25.spares], ['RQ-24 Snowglobe', S.rq24.drones, S.rq24.spares],
    ['Tinsel relays', S.tinsel.relays, S.tinsel.spares], ['C-26 Sleighlifter', L ? L.supply.c26_total : S.c26.aircraft, 0],
    ['HH-28 Guardian', S.hh28.aircraft, S.hh28.spares], ['C-27 Sugarplum', S.c27.aircraft, S.c27.spares]);
  const maxV = Math.max(...rows.map((r) => r[1] + r[2])), labW = 200, barW = W - M - x0 - labW - 130, rh = 34;
  y += 18;
  rows.forEach(([name, n, sp], i) => {
    const yy = y + i * rh;
    text(name, x0, yy + 22, { size: 17 });
    const w1 = (n / maxV) * barW, w2 = (sp / maxV) * barW;
    g.fillStyle = BLUE; roundRect(g, x0 + labW, yy + 6, Math.max(2, w1), rh - 12, 4); g.fill();
    if (sp) { g.fillStyle = BLUE_L; roundRect(g, x0 + labW + w1 + 2, yy + 6, Math.max(2, w2), rh - 12, 4); g.fill(); }
    text(`${fmtBig(n)}${sp ? ` + ${fmtBig(sp)}` : ''}`, x0 + labW + w1 + w2 + 10, yy + 23, { size: 16, color: INK });
  });
  y += rows.length * rh + 6;
  g.fillStyle = BLUE; g.fillRect(x0 + labW, y, 14, 14); text('in tonight\'s fleet', x0 + labW + 20, y + 13, { size: 14, color: INK2 });
  g.fillStyle = BLUE_L; g.fillRect(x0 + labW + 160, y, 14, 14); text('spares', x0 + labW + 180, y + 13, { size: 14, color: INK2 });

  // ---- spare curve (Monte Carlo) and checks, side by side
  y += 44;
  const halfW = (W - M - x0 - 30) / 2;
  text('Spares against a perfect night', x0, y, { size: 22, weight: 600 });
  if (mc) {
    const cx = x0 + 44, cy = y + 24, cw = halfW - 60, ch = 170;
    const pts = mc.search.curve, xm = Math.max(...pts.map((p) => p.share));
    const X = (s) => cx + (s / xm) * cw, Y = (p) => cy + (1 - p) * ch;
    g.strokeStyle = RULE; g.lineWidth = 1;
    for (const p of [0, 0.5, 1]) { g.beginPath(); g.moveTo(cx, Y(p)); g.lineTo(cx + cw, Y(p)); g.stroke(); text(`${p * 100}%`, cx - 8, Y(p) + 5, { size: 13, color: INK2, align: 'right' }); }
    for (const s of [0, 0.1, 0.2, 0.3, 0.4]) if (s <= xm) text(`${s * 100}%`, X(s), cy + ch + 20, { size: 13, color: INK2, align: 'center' });
    g.setLineDash([6, 4]); g.strokeStyle = INK2; g.beginPath(); g.moveTo(cx, Y(mc.search.target)); g.lineTo(cx + cw, Y(mc.search.target)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = BLUE; g.lineWidth = 3; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(X(p.share), Y(p.p_perfect)) : g.moveTo(X(p.share), Y(p.p_perfect)))); g.stroke();
    for (const p of pts) { g.fillStyle = '#fff'; g.beginPath(); g.arc(X(p.share), Y(p.p_perfect), 6, 0, 7); g.fill(); g.fillStyle = BLUE; g.beginPath(); g.arc(X(p.share), Y(p.p_perfect), 4, 0, 7); g.fill(); }
    const held = mc.held.spare_jets / mc.held.jets;
    g.strokeStyle = '#e76624'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(held), cy); g.lineTo(X(held), cy + ch); g.stroke();
    const need = mc.search.needed;
    wrap(`${(100 * mc.p_perfect).toFixed(1)}% of ${mc.runs} nights perfect with the spares held (orange). 99.9% needs ${need ? `${Math.round(need.share * 100)}% spares: ${need.spare_jets} SR-72S + ${need.spare_tankers} KC-25` : 'more spares than tried'}. Share of the fleet held as spares on the x axis.`, x0, cy + ch + 52, halfW - 10, 20, { size: 15, color: INK2 });
  } else text('Monte Carlo still running when exported.', x0, y + 40, { size: 16, color: INK2 });

  const kx = x0 + halfW + 30;
  text('Sanity checks', kx, y, { size: 22, weight: 600 });
  const n = { ok: 0, warn: 0, fail: 0 };
  for (const ch of checks) n[ch.cls] = (n[ch.cls] || 0) + 1;
  text(`${n.ok} pass · ${n.warn || 0} warnings · ${n.fail || 0} fail`, kx, y + 32, { size: 18, weight: 600, color: n.fail ? BAD : GOOD });
  let ky = y + 62;
  const show = [...checks.filter((c) => c.cls === 'fail'), ...checks.filter((c) => c.cls === 'warn'), ...checks.filter((c) => c.cls === 'ok' && /exactly once|fuel|duty|storage|rescue|window/i.test(c.text))];
  for (const ch of show) {
    if (ky > H - M - 60) break;
    g.fillStyle = ch.cls === 'ok' ? GOOD : ch.cls === 'warn' ? WARN : BAD;
    g.beginPath(); g.arc(kx + 6, ky - 5, 5, 0, 7); g.fill();
    ky = wrap(ch.text, kx + 20, ky, halfW - 30, 19, { size: 14, color: INK });
    ky += 4;
  }

  // ---- footer
  rule(H - M - 26);
  const T0 = new Date(base);
  text(`Homes to visit ${fmtBig(result.total)} · night from ${T0.toISOString().slice(0, 16).replace('T', ' ')} UTC · every tunable number is in scenario.json; sources and ranges in ASSUMPTIONS.md`, M, H - M, { size: 14, color: INK2, max: W - 2 * M });
  return c;
}

function roundRect(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
