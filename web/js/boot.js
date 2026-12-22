// Start-up: identification, warning, logon, then a system log in which every line is a real load with its real size and
// counts, stamped with the real UTC time; then the program box for a moment. It runs on every load. Esc, Enter or Space
// skips to the box. Right after a style change only the box shows. ?boot=0 (tests) leaves it all out.
import { getHead } from './net.js';
const $ = (id) => document.getElementById(id);
const SKIP = Symbol('skip');
const n = (x) => Number(x).toLocaleString('en-US');
// key, what the log calls it, the files it reads, what the box says meanwhile
const STEPS = [
  ['scenario', 'LOAD  SCENARIO', ['../scenario.json'], 'Loading scenario'],
  ['records', 'LOAD  POPULATION RECORDS', ['data/records.bin', 'data/records_meta.json'], 'Loading population records'],
  ['routes', 'LOAD  DELIVERY ROUTES', ['data/routes.bin', 'data/routes_lanes.bin', 'data/routes.json', 'data/routes_lanes.json'], 'Loading delivery routes'],
  ['map', 'LOAD  MAP AND TIME ZONE GRID', ['data/tz_grid.bin', 'data/borders.json'], 'Loading map'],
  ['engine', 'LOAD  BASES, CORRIDORS AND WINDS', ['data/base_candidates.json', 'data/corridors.json', 'data/winds.json'], 'Loading winds'],
  ['engine', 'RUN   NIGHT PLAN', null, 'Planning the night'],
];
const BANNER = [ // drawn with the solid block of code page 437
  '██   ██   █████   ██████    █████   ██████ ', '███  ██  ██   ██  ██   ██  ██   ██  ██   ██', '██ █ ██  ██   ██  ██████   ███████  ██   ██', '██  ███  ██   ██  ██  ██   ██   ██  ██   ██', '██   ██   █████   ██   ██  ██   ██  ██████ '];
const WARNING = ['*** WARNING ***  TOP SECRET NOFORN  *** WARNING ***', '', 'CLASSIFIED INFORMATION. AUTHORIZED PERSONNEL ONLY.', 'TWO PERSON RULE IN EFFECT. ALL ACTIVITY RECORDED.', 'UNAUTHORIZED ACCESS OR DISCLOSURE SUBJECT TO CRIMINAL PENALTY.'];
const PAUSE = { scenario: 180, records: 620, routes: 340, map: 460, engine: 700 }; // shortest time a line stays open, ms
const BOX_MS = 1200;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const facts = {}; // counts found while loading, kept for a replay
let opDate = '';

// one log line: label, dots, size, result; with the time stamp and margins it fits 80 columns
export const logLine = (label, size, result) => `${`${label} `.padEnd(36, '.')} ${(size ? `${n(size)} BYTES` : '').padStart(16)}  ${result}`;

