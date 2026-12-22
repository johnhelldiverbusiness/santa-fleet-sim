import { describe, it, expect } from 'vitest';
import * as U from '../../web/js/units.js';
import { haversineM, latLonToXYZ, R_EARTH } from '../../web/js/geo.js';
import { windowUtc, localClock, fmtOffset, hhmmToMin } from '../../web/js/timewindow.js';
import { visitShare, kidsPerHome } from '../../web/js/data.js';

describe('units', () => {
  it('exact definitions', () => {
    expect(U.ftToM(80000)).toBeCloseTo(24384, 6);
    expect(U.ktToMs(1)).toBeCloseTo(0.514444, 6);
    expect(U.msToMph(44.704)).toBeCloseTo(100, 9);
    expect(U.kmToMi(1.609344)).toBeCloseTo(1, 12);
    expect(U.kToF(373.15)).toBeCloseTo(212, 9);
  });
  it('round trips', () => {
    for (const x of [0, 1, 123.456, 24000]) {
      expect(U.ftToM(U.mToFt(x))).toBeCloseTo(x, 9);
      expect(U.ktToMs(U.msToKt(x))).toBeCloseTo(x, 9);
    }
  });
  it('dual display', () => {
    expect(U.fmtAlt(24384)).toBe('24,384 m (80,000 ft)');
  });
});

describe('sphere', () => {
  it('known distances', () => {
    expect(haversineM(90, 0, 0, 0)).toBeCloseTo((Math.PI / 2) * R_EARTH, 3);
    // haversine is ill-conditioned exactly at antipodes (~0.1 m on 20,000 km): 1 m tolerance
    expect(Math.abs(haversineM(10, 20, -10, -160) - Math.PI * R_EARTH)).toBeLessThan(1);
  });
  it('across the Date Line is short', () => {
    expect(haversineM(0, 179.5, 0, -179.5)).toBeCloseTo((2 * Math.PI * R_EARTH) / 360, 3);
  });
  it('xyz matches SphereGeometry UVs', () => {
    const [x0, , z0] = latLonToXYZ(0, 0);
    expect(x0).toBeCloseTo(1); expect(z0).toBeCloseTo(0);
    const [x1, , z1] = latLonToXYZ(0, -90);
    expect(x1).toBeCloseTo(0); expect(z1).toBeCloseTo(1);
    const [, y] = latLonToXYZ(90, 0);
    expect(y).toBeCloseTo(1);
  });
});

describe('time windows at the Date Line', () => {
  const S = hhmmToMin('22:00'), E = hhmmToMin('05:00');
  it('Kiritimati (+14) opens first, 08:00 UTC on the 24th', () => {
    expect(windowUtc(840, S, E)).toEqual({ start: 480, end: 900 });
  });
  it('Pago Pago (-11) closes 16:00 UTC on the 25th', () => {
    expect(windowUtc(-660, S, E).end).toBe(1440 + 960);
  });
  it('populated span is 32 h', () => {
    expect((windowUtc(-660, S, E).end - windowUtc(840, S, E).start) / 60).toBe(32);
  });
  it('Kathmandu 45-minute zone', () => {
    expect(windowUtc(345, S, E).start).toBe(1320 - 345);
  });
  it('local clock across the Date Line', () => {
    // at 10:00 UTC on the 24th: Apia (+13) is 23:00 on the 24th, Pago Pago (-11) is 23:00 on the 23rd
    expect(localClock(600, 780)).toEqual({ text: '23:00', day: 0 });
    expect(localClock(600, -660)).toEqual({ text: '23:00', day: -1 });
  });
  it('offset labels', () => {
    expect(fmtOffset(345)).toBe('UTC+5:45');
    expect(fmtOffset(-570)).toBe('UTC−9:30');
    expect(fmtOffset(0)).toBe('UTC+0');
  });
});

describe('household rules', () => {
  const sc = {
    households: {
      santa_visit_share_global_multiplier: { value: 1.5 },
      santa_visit_share_by_region: { value: { A: 0.8, _default: 0.3 } },
      santa_visit_share_by_country: { value: { XXX: 0.1 } },
      kids_per_household_by_region: { value: { A: 2, _default: 3 } },
    },
  };
  it('country override beats region, multiplier applies, capped at 1', () => {
    expect(visitShare({ code: 'XXX', region: 'A' }, sc)).toBeCloseTo(0.15);
    expect(visitShare({ code: 'YYY', region: 'A' }, sc)).toBe(1);
    expect(visitShare({ code: 'YYY', region: 'B' }, sc)).toBeCloseTo(0.45);
    expect(kidsPerHome({ region: 'B' }, sc)).toBe(3);
  });
});

import { bandIntensity } from '../../web/js/timewindow.js';
describe('midnight band', () => {
  it('15:00 UTC on the 24th is midnight in UTC+9 (Tokyo)', () => {
    expect(bandIntensity(900, 540, 60)).toBe(1);
    expect(bandIntensity(900, 480, 60)).toBe(0); // UTC+8 is at 23:00, the band edge
  });
  it('half-hour zone is half-lit when 30 min from midnight', () => {
    expect(bandIntensity(900, 570, 60)).toBeCloseTo(0.5); // UTC+9:30 Darwin, 00:30
  });
  it('sweeps west: 05:00 UTC on the 25th is midnight in UTC-5 (New York)', () => {
    expect(bandIntensity(1440 + 300, -300, 60)).toBe(1);
  });
});
