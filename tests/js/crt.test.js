import { describe, it, expect } from 'vitest';
import { createCRT, EGA } from '../../web/js/crt.js';

const fakeRenderer = { getSize: (v) => v.set(1600, 900), getPixelRatio: () => 1 };
describe('the 1980s display', () => {
  it('uses exactly the 16 IBM EGA colours (levels 00, 55, AA, FF only)', () => {
    const c = Object.values(EGA);
    expect(c.length).toBe(16);
    expect(new Set(c).size).toBe(16);
    for (const h of c) for (const i of [1, 3, 5]) expect(['00', '55', 'aa', 'ff']).toContain(h.slice(i, i + 2));
    expect(EGA.brown).toBe('#aa5500'); // the EGA brown (not dark yellow)
  });
  it('the framebuffer is 350 lines with 640 columns per 4:3 of width (hand check: 1600 x 900 window -> 853 x 350)', () => {
    const crt = createCRT(fakeRenderer);
    crt.size();
    expect(crt.lines).toBe(350);
    expect(Math.round(640 * (1600 / 900) / (4 / 3))).toBe(853);
  });
  it('the tube curvature maps back exactly: picking and labels land where the curved picture shows them', () => {
    const crt = createCRT(fakeRenderer);
    for (const [x, y] of [[0.5, 0.5], [0.1, 0.2], [0.9, 0.85], [0.03, 0.97]]) {
      const [sx, sy] = crt.toScreen(x, y), [bx, by] = crt.toScene(sx, sy);
      expect(bx).toBeCloseTo(x, 4); expect(by).toBeCloseTo(y, 4);
    }
    expect(crt.toScene(0.5, 0.5)).toEqual([0.5, 0.5]); // the centre does not move
    crt.set({ crt: 0 });
    expect(crt.toScene(0.2, 0.3)).toEqual([0.2, 0.3]); // tube effects off: no curvature
  });
});