export function startBoot({ mode = null, replay = false } = {}) {
  const el = $('boot'), pre = $('boot-text'), box = $('boot-box'), done = {}, failed = {};
  let skipped = false, wake = null;
  const calm = localStorage.getItem('osn.calm') === '1' || (localStorage.getItem('osn.calm') === null && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const full = replay || mode === '1' || (mode !== '0' && !sessionStorage.getItem('osn.skip'));
  const styleChange = !!sessionStorage.getItem('osn.skip'), gate = !styleChange;
  sessionStorage.removeItem('osn.skip'); // set for one load by a style change (theme.js)
  if (replay) for (const [k] of STEPS) done[k] = true;
  el.hidden = mode === '0'; pre.textContent = ''; pre.hidden = !full; box.hidden = full;

  const mark = $('boot-mark')?.getContext('2d');
  if (mark) {
    const dot = (x, y) => mark.fillRect(Math.round(x), Math.round(y), 1, 1), ring = (rx, ry, st = 1) => { for (let a = 0; a < 360; a += st) dot(32 + rx * Math.cos((a * Math.PI) / 180), 32 + ry * Math.sin((a * Math.PI) / 180)); };
    mark.clearRect(0, 0, 64, 64); mark.fillStyle = '#aaaaaa'; ring(30, 30); ring(20, 20); ring(9, 20, 2); for (let x = 12; x <= 52; x++) dot(x, 32); for (const d of [-10, 10]) for (let x = -17; x <= 17; x++) dot(32 + x, 32 + d);
    for (let a = 0; a < 360; a += 30) for (let k = 26; k < 30; k++) dot(32 + k * Math.cos((a * Math.PI) / 180), 32 + k * Math.sin((a * Math.PI) / 180));
    mark.fillStyle = '#ffffff'; for (let k = 0; k <= 30; k++) dot(32 + k * 0.707, 32 - k * 0.707); mark.fillRect(42, 24, 3, 3);
  }
  const skip = () => { skipped = true; wake?.(); };
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return; // the Enter that opened the page must not skip it
    e.preventDefault(); e.stopPropagation(); if (['Escape', 'Enter', ' '].includes(e.key)) skip();
  };
  if (mode !== '0') addEventListener('keydown', onKey, true);
  const sleep = (ms) => new Promise((res, rej) => {
    if (skipped) { rej(SKIP); return; }
    const t = setTimeout(() => { wake = null; res(); }, ms);
    wake = () => { clearTimeout(t); wake = null; rej(SKIP); };
  });
  const until = async (k) => { while (!done[k] && !failed[k]) await sleep(40); return !failed[k]; };

  const lines = [];
  const draw = () => { const rows = Math.max(8, Math.floor((el.clientHeight - 28) / 14)); pre.textContent = lines.slice(-rows).join('\n'); };
  const say = async (s = '', ms = 0) => { lines.push(s); draw(); if (ms) await sleep(ms); };
  const log = (s, ms) => say(`${new Date().toISOString().slice(11, 19)}Z  ${s}`, ms);
  const size = async (files) => {
    const all = await Promise.all(files.map((u) => getHead(u).then((r) => (r.ok ? Number(r.headers.get('content-length')) : 0)).catch(() => 0)));
    return all.reduce((a, b) => a + b, 0);
  };

  const cursor = (on) => { pre.classList.toggle('cur', on); };
  // someone at the keyboard: uneven gaps between keys
  const enter = async (label, text) => {
    await say(label, 420); const at = lines.length - 1;
    if (calm) { lines[at] = label + text; draw(); }
    else for (let i = 1; i <= text.length; i++) { lines[at] = label + text.slice(0, i); draw(); await sleep(70 + ((i * 53) % 90)); }
    await sleep(260);
  };
  const dtg = (d) => `${String(d.getUTCDate()).padStart(2, '0')}${d.toISOString().slice(11, 16).replace(':', '')}Z ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
  async function logon() {
    cursor(true); await sleep(600);
    for (const l of BANNER) await say(l, 60);
    await say(); await say('NORTH AMERICAN AEROSPACE DEFENSE COMMAND'); await say('CHEYENNE MOUNTAIN COMPLEX   SYSTEM 427M   TERMINAL 07', 500); await say();
    for (const l of WARNING) await say(l, 70);
    await say('', 1500);
    await enter('USER ID  . . . . ', '4471');
    await enter('PASSWORD . . . . ', '********');
    await say(); await say('VERIFYING', 900);
    lines[lines.length - 1] = 'LOGON ACCEPTED'; draw(); await sleep(250);
    const last = Number(localStorage.getItem('osn.signon'));
    await say('CLEARANCE  . . . TOP SECRET NOFORN', 120);
    await say(`LAST LOGON . . . ${last ? dtg(new Date(last)) : 'NONE ON RECORD'}`, 120);
    await say(`THIS LOGON . . . ${dtg(new Date())}`, 900);
    localStorage.setItem('osn.signon', String(Date.now()));
    cursor(false); await say();
  }
  async function systemLog() {
    await logon();
    await log(`TERMINAL 07  DISPLAY ${Math.floor((el.clientWidth) / 8)} X ${Math.floor(el.clientHeight / 14)}  READY`, 300);
    for (const [i, [k, label, files]] of STEPS.entries()) {
      const bytes = files ? await size(files) : 0;
      await log(logLine(label, bytes, ''), PAUSE[k]);
      const ok = await until(k), stamp = lines.at(-1).slice(0, 11);
      lines[lines.length - 1] = stamp + logLine(label, bytes, ok ? 'COMPLETE' : 'FAILED'); draw();
      if (!ok) { await log('START-UP STOPPED', 4000); return false; }
      if (k === 'scenario' && opDate) await log(`      OPERATING DATE ${opDate}`, 60);
      if (facts[k] && STEPS[i + 1]?.[0] !== k) await log(`      ${facts[k]}`, 90);
    }
    await log('SYSTEM 427M READY', 350);
    await log('LOAD SILENT NIGHT', 550);
    return true;
  }
  const finished = (async () => {
    if (mode === '0') return;
    try {
      if (full) { try { if (!(await systemLog())) return; } catch (e) { if (e !== SKIP) throw e; skipped = false; } }
      pre.hidden = true; box.hidden = false;
      const say1 = (s) => { $('boot-status').textContent = s; };
      if (full) { say1('Loading'); for (const k of new Set(STEPS.map((x) => x[0]))) if (!(await until(k))) { say1('Load failed'); await sleep(4000); return; } await sleep(BOX_MS); return; }
      for (const [k, , , text] of STEPS) { if (!done[k]) say1(`${text}...`); if (!(await until(k))) { say1(`${text}: failed`); await sleep(4000); return; } }
      say1('Loading'); await sleep(400);
    } catch (e) { if (e !== SKIP) console.error(e); }
  })().then(() => { removeEventListener('keydown', onKey, true); el.hidden = true; });
  return {
    step: (k, fact) => { if (fact) facts[k] = fact; done[k] = true; },
    fail: (k) => { failed[k] = true; },
    scenario: (sc) => { const d = new Date(`${sc.delivery_window.date_local.value}T00:00:00Z`); opDate = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; },
    styleChange, finished, gate: gate && !replay && mode !== '0', // the launch authorization comes next
  };
}
