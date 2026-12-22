// Node-side loader for engine tests and scripts.
import { readFileSync, existsSync } from 'node:fs';
import { loadEngineInputs } from '../../web/js/sim/inputs.js';
const D = new URL('../../web/data/', import.meta.url);
export const scenario = () => JSON.parse(readFileSync(new URL('../../scenario.json', import.meta.url)));
export function nodeInputs() {
  return loadEngineInputs(
    async (n) => { const u = new URL(n, D); if (!existsSync(u)) throw new Error('missing ' + n); return JSON.parse(readFileSync(u)); },
    async (n) => { const b = readFileSync(new URL(n, D)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
}
export function withLayers(sc, on) {
  const s = structuredClone(sc);
  for (const k of Object.keys(s.layers)) if (s.layers[k].enabled) s.layers[k].enabled.value = on === 'all' ? true : on.includes(k);
  return s;
}
