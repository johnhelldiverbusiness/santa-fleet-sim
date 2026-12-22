import { describe, it, expect } from 'vitest';
import { isa, tasFromMach } from '../../web/js/atmos.js';

describe('standard atmosphere (matches pipeline/atmos.py and USSA 1976)', () => {
  it('sea level', () => {
    const s = isa(0);
    expect(s.T).toBeCloseTo(288.15, 2);
    expect(s.a).toBeCloseTo(340.294, 2);
    expect(s.rho).toBeCloseTo(1.225, 3);
  });
  it('24 km', () => {
    const s = isa(24000);
    expect(s.T).toBeCloseTo(220.56, 1);
    expect(s.p / 2971.7).toBeCloseTo(1, 3);
  });
  it('Mach 6 at 24 km = 1786 m/s', () => {
    expect(tasFromMach(6, 24000)).toBeCloseTo(1786.3, 0);
  });
});
