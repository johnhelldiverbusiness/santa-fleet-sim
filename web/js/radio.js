// Radio: alerts read out over a noisy channel. The words are the feed's own. Uses only voices stored on this computer,
// so nothing is sent anywhere. Off until asked for.
const DIGIT = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINER'];
const spell = (n) => [...n].map((c) => DIGIT[c]).join(' ');
export function say(text, bases = []) {
  return `CHEYENNE. ${text}`.replace(/\b(FOB-[A-Z]{2,4})-(\d+)\b/g, (m, a, n) => { const b = bases.find((x) => x.code === m); return `${b ? b.country.toUpperCase() : 'BASE'} ${spell(n)}`; })
    .replace(/\bNPHQ\b/g, 'NORTH POLE').replace(/(\d\d):(\d\d)Z/g, (_, a, b) => `${spell(a)} ${spell(b)} ZULU`).replace(/\bETA\b/g, 'E T A').replace(/\bRTB\b/g, 'R T B').replace(/\bKM\b/g, 'KILOMETERS').replace(/\bNM\b/g, 'MILES').replace(/\bFT\b/g, 'FEET')
    .replace(/\d{1,3}(,\d{3})+/g, (m) => m.replace(/,/g, '\u0001')).replace(/(?<![\d\u0001])\d{1,3}(?![\d\u0001])/g, spell).replace(/\u0001/g, ',').replace(/[():]/g, ' ').replace(/\s+/g, ' ').trim();
}
export function createRadio({ bases }) {
  let on = false, ac = null, last = 0;
  const S = globalThis.speechSynthesis, voice = () => { const v = (S?.getVoices() || []).filter((x) => x.localService && /^en/i.test(x.lang)); return v.find((x) => /Daniel|Alex|Fred|David/i.test(x.name)) || v[0] || null; };
  const noise = (ms, vol) => { const n = Math.floor((ac.sampleRate * ms) / 1000), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); f.type = 'bandpass'; f.frequency.value = 1700; g.gain.value = vol; s.buffer = b; s.connect(f).connect(g).connect(ac.destination); s.start(); return s; };
  return {
    get on() { return on; }, available: () => !!voice(),
    set(v) { on = v; if (v) { ac ??= new AudioContext(); ac.resume(); } else S?.cancel(); },
    // the most serious of these events, if the channel is free
    call(events) {
      if (!on || !S || S.speaking || performance.now() - last < 4000) return;
      const w = { warning: 3, caution: 2, info: 1 }, e = [...events].sort((a, b) => w[b.level] - w[a.level] || b.t - a.t)[0], v = voice(); if (!e || !v) return;
      last = performance.now(); const u = new SpeechSynthesisUtterance(say(e.text, bases()).toLowerCase()); u.voice = v; u.rate = 1.15; u.pitch = 0.7; u.volume = 0.9;
      noise(140, 0.12); let hiss = null; u.onstart = () => { hiss = noise(15000, 0.012); }; u.onend = u.onerror = () => { try { hiss?.stop(); } catch { /* ended */ } if (on) noise(180, 0.1); last = performance.now(); };
      S.speak(u);
    },
  };
}
