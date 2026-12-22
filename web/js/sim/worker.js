// Runs the engine off the main thread. Messages: {type:'run', id, sc} -> {type:'result', id, result}
//                                              {type:'breakdown', id, sc} -> progress..., {type:'breakdown', id, result}
//                                              {type:'montecarlo', id, sc} -> progress..., {type:'montecarlo', id, result}
import { runNight, fleetBreakdown } from './engine.js';
import { prepareMC, monteCarlo, spareSearch } from './montecarlo.js';
import { loadEngineInputs } from './inputs.js';

const base = new URL('../../data/', import.meta.url);
const ready = loadEngineInputs(
  (n) => fetch(new URL(n, base)).then((r) => { if (!r.ok) throw new Error(n); return r.json(); }),
  (n) => fetch(new URL(n, base)).then((r) => r.arrayBuffer()));

self.onmessage = async (e) => {
  const { type, id, sc } = e.data;
  try {
    const inputs = await ready;
    if (type === 'run') {
      const result = runNight(sc, inputs);
      self.postMessage({ type: 'result', id, result });
    } else if (type === 'montecarlo') {
      self.postMessage({ type: 'mcprogress', id, phase: 'plan', k: 0, n: 1 });
      const t0 = Date.now();
      const E = runNight(sc, inputs, { noFailures: true, logistics: false });
      const M = prepareMC(E, sc);
      const runs = sc.events.runs.value, seed = sc.events.seed.value;
      const mc = monteCarlo(M, runs, seed, {}, (k, n) => self.postMessage({ type: 'mcprogress', id, phase: 'runs', k, n }));
      const search = spareSearch(M, sc, (k, n) => self.postMessage({ type: 'mcprogress', id, phase: 'search', k, n }));
      const held = { spare_jets: E.totals.jet_spares, spare_tankers: E.totals.tanker_spares, jets: E.totals.jets_scheduled, tankers: E.totals.tankers };
      self.postMessage({ type: 'montecarlo', id, result: { ...mc, search, held, seconds: (Date.now() - t0) / 1000 } });
    } else if (type === 'breakdown') {
      const result = fleetBreakdown(sc, inputs, (k, n) => self.postMessage({ type: 'progress', id, k, n }));
      self.postMessage({ type: 'breakdown', id, result });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id, message: String(err && err.stack || err) });
  }
};
