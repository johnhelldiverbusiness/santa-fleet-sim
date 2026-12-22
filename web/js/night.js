// What goes wrong tonight. On any other day the storms and failures are drawn at random on each visit; on 24 and 25
// December everyone gets the same night, and the bases close when the real weather would close them (live.js).
export const drawNight = () => 1 + Math.floor(Math.random() * 9999);
// seed: ?seed= (0 or missing: none asked for). The standard night is the one in scenario.json.
export function chooseNight({ seed = 0, christmas = false, standard = false, kept = 0, draw = drawNight }) {
  if (seed > 0) return { mode: 'random', n: seed };
  if (christmas) return { mode: 'actual', n: null };
  if (standard) return { mode: 'standard', n: null };
  return { mode: 'random', n: kept > 0 ? kept : draw() };
}
export const seedsOf = (sc) => ({ tonight: sc.events.tonight.seed.value, spares: sc.layers.spares.seed.value });
export function setNight(sc, n) { sc.events.tonight.seed.value = n; sc.layers.spares.seed.value = n * 7 + 3; if (sc.events.tonight.incidents) sc.events.tonight.incidents.value = true; delete sc.events.tonight.actual; }
export function setSeeds(sc, s) { sc.events.tonight.seed.value = s.tonight; sc.layers.spares.seed.value = s.spares; if (sc.events.tonight.incidents) sc.events.tonight.incidents.value = false; }
