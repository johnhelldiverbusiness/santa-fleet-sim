import { describe, it, expect } from 'vitest';
import { createCRT, EGA } from '../../web/js/crt.js';
import { COLORS } from '../../web/js/fleet.js';
import { SUPPORT_COLORS } from '../../web/js/support_layer.js';
import { gridSize, gridScale, cp437, linePixels, pathPoints } from '../../web/js/ui.js';

describe('the 1980s display', () => {
  it('uses exactly the 16 IBM EGA colours (levels 00, 55, AA, FF only)', () => {
    const c = Object.values(EGA);
    expect(c.length).toBe(16);
    expect(new Set(c).size).toBe(16);
    for (const h of c) for (const i of [1, 3, 5]) expect(['00', '55', 'aa', 'ff']).toContain(h.slice(i, i + 2));
    expect(EGA.brown).toBe('#aa5500'); // the EGA brown (not dark yellow)
  });
  it('color on the map means a status: everything else is grey', () => {
    const { trackCare, closed, ...rest } = COLORS;
    for (const c of [...Object.values(rest), ...Object.values(SUPPORT_COLORS)]) expect(new Set(c).size).toBe(1);
    expect(new Set(trackCare).size).toBe(2); expect(new Set(closed).size).toBe(2);
  });
  it('the picture has one pixel per page pixel, drawn at a whole number of device pixels', () => {
    let set = null; const crt = createCRT({ setPixelRatio() {}, setSize: (w, h) => { set = [w, h]; } });
    crt.resize(800, 387, 4);
    expect(crt.size).toEqual([800, 387]); expect(set).toEqual([3200, 1548]);
  });
});

describe('the character grid', () => {
  it('always leaves at least 80 x 25 characters on a computer screen, at a whole scale (hand check: 1600 x 913 -> 2x, 100 x 32)', () => {
    for (const [w, h] of [[1280, 720], [1440, 789], [1600, 913], [1920, 1080], [2560, 1300], [3840, 2160]]) { const g = gridSize(w, h); expect(g.cols).toBeGreaterThanOrEqual(80); expect(g.rows).toBeGreaterThanOrEqual(25); expect(Number.isInteger(g.scale)).toBe(true); }
    expect(gridSize(1600, 913)).toEqual({ scale: 2, cols: 100, rows: 32 }); expect(gridScale(390, 844)).toBe(1);
  });
  it('writes modern characters the way code page 437 can', () => { expect(cp437('Mach 0.8 × 7 — “ok” … −3 ≠ 4')).toBe('Mach 0.8 x 7 - "ok" ... -3 <> 4'); });
  it('chart lines are single pixels with no gaps', () => {
    const p = []; linePixels(0, 0, 10, 4, (x, y) => p.push([x, y]));
    expect(p.length).toBe(11); expect(p.at(-1)).toEqual([10, 4]);
    for (let i = 1; i < p.length; i++) expect(Math.max(Math.abs(p[i][0] - p[i - 1][0]), Math.abs(p[i][1] - p[i - 1][1]))).toBe(1);
    expect(pathPoints('M1,2L3.5,4H9V1')).toEqual([[1, 2], [3.5, 4], [9, 4], [9, 1]]);
  });
});
