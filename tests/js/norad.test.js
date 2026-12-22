import { describe, it, expect } from 'vitest';
import { planEscorts, escortAt, escortEvents, sleighAt, km } from '../../web/js/escort.js';
import { nearTraffic } from '../../web/js/advisory.js';
import { say } from '../../web/js/radio.js';
// a made-up sleigh run across the US at 30N, a point every 10 minutes
const points = Array.from({ length: 13 }, (_, k) => [600 + k * 10, 31, -60 - k * 5]);
describe('escorts', () => {
  const l = planEscorts({ reindeer: { points } });
  it('launches before joining and lands after leaving', () => { expect(l.length).toBeGreaterThan(1); for (const e of l) { expect(e.launch).toBeLessThan(e.join); expect(e.join).toBeLessThanOrEqual(e.leave); expect(e.leave).toBeLessThan(e.land); } });
  it('one escort at a time, never far from its own site', () => { l.forEach((e, i) => { if (i) expect(e.join).toBeGreaterThanOrEqual(l[i - 1].leave); for (let t = e.join; t < e.leave; t++) expect(km(sleighAt(points, t), e.site)).toBeLessThanOrEqual(1100); }); });
  it('flies with the sleigh while escorting, and starts at its site', () => { const e = l[0], a = escortAt(e, points, e.join), b = sleighAt(points, e.join); expect(km(a, b)).toBeLessThan(1); expect(km(escortAt(e, points, e.launch), e.site)).toBeLessThan(1); expect(escortAt(e, points, e.land + 1)).toBe(null); });
  it('three events each, no escort without a sleigh', () => { expect(escortEvents(l, points).length).toBe(l.length * 3); expect(planEscorts({})).toEqual([]); });
});
describe('traffic advisories', () => {
  const t = [{ id: 1, lat: 50, lon: 10 }], ac = (lat, lon, alt) => ({ lat, lon, a: ['X', 0, 0, alt] });
  it('close in both distance and height', () => { expect(nearTraffic(t, [ac(50.1, 10, 7600)]).length).toBe(1); expect(nearTraffic(t, [ac(50.1, 10, 11000)]).length).toBe(0); expect(nearTraffic(t, [ac(50.17, 10.2, 7600)]).length).toBe(0); });
});
describe('radio', () => {
  it('spells short numbers and says places', () => { expect(say('BLITZEN 12 RTB FOB-KE-1', [{ code: 'FOB-KE-1', country: 'Kenya' }])).toBe('CHEYENNE. BLITZEN ONE TWO R T B KENYA ONE'); expect(say('2,000,000 HOMES')).toBe('CHEYENNE. 2,000,000 HOMES'); });
});
