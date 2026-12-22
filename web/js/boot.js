// The start-up sequence: tube warm-up, power-on self test with the memory count, NP-DOS, a DIR of the real data files,
// a modem call, the login, the loading bars (tied to the real downloads and the first simulated night) and the title
// screen. Any key or click skips it. It plays in full once per browser session; after that, and with reduced motion,
// only the loading bars show. ?boot=0 leaves it out, ?boot=1 always plays it.
import { ink } from './ui.js';
import { speaker, setSound } from './sound.js';

const $ = (id) => document.getElementById(id);
const pad = (s, n) => String(s).padEnd(n), lpad = (s, n) => String(s).padStart(n);
const SKIP = Symbol('skip');
const STEPS = [['scenario', 'SCENARIO.JSN'], ['records', 'RECORDS.BIN'], ['routes', 'ROUTES.BIN'], ['map', 'GLOBE.EGA'], ['engine', 'NIGHT.EXE']];
const FILES = [['RECORDS', 'BIN', 'data/records.bin'], ['ROUTES', 'BIN', 'data/routes.bin'], ['LANES', 'BIN', 'data/routes_lanes.bin'], ['TZGRID', 'BIN', 'data/tz_grid.bin'], ['WINDS', 'JSN', 'data/winds.json'], ['PLACES', 'JSN', 'data/places.json'], ['NIGHT', 'EXE', 'js/sim/engine.js'], ['SCENARIO', 'JSN', '../scenario.json']];

