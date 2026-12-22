// Start-up. A terminal logon (it fills itself in; nothing is asked for or stored but the time of the last visit), then
// a plain system log over the whole screen: every line is a real load, with its real size and counts,
// stamped with the real UTC time. When the log has finished it cuts to a small program box for about a second, then the
// program opens. Any key or click skips. The log shows on every load; with reduced motion, and right after a style change,
// only the box shows while things load. ?boot=0 leaves it all out, ?boot=1 always shows the log.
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
  const full = replay || mode === '1' || (mode !== '0' && !calm && !sessionStorage.getItem('osn.skip'));
  const gate = !sessionStorage.getItem('osn.skip');
  sessionStorage.removeItem('osn.skip'); // set for one load by a style change (theme.js)
  if (replay) for (const [k] of STEPS) done[k] = true;
  el.hidden = mode === '0'; pre.textContent = ''; pre.hidden = !full; box.hidden = full;

  const skip = () => { skipped = true; wake?.(); };
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Shift' || e.key === 'Tab') return;
    e.preventDefault(); e.stopPropagation(); skip();
  };
  if (mode !== '0') { addEventListener('keydown', onKey, true); el.onclick = skip; }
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
    for (let i = 1; i <= text.length; i++) { lines[at] = label + text.slice(0, i); draw(); await sleep(70 + ((i * 53) % 90)); }
    await sleep(260);
  };
  const dtg = (d) => `${String(d.getUTCDate()).padStart(2, '0')}${d.toISOString().slice(11, 16).replace(':', '')}Z ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
  async function logon() {
    cursor(true); await sleep(600);
    await say('TOP SECRET'); await say();
    await say('NORTH POLE OPERATIONS CENTER'); await say('MISSION CONTROL SYSTEM   RELEASE 4.2   TERMINAL 07', 350);
    await say(); await say('THIS SYSTEM IS FOR AUTHORIZED USE ONLY. ALL ACTIVITY IS RECORDED.', 500); await say();
    await enter('USER ID  . . . . ', '4471');
    await enter('PASSWORD . . . . ', '********');
    await say(); await say('VERIFYING', 900);
    lines[lines.length - 1] = 'LOGON ACCEPTED'; draw(); await sleep(250);
    const last = Number(localStorage.getItem('osn.signon'));
    await say(`CLEARANCE  . . . TOP SECRET`, 120);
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
    await log('ALL FILES LOADED. NO ERRORS.', 350);
    await log('STARTING SILENT NIGHT', 550);
    return true;
  }
  const finished = (async () => {
    if (mode === '0') return;
    try {
      if (full && !(await systemLog())) return;
      pre.hidden = true; box.hidden = false;
      const say1 = (s) => { $('boot-status').textContent = s; };
      if (full) { say1('Starting'); await sleep(BOX_MS); return; }
      for (const [k, , , text] of STEPS) { if (!done[k]) say1(`${text}...`); if (!(await until(k))) { say1(`${text}: failed`); await sleep(4000); return; } }
      say1('Starting'); await sleep(400);
    } catch (e) { if (e !== SKIP) console.error(e); }
  })().then(() => { removeEventListener('keydown', onKey, true); el.hidden = true; el.onclick = null; });
  return {
    step: (k, fact) => { if (fact) facts[k] = fact; done[k] = true; },
    fail: (k) => { failed[k] = true; },
    scenario: (sc) => { const d = new Date(`${sc.delivery_window.date_local.value}T00:00:00Z`); opDate = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; },
    finished, gate: gate && !replay && mode !== '0', // the launch authorization comes next
  };
}
