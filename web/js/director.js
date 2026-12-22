// Auto camera: what is worth looking at now. Picks from what has just happened in the feed; when nothing has, it goes
// round a refueling, a delivering jet and the sleigh.
export const WORTH = { eject: 100, first: 95, last: 95, rescued: 90, scene: 88, missed: 86, lost: 87, found: 65, short: 62, hold: 40, released: 42, closed: 80, fault: 75, abort: 70, spare: 60, behind: 55, forecast: 50, alert: 45, grounded: 45, launch: 30, refuel: 25 };
export const SHOT_S = 10, BREAK_S = 4; // seconds a picture stays; the least before something urgent may cut in
export const keyOf = (e) => `${e.kind}|${Math.round(e.t)}|${e.text}`;
// feed: sorted events; speed: times real time. Only what happened since about the last picture counts.
export function bestEvent(feed, t, speed, shown = new Set()) {
  const back = Math.max(3, (speed * SHOT_S * 1.5) / 60); let best = null;
  for (let i = feed.length - 1; i >= 0; i--) { const e = feed[i]; if (e.t > t) continue; if (e.t < t - back) break; const w = WORTH[e.kind]; if (w && e.target && !shown.has(keyOf(e)) && (!best || w > WORTH[best.kind])) best = e; }
  return best;
}
// may the picture change now? age: seconds it has been up
export const cut = (age, e) => age >= SHOT_S || (age >= BREAK_S && !!e && WORTH[e.kind] >= 86);
