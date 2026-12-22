// Loads everything the engine needs. getJson(name) / getBuf(name) fetch files from web/data (browser) or disk (Node).
import { prepareInputs } from './engine.js';

const CTOR = { '<u2': Uint16Array, '<u4': Uint32Array, '<f4': Float32Array };
export function decodeRoutes(info, buf) {
  const cols = {};
  for (const f of info.layout) cols[f.name] = new CTOR[f.dtype](buf, f.offset, f.count);
  return { info, cols };
}
export async function loadEngineInputs(getJson, getBuf) {
  const [ri, rb, li, lb, cands, corridors, winds] = await Promise.all([
    getJson('routes.json'), getBuf('routes.bin'), getJson('routes_lanes.json'), getBuf('routes_lanes.bin'),
    getJson('base_candidates.json'), getJson('corridors.json'), getJson('winds.json').catch(() => null),
  ]);
  return prepareInputs({ routes: decodeRoutes(ri, rb), lanes: decodeRoutes(li, lb), cands, corridors, winds });
}
