// The PC speaker: one square-wave voice, on or off. A new sound cuts off the one that is playing, as on the real thing.
// Muted by default. Notes are [frequency Hz (0 = rest), milliseconds].
export function createSpeaker() {
  let ac = null, osc = null, gain = null, on = false, until = 0;
  const ensure = () => {
    if (ac) return;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    osc = ac.createOscillator(); gain = ac.createGain();
    osc.type = 'square'; gain.gain.value = 0;
    osc.connect(gain).connect(ac.destination); osc.start();
  };
  // priority: an alarm is not cut off by a tick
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
    tick: () => play([[1800, 6]], 0),
    ring: () => play(Array.from({ length: 24 }, (_, i) => [i % 2 ? 950 : 780, 35])),
    ping: () => play([[1320, 40]], 0),
    bell: () => play([[2100, 70], [0, 50], [2100, 70], [0, 50], [2100, 70]], 0),
    head: () => play(Array.from({ length: 16 }, (_, i) => [i % 2 ? 0 : 170 + (i % 3) * 40, 7]), 0), // one line of print
    caution: () => play([[880, 110], [660, 110]]),
    warning: () => play([[440, 100], [0, 60], [440, 100], [0, 60], [440, 100]]),
  };
}

// one speaker per page; `sound` tells the switches on screen when a key or command turned it on or off
export const speaker = createSpeaker();
export function setSound(on) { speaker.set(on); dispatchEvent(new CustomEvent('sound', { detail: on })); }
