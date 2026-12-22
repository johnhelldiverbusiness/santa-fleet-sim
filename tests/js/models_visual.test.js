import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { TYPES, buildAircraft, buildPerson, buildReindeer, buildSleigh, measure, dims, setBoom, setTilt, setFlex, setUV, setIR, setSkis } from '../../web/js/viewer/models.js';
import { scenario } from './node_inputs.js';

const sc = scenario();
const count = (g, f) => { let n = 0; g.traverse((o) => { if (f(o)) n++; }); return n; };
describe('visual-pass models', () => {
  it('every model is designed close to its real size: the fit stretches no axis by more than 12%', () => {
    for (const t of TYPES) {
      const g = buildAircraft(sc, t), b = g.userData.built, d = dims(sc, t);
      for (const k of ['L', 'S', 'H']) expect(Math.abs(d[k] / b[k] - 1), `${t} ${k}: built ${b[k].toFixed(2)} vs ${d[k]}`).toBeLessThan(0.12);
    }
  });
  it('brief sizes: SR-72S 33 x 18 m, KC-25 60 m span, C-26 65 m span, person 1.8 m, reindeer 1.2 m at the shoulder', () => {
    expect(dims(sc, 'sr72s')).toMatchObject({ L: 33, S: 18 });
    expect(dims(sc, 'kc25').S).toBe(60);
    expect(dims(sc, 'c26').S).toBe(65);
    expect(measure(buildPerson(sc)).H).toBeCloseTo(1.8, 1);
    const r = buildReindeer(sc);
    expect(r.userData.shoulderY).toBeCloseTo(1.2, 6);
  });
  it('HH-28 rotors are 11.5 m across after the fit (hand check: disc radius × the fit scale in x)', () => {
    const h = buildAircraft(sc, 'hh28');
    const disc = []; h.traverse((o) => { if (o.name === 'disc') disc.push(o); });
    expect(disc.length).toBe(2);
    const m = measure(new THREE.Group().add(disc[0].clone()));
    const k = h.children[0].scale.x; // the fit scale along x
    expect(disc[0].geometry.parameters.radius * 2 * k).toBeCloseTo(11.5, 0);
    void m;
  });
  it('the KC-25 sawtooth trailing edge runs parallel to the leading edges (35°)', () => {
    // rebuild the planform the same way and check each trailing-edge slope is ±tan 35°
    const kc = buildAircraft(sc, 'kc25');
    expect(kc.userData.boom).toBeTruthy();
    const k = Math.tan((35 * Math.PI) / 180);
    const plate = kc.children[0].children[0]; // the wing plate
    const pts = plate.geometry.parameters.shapes.getPoints().map((p) => [p.x, p.y]).filter(([, z]) => z >= -1e-9);
    const half = pts.slice(2, pts.findIndex(([, z], i) => i > 2 && z <= 1e-9) + 1);
    for (let i = 1; i < half.length; i++) {
      const dx = half[i][0] - half[i - 1][0], dz = half[i][1] - half[i - 1][1];
      expect(Math.abs(Math.abs(dx / dz) - k)).toBeLessThan(1e-9);
    }
  });
  it('the boom is stowed in its bay with the doors shut, and opens to refuel', () => {
    const kc = buildAircraft(sc, 'kc25'), door = kc.getObjectByName('boomDoor1');
    expect(door.rotation.x).toBe(0);
    setBoom(kc, 30, 14);
    expect(door.rotation.x).not.toBe(0);
  });
  it('candy-cane stripes are hidden until UV goggles; IR lights are dark until NVG', () => {
    for (const t of TYPES) {
      const g = buildAircraft(sc, t);
      expect(count(g, (o) => o.userData.uv && o.visible)).toBe(0);
      setUV(g, true);
      expect(count(g, (o) => o.userData.uv && o.visible), t).toBeGreaterThan(0);
      expect(count(g, (o) => o.userData.ir && o.material.emissiveIntensity > 0)).toBe(0);
      setIR(g, true);
      expect(count(g, (o) => o.userData.ir && o.material.emissiveIntensity > 0), t).toBeGreaterThan(0);
    }
  });
  it('Tinsel has 8 props and no body; it flexes up; the HH-28 nacelles tilt; the C-26 swaps wheels for skis', () => {
    const t = buildAircraft(sc, 'tinsel');
    expect(count(t, (o) => o.name === 'prop')).toBe(8);
    const tip0 = new THREE.Vector3(); t.getObjectByName('flex1_4').getWorldPosition(tip0);
    setFlex(t, 1); t.updateMatrixWorld(true);
    const tip1 = new THREE.Vector3(); t.getObjectByName('flex1_4').getWorldPosition(tip1);
    expect(tip1.y).toBeGreaterThan(tip0.y + 0.5);
    const h = buildAircraft(sc, 'hh28'), n = h.getObjectByName('nacelle1');
    setTilt(h, 0); expect(Math.abs(n.rotation.z)).toBeCloseTo(Math.PI / 2, 6);
    setTilt(h, 90); expect(n.rotation.z).toBeCloseTo(0, 6);
    const c = buildAircraft(sc, 'c26'); setSkis(c, true);
    expect(c.getObjectByName('skis').visible).toBe(true); expect(c.getObjectByName('wheels').visible).toBe(false);
  });
  it('the original sleigh has nine reindeer, Rudolph alone in front', () => {
    const s = buildSleigh(sc);
    const deer = s.children.filter((c) => c.userData.shoulderY);
    expect(deer.length).toBe(9);
    const front = deer.reduce((a, b) => (b.position.x > a.position.x ? b : a));
    expect(front.position.z).toBe(0);
    expect(deer.filter((d) => d.position.x === front.position.x).length).toBe(1);
  });
});