export function startBoot({ mode = null, replay = false } = {}) {
  let el = $('boot');
  const pre = $('boot-text'), title = $('boot-title'), done = {}, failed = {};
  let sc = null, skipped = false, wake = null;
  const calm = localStorage.getItem('osn.calm') === '1' || (localStorage.getItem('osn.calm') === null && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const full = replay || mode === '1' || (!calm && !sessionStorage.getItem('osn.booted'));
  sessionStorage.setItem('osn.booted', '1');
  el.hidden = false; pre.innerHTML = ''; title.hidden = true; pre.hidden = false;
  if (replay) for (const [k] of STEPS) done[k] = true;

  const skip = () => { skipped = true; wake?.(); };
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Shift' || e.key === 'Tab') return;
    e.preventDefault(); e.stopPropagation();
    if (e.key.toLowerCase() === 's') toggleSound(); else skip();
  };
  const toggleSound = () => { setSound(!speaker.on); $('boot-sound').textContent = `S = Sound ${speaker.on ? 'off' : 'on'}`; if (speaker.on && !title.hidden) speaker.carol(); else speaker.post(); };
  addEventListener('keydown', onKey, true);
  $('boot-sound').onclick = (e) => { e.stopPropagation(); toggleSound(); };
  $('boot-sound').textContent = `S = Sound ${speaker.on ? 'off' : 'on'}`;
  el.onclick = skip;

  const sleep = (ms) => new Promise((res, rej) => {
    if (skipped) { rej(SKIP); return; }
    const t = setTimeout(() => { wake = null; res(); }, ms);
    wake = () => { clearTimeout(t); wake = null; rej(SKIP); };
  });
  const lines = []; // finished lines; the last one may still be changing
  const draw = (cursor = true) => { const rows = Math.max(8, Math.floor((el.clientHeight - 42) / 14)); pre.innerHTML = lines.slice(-rows).join('\n') + (cursor ? '<span class="cur">_</span>' : ''); };
  const say = async (s = '', ms = 60) => { lines.push(s); draw(); await sleep(ms); };
  const set = (s) => { lines[lines.length - 1] = s; draw(); };
  const type = async (prompt, text, ms = 38) => { lines.push(prompt); for (let i = 1; i <= text.length; i++) { set(`${prompt}<span class="w">${text.slice(0, i)}</span>`); speaker.tick(); await sleep(ms); } await sleep(160); };
  const cls = () => { lines.length = 0; draw(); };

  async function post() {
    el.classList.add('on'); await sleep(700);
    await say('<span class="w">NORTH POLE COMPUTING PERSONAL COMPUTER AT</span>', 80);
    await say('ROM BIOS VERSION 3.10  (C) NPC CORP 1981, 1985', 80);
    await say('EGA BIOS (C) 1984  256 KB VIDEO MEMORY', 300);
    await say(); lines.push('');
    for (let kb = 16; kb <= 640; kb += 16) { set(`<span class="w">${String(kb).padStart(5, '0')} KB OK</span>`); if (kb % 64 === 0) speaker.tick(); await sleep(kb < 640 ? 26 : 250); }
    speaker.post();
    await say();
    for (const [a, b] of [['80286 PROCESSOR, 8 MHZ', 'OK'], ['80287 MATH COPROCESSOR (SLEIGH PHYSICS)', 'OK'], ['ENHANCED COLOR DISPLAY, 640 X 350, 16 COLORS', 'OK'], ['FIXED DISK C: 20 MB', 'OK'], ['2400 BAUD MODEM, COM1', 'OK'], ['JINGLE BELL ADAPTER, IRQ 12/25', 'OK']]) await say(`${pad(a, 50).replace(/ {2,}$/, (m) => ` ${'.'.repeat(m.length - 1)}`)} <span class="g">${b}</span>`, 130);
    await sleep(350);
  }
  async function dos() {
    cls();
    await say('Starting NP-DOS...', 500);
    await say(); await say('<span class="w">NP-DOS Version 3.20</span>', 60); await say('(C) Copyright North Pole Computing Corp 1981, 1986', 200); await say();
    await say('DEVICE=C:\\DOS\\ANSI.SYS', 90); await say('DEVICE=C:\\DOS\\CHIMNEY.SYS /WIDE', 90); await say('FILES=24 BUFFERS=25', 160); await say();
    if (sc) {
      const d = new Date(`${sc.delivery_window.date_local.value}T00:00:00Z`), day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
      await say(`Current date is ${day} ${d.getUTCMonth() + 1}-${d.getUTCDate()}-${d.getUTCFullYear()}`, 200);
    }
    await type('C:\\&gt;', 'CD NIGHT'); await type('C:\\NIGHT&gt;', 'DIR');
    await say(' Volume in drive C is NORTHPOLE', 40); await say(' Directory of  C:\\NIGHT', 60); await say();
    // sizes as the server reports them; a file it will not size is left out
    const sizes = await Promise.all(FILES.map(([, , u]) => fetch(u, { method: 'HEAD' }).then((r) => (r.ok ? Number(r.headers.get('content-length')) : 0)).catch(() => 0)));
    let n = 0;
    for (let i = 0; i < FILES.length; i++) if (sizes[i]) { n++; await say(`${pad(FILES[i][0], 9)}${pad(FILES[i][1], 4)}${lpad(sizes[i], 10)}  12-24-86  12:00a`, 45); }
    await say(`${lpad(n, 9)} File(s)`, 500);
  }
  async function dial() {
    await say(); await type('C:\\NIGHT&gt;', 'DIAL NPHQ');
    await say('ATDT 555-0124', 100); speaker.modem(); await sleep(1500);
    await say('<span class="g">CONNECT 2400</span>', 350); await say();
    await say('<span class="r">*** NORTH POLE HEADQUARTERS - AUTHORIZED ELVES ONLY ***</span>', 250);
    await type('LOGIN: ', 'BUDDY1224', 45); await type('PASSWORD: ', '*********', 45);
    await say('CLEARANCE ............ <span class="g">TOP SECRET</span>', 200); await say('NAUGHTY/NICE LIST .... <span class="g">CHECKED TWICE</span>', 450);
  }
  async function loading(pace) {
    if (pace) { await say(); await type('C:\\NIGHT&gt;', 'NIGHT'); }
    await say('<span class="w">OPERATION SILENT NIGHT</span>', 60);
    const at = lines.length; for (const s of STEPS) lines.push(s[1]);
    const shown = STEPS.map(() => 0), W = 24;
    // a bar creeps to 90% while its file is really loading and only fills when it has arrived
    for (;;) {
      let all = true;
      STEPS.forEach(([k, name], i) => {
        const target = done[k] ? 1 : i === 0 || shown[i - 1] >= 1 ? 0.9 : 0;
        shown[i] = done[k] ? Math.min(1, shown[i] + (pace ? 0.17 : 1)) : shown[i] + (target - shown[i]) * 0.06;
        if (shown[i] < 1) all = false;
        const f = Math.round(shown[i] * W);
        lines[at + i] = `${pad(name, 14)}<span class="c">${'█'.repeat(f)}${'░'.repeat(W - f)}</span> ${failed[k] ? '<span class="r">ERROR</span>' : shown[i] >= 1 ? '<span class="g">OK</span>' : `${lpad(Math.round(shown[i] * 100), 2)}%`}`;
      });
      draw();
      if (Object.keys(failed).length) { await sleep(1500); return; }
      if (all) break;
      await sleep(50);
    }
    await sleep(pace ? 350 : 60);
  }
  async function titleScreen() {
    await document.fonts.load('14px "IBM EGA"');
    pre.hidden = true; title.hidden = false;
    const stop = drawTitle(title);
    speaker.carol();
    try { await sleep(speaker.on ? 26000 : 6500); } finally { stop(); }
  }
  const finished = (async () => {
    try {
      if (mode === '0') return;
      if (full) { await post(); await dos(); await dial(); }
      await loading(full);
      if (full) await titleScreen();
    } catch (e) { if (e !== SKIP) console.error(e); }
  })().then(() => {
    removeEventListener('keydown', onKey, true); speaker.stop();
    el.classList.remove('on'); el.hidden = true; el.onclick = null; el = null;
  });
  return { step: (k) => { done[k] = true; }, fail: (k) => { failed[k] = true; }, scenario: (s) => { sc = s; }, finished };
}

