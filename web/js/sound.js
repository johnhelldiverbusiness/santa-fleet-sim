// The PC speaker: one square-wave voice, on or off. A new sound cuts off the one that is playing, as on the real thing.
// Muted by default. Notes are [frequency Hz (0 = rest), milliseconds].
const N = { C4: 262, D4: 294, E4: 330, F4: 349, G4: 392, A4: 440, B4: 494, C5: 523, D5: 587, E5: 659, F5: 698, G5: 784 };
const q = 330;
// "Stille Nacht" (F. X. Gruber, 1818), public domain
export const CAROL = [
  ['G4', 1.5], ['A4', 0.5], ['G4', 1], ['E4', 3], ['G4', 1.5], ['A4', 0.5], ['G4', 1], ['E4', 3],
  ['D5', 2], ['D5', 1], ['B4', 3], ['C5', 2], ['C5', 1], ['G4', 3],
  ['A4', 2], ['A4', 1], ['C5', 1.5], ['B4', 0.5], ['A4', 1], ['G4', 1.5], ['A4', 0.5], ['G4', 1], ['E4', 3],
  ['D5', 2], ['D5', 1], ['F5', 1.5], ['D5', 0.5], ['B4', 1], ['C5', 3], ['E5', 3],
  ['C5', 1], ['G4', 1], ['E4', 1], ['G4', 1.5], ['F4', 0.5], ['D4', 1], ['C4', 4],
].map(([n, b]) => [N[n], b * q]);

export function createSpeaker() {
  let ac = null, osc = null, gain = null, on = false, until = 0;
  const ensure = () => {
    if (ac) return;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    osc = ac.createOscillator(); gain = ac.createGain();
    osc.type = 'square'; gain.gain.value = 0;
    osc.connect(gain).connect(ac.destination); osc.start();
  };
  // priority: a carol or alarm is not cut off by a tick
  const play = (notes, priority = 1) => {
    if (!on) return;
    ensure();
    if (priority < 1 && ac.currentTime < until) return;
    const t0 = ac.currentTime + 0.01; let t = t0;
    gain.gain.cancelScheduledValues(0); osc.frequency.cancelScheduledValues(0);
    for (const [f, ms] of notes) {
      const d = ms / 1000;
      if (f) { osc.frequency.setValueAtTime(f, t); gain.gain.setValueAtTime(0.035, t); }
      gain.gain.setValueAtTime(0, t + d * (f ? 0.92 : 0));
      t += d;
    }
    until = t;
  };
  return {
    get on() { return on; },
    set(v) { on = v; if (v) { ensure(); ac.resume(); } else if (gain) { gain.gain.cancelScheduledValues(0); gain.gain.value = 0; until = 0; } },
    stop() { if (gain) { gain.gain.cancelScheduledValues(0); gain.gain.value = 0; until = 0; } },
    post: () => play([[1000, 220]]),
    tick: () => play([[1800, 6]], 0),
    ping: () => play([[1320, 40]], 0),
    caution: () => play([[880, 110], [660, 110]]),
    warning: () => play([[440, 100], [0, 60], [440, 100], [0, 60], [440, 100]]),
    bells: () => play([[1568, 70], [1976, 70], [2349, 70], [1976, 70], [1568, 90]]),
    modem: () => play([[941, 90], [0, 40], [697, 90], [0, 40], [770, 90], [0, 40], [852, 90], [0, 200], [2100, 700], [1200, 160], [2400, 160], [1200, 90], [2400, 90], [1200, 60], [2400, 60], [1800, 260]]),
    carol: () => play(CAROL),
  };
}

// one speaker per page; `sound` tells the switches on screen when a key or command turned it on or off
export const speaker = createSpeaker();
export function setSound(on) { speaker.set(on); dispatchEvent(new CustomEvent('sound', { detail: on })); }
