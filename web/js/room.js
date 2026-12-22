// The room around the terminal: mains hum, air handling, keyboards, now and then a telephone. Made here, no recordings.
// Off until it is switched on.
export function createRoom() {
  let ac = null, out = null, noise = null, timers = [], on = false;
  const burst = (t, freq, q, len, vol) => { const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len); s.connect(f).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + len); };
  const tone = (f, vol, t0 = 0, t1 = null, through = out) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.value = vol; o.connect(g).connect(through); o.start(t0); if (t1) o.stop(t1); };
  const typing = () => { let t = ac.currentTime + 0.05; for (let i = 4 + Math.random() * 18; i > 0; i--) { burst(t, 1600 + Math.random() * 1400, 3, 0.03, 0.05 + Math.random() * 0.04); t += 0.07 + Math.random() * 0.16; } };
  const phone = () => { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; f.connect(out); const n = 1 + Math.floor(Math.random() * 3); for (let k = 0; k < n; k++) for (let i = 0; i < 20; i++) tone(i % 2 ? 1050 : 840, 0.02, ac.currentTime + k * 5 + i * 0.09, ac.currentTime + k * 5 + (i + 1) * 0.09, f); };
  const every = (min, max, f) => { const again = () => { const id = setTimeout(() => { timers = timers.filter((x) => x !== id); if (!on) return; if (!document.hidden) f(); again(); }, (min + Math.random() * (max - min)) * 1000); timers.push(id); }; again(); };
  const start = () => {
    ac = new (window.AudioContext || window.webkitAudioContext)(); out = ac.createGain(); out.gain.value = 0; out.connect(ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = 320; g.gain.value = 0.05; s.connect(f).connect(g).connect(out); s.start();
    tone(60, 0.03); tone(120, 0.018); tone(180, 0.005);
  };
  return {
    get on() { return on; },
    set(v) {
      if (v === on) return; on = v; for (const id of timers) clearTimeout(id); timers = [];
      if (v) { if (!ac) start(); ac.resume(); every(1, 7, typing); every(45, 150, phone); }
      if (ac) { out.gain.cancelScheduledValues(0); out.gain.setTargetAtTime(v ? 0.6 : 0, ac.currentTime, v ? 0.6 : 0.15); }
    },
  };
}