// ---------------------------------------------------------------- the title picture: 640 x 350, 16 colours, no smoothing
const DEER = ['..........#.#.', '..........###.', '...........##o', '.#.......####.', '..#########...', '..########....', '..#.#...#.#...', '.#..#...#..#..', '.#...#.#....#.'];
const SLEIGH = ['....bbb....w..........', '...bbbbb..rr..........', '..bbbbbbb.pw..........', '..bbbbbbb.rrr.......y.', '..yrrrrrrrrrrrr....yy.', '...rrrrrrrrrrrrr..rr..', '....rrrrrrrrrrrrrrr...', '.....y...y....y.......', '..yyyyyyyyyyyyyyyyyy..'];
export function drawTitle(cv) {
  const W = 640, H = 350; cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const box = (c, a, b, w, h) => { x.fillStyle = ink(c); x.fillRect(Math.round(a), Math.round(b), w, h); };
  const sprite = (rows, map, a, b, k) => rows.forEach((r, j) => [...r].forEach((ch, i) => { if (map[ch]) box(map[ch], a + i * k, b + j * k, k, k); }));
  // letters from the ROM font, read back as bits and drawn as blocks
  const bits = (s) => { const c = document.createElement('canvas'); c.width = s.length * 8; c.height = 14; const g = c.getContext('2d', { willReadFrequently: true }); g.font = '14px "IBM EGA"'; g.textBaseline = 'alphabetic'; g.fillStyle = '#fff'; g.fillText(s, 0, 11); const d = g.getImageData(0, 0, c.width, 14).data, out = []; for (let j = 0; j < 14; j++) for (let i = 0; i < c.width; i++) if (d[(j * c.width + i) * 4 + 3] > 127) out.push([i, j]); return out; };
  const small = bits('OPERATION'), big = bits('SILENT NIGHT'), key = bits('PRESS ANY KEY TO BEGIN');
  let seed = 1224; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const stars = Array.from({ length: 120 }, () => [rnd() * W, rnd() * 230, rnd()]), snow = Array.from({ length: 150 }, () => [rnd() * W, rnd() * H, 0.4 + rnd()]);
  const roofs = Array.from({ length: 11 }, (_, i) => [i * 62 - 10 + rnd() * 20, 26 + rnd() * 16, 14 + rnd() * 12]);
  const BAND = ['white', 'white', 'white', 'lcyan', 'lcyan', 'lcyan', 'cyan', 'cyan', 'cyan', 'lblue', 'lblue', 'lblue', 'lblue', 'lblue'];
  let raf, last = -1;
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const t = now / 1000, step = Math.floor(t * 15); if (step === last) return; last = step; // 15 pictures a second
    box('black', 0, 0, W, H);
    for (const [a, b, r] of stars) if (r < 0.8 || Math.floor(t * 2 + r * 20) % 3) box(r > 0.6 ? 'white' : 'lgrey', a, b, 1, 1);
    for (let j = -22; j <= 22; j++) { const w = Math.floor(Math.sqrt(22 * 22 - j * j)); box('yellow', 560 - w, 52 + j, w * 2, 1); }
    // houses with lit windows, on the snow
    for (const [a, w, h] of roofs) { box('blue', a, 318 - h, w, h); for (let k = 0; k < 10; k++) box('lgrey', a - 2 + k * (w / 20 + 0.1), 318 - h - k, w + 4 - 2 * k * (w / 20 + 0.1), 1); box('yellow', a + 6, 324 - h, 4, 5); box('yellow', a + w - 10, 324 - h, 4, 5); }
    box('white', 0, 318, W, 32); for (let i = 0; i < W; i += 4) box('lgrey', i + (i % 8 ? 2 : 0), 322 + (i % 5) * 5, 2, 1);
    for (const [i, j] of small) box('lred', 212 + i * 3, 74 + j * 3, 3, 3);
    for (const [i, j] of big) box('blue', 36 + i * 6, 130 + j * 6, 6, 6);
    for (const [i, j] of big) box(BAND[j], 32 + i * 6, 126 + j * 6, 6, 6);
    // the sleigh and its nine reindeer: eight in pairs, Rudolph in front
    const sx = ((t * 70) % 1100) - 420, sy = 44 + Math.round(Math.sin(t * 1.5) * 6);
    sprite(SLEIGH, { b: 'brown', w: 'white', r: 'lred', p: 'lmagenta', y: 'yellow' }, sx, sy, 2);
    for (let k = 0; k < 5; k++) { const dy = Math.round(Math.sin(t * 9 + k) * 1.5), a = sx + 56 + k * 40; box('brown', a - 12, sy + 13, 14, 1); if (k < 4) sprite(DEER, { '#': 'lgrey' }, a + 5, sy - 4 + dy, 2); sprite(DEER, { '#': 'brown', o: k === 4 ? 'lred' : 'brown' }, a, sy + dy, 2); }
    for (const f of snow) { f[1] += f[2] * 2; f[0] += Math.sin(t + f[2] * 9) * 0.6; if (f[1] > H) { f[1] = 0; f[0] = rnd() * W; } box('white', f[0], f[1], f[2] > 1.1 ? 2 : 1, f[2] > 1.1 ? 2 : 1); }
    if (step % 15 < 10) for (const [i, j] of key) box('white', 232 + i, 270 + j, 1, 1);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
