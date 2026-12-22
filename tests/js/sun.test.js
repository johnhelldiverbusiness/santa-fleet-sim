import { describe, it, expect } from 'vitest';
import { subsolarPoint, solarElevation, julianDay } from '../../web/js/sun.js';

describe('sun position', () => {
  it('Julian day of J2000.0', () => {
    expect(julianDay(Date.UTC(2000, 0, 1, 12))).toBeCloseTo(2451545.0, 9);
  });
  it('December solstice 2026 (21 Dec 20:50 UTC): declination -23.44', () => {
    expect(subsolarPoint(Date.UTC(2026, 11, 21, 20, 50)).lat).toBeCloseTo(-23.44, 1);
  });
  it('March equinox 2026 (20 Mar 14:46 UTC): declination ~0', () => {
    expect(Math.abs(subsolarPoint(Date.UTC(2026, 2, 20, 14, 46)).lat)).toBeLessThan(0.02);
  });
  it('Christmas noon UTC: sun over the Greenwich meridian within the equation of time (~0 min on 25 Dec)', () => {
    const s = subsolarPoint(Date.UTC(2026, 11, 25, 12));
    expect(Math.abs(s.lon)).toBeLessThan(0.5); // 0.5 deg = 2 min of time
  });
  it('sun moves west 15 deg per hour', () => {
    const a = subsolarPoint(Date.UTC(2026, 11, 24, 12)).lon;
    const b = subsolarPoint(Date.UTC(2026, 11, 24, 13)).lon;
    expect(a - b).toBeCloseTo(15, 0);
  });
  it('North Pole is in polar night on Christmas Eve', () => {
    const s = subsolarPoint(Date.UTC(2026, 11, 24, 18));
    expect(solarElevation(90, 0, s)).toBeLessThan(-23);
  });
});
