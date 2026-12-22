import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { TYPES, buildAircraft, buildPerson, buildReindeer, buildElf, measure, dims, setBoom } from '../../web/js/viewer/models.js';
import { scenario } from './node_inputs.js';

const sc = scenario();
describe('aircraft models at true scale', () => {
  for (const t of TYPES) it(`${t} matches its length, span and height and sits on the ground`, () => {
    const g = buildAircraft(sc, t), m = measure(g), d = dims(sc, t);
    expect(m.L).toBeCloseTo(d.L, 6);
    expect(m.S).toBeCloseTo(d.S, 6);
    expect(m.H).toBeCloseTo(d.H, 6);
    expect(m.box.min.y).toBeCloseTo(0, 6);
    expect((m.box.min.x + m.box.max.x) / 2).toBeCloseTo(0, 6);
  });
  it('the SR-72S is the brief\'s 33 m; the KC-25 spans 60 m', () => {
    expect(measure(buildAircraft(sc, 'sr72s')).L).toBeCloseTo(33, 6);
    expect(measure(buildAircraft(sc, 'kc25')).S).toBeCloseTo(60, 6);
  });
  it('a person, an elf and a reindeer have their configured sizes', () => {
    expect(measure(buildPerson(sc)).H).toBeCloseTo(sc.viewer.person_height_m.value, 1);
    expect(measure(buildElf(sc)).H).toBeCloseTo(sc.viewer.elf_height_m.value, 1);
    const r = measure(buildReindeer(sc));
    expect(r.box.min.y).toBeCloseTo(0, 2);
    expect(r.L).toBeGreaterThan(sc.viewer.reindeer_length_m.value * 0.95);
    expect(r.L).toBeLessThan(sc.viewer.reindeer_length_m.value * 1.4); // head and nose stick out past the body
  });
  it('the boom tip ends where length and angle put it (hand check)', () => {
    const kc = buildAircraft(sc, 'kc25');
    const L = sc.viewer.boom_length_m.value, a = sc.viewer.boom_angle_deg.value;
    setBoom(kc, a, L);
    kc.updateMatrixWorld(true);
    const pivot = kc.userData.boom.getWorldPosition(new THREE.Vector3());
    const tip = kc.userData.boomTip();
    const sx = kc.children[0].scale.x, sy = kc.children[0].scale.y;
    // a hand calculation: dx = -L cos a, dy = -L sin a, scaled by the fit
    expect(tip.x - pivot.x).toBeCloseTo(-L * Math.cos(a * Math.PI / 180) * sx, 6);
    expect(tip.y - pivot.y).toBeCloseTo(-L * Math.sin(a * Math.PI / 180) * sy, 6);
  });
});
