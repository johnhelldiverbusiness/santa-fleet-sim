// Two small marks on the globe, one sprite each: a house for home, a V for the NORAD fighters.
import { latLonToXYZ } from './geo.js';
const ART = { home: ['...#...', '..#.#..', '.#...#.', '#######', '.#...#.', '.#...#.', '.#####.'], fighter: ['#.....#', '#.....#', '.#...#.', '.#...#.', '..#.#..', '..#.#..', '...#...'] };
export function createMarks(THREE, globe, inFront) {
  const layer = (rows) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 7; const x = cv.getContext('2d'); x.fillStyle = '#fff'; rows.forEach((r, j) => [...r].forEach((c, i) => { if (c === '#') x.fillRect(i, j, 1, 1); }));
    const map = new THREE.CanvasTexture(cv); map.magFilter = map.minFilter = THREE.NearestFilter; map.generateMipmaps = false;
    const geo = new THREE.BufferGeometry(), pts = new THREE.Points(geo, inFront(new THREE.PointsMaterial({ size: 7, map, transparent: true, alphaTest: 0.5, sizeAttenuation: false, color: 0xffffff })));
    pts.frustumCulled = false; globe.scene.add(pts);
    return (l) => { const p = new Float32Array(l.length * 3); l.forEach((o, i) => p.set(latLonToXYZ(o.lat, o.lon, 1.006), i * 3)); geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); pts.visible = l.length > 0; };
  };
  const home = layer(ART.home), fighters = layer(ART.fighter);
  return { set(h, f) { home(h ? [h] : []); fighters(f); } };
}
