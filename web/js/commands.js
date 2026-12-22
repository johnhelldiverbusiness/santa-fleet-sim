// The command line. parse() turns a line into { cmd, ... } or { error }; run() carries it out through `api`, so the
// page and the tests share the same commands. Only things the simulation or the page can really do are here.
export const HELP = [
  ['GOTO SLEIGH 214', 'fly to an aircraft, base or town'], ['STATUS FOB-GRL-1', 'details of an aircraft or base'],
  ['TIME 23:00Z', 'set the clock (add 24 or 25 for the day)'], ['PLAY / PAUSE', 'run or stop the clock'], ['SPEED 1000', '1, 10, 100, 1000 or 10000 times'],
  ['TRACK LISBON', 'when does Santa get there?'], ['SHOW / HIDE JETS', 'map layers (LAYERS lists them)'], ['CAM ORBIT', 'FREE, ORBIT, FOLLOW, REFUEL, CINEMATIC'],
  ['CLOSE FOB-MEX-1 6', 'order: close a base for 6 hours'], ['STORM FOB-MEX-1 6', 'order: a storm shuts it'], ['RECALL SLEIGH 214', 'order: send a jet home'],
  ['ORDERS / CANCEL', 'list orders / cancel the last'], ['STORMS', 'closures tonight'], ['MONITOR GREEN', 'EGA, GREEN or AMBER'], ['PAGE 3', 'same as the function keys'],
  ['EXPORT, SOUND, REBOOT, CLS', ''],
];
export const LAYERS = { LIGHTS: 'lights', BAND: 'band', WINDOW: 'window', HEAT: 'heat', ROUTES: 'routes', JETS: 'jets', TANKERS: 'tankers', BASES: 'bases', SLEIGH: 'reindeer', COMMAND: 'e25', SCOUTS: 'rq24', RELAYS: 'tinsel', RESCUE: 'hh28', FUEL: 'basefuel', BORDERS: 'borders' };
const CAMS = ['FREE', 'ORBIT', 'FOLLOW', 'REFUEL', 'CINEMATIC'], SPEEDS = [1, 10, 100, 1000, 10000];
const KINDS = { SLEIGH: 'jet', MISTLETOE: 'tanker', POLARIS: 'e25', SNOWGLOBE: 'rq24', TINSEL: 'tinsel', GUARDIAN: 'hh28' };

// "SLEIGH 214" -> { kind: 'jet', n: 214 }; "FOB-GRL-1" or "NPHQ" -> { kind: 'base', code }; anything else is a town
export function parseTarget(s) {
  const m = s.match(/^(SLEIGH|MISTLETOE|POLARIS|SNOWGLOBE|TINSEL|GUARDIAN)[ -]*(\d+)$/);
  if (m) return { kind: KINDS[m[1]], n: Number(m[2]), text: s };
  if (/^(NPHQ|FOB-[A-Z]{2,4}-\d+)$/.test(s)) return { kind: 'base', code: s, text: s };
  return { kind: 'town', text: s };
}
export function parse(line) {
  const s = line.trim().toUpperCase().replace(/\s+/g, ' ').replace(/^C:\\[A-Z\\]*> ?/, '');
  if (!s) return { cmd: 'NOP' };
  const [w, ...r] = s.split(' '), rest = r.join(' ');
  const need = (what) => ({ error: `${w}: missing ${what}` });
  switch (w) {
    case 'HELP': case '?': return { cmd: 'HELP' };
    case 'GOTO': case 'STATUS': case 'FIND': return rest ? { cmd: w === 'FIND' ? 'GOTO' : w, target: parseTarget(rest) } : need('call sign, base or town');
    case 'TIME': {
      if (!rest) return { cmd: 'TIME' };
      const m = rest.match(/^(?:(2[3-6])(?: DEC)? )?(\d{1,2}):?(\d{2})Z?$/) || rest.match(/^()(\d{1,2})Z$/);
      if (!m || +m[2] > 23 || +(m[3] || 0) > 59) return { error: 'Invalid time. Try TIME 23:00Z or TIME 25 03:30' };
      return { cmd: 'TIME', day: m[1] ? +m[1] : null, min: +m[2] * 60 + +(m[3] || 0) };
    }
    case 'PLAY': case 'PAUSE': case 'STORMS': case 'ORDERS': case 'CANCEL': case 'LAYERS': case 'EXPORT': case 'SOUND': case 'REBOOT': case 'CLS': case 'DIR': case 'VER': case 'DATE': return { cmd: w };
    case 'SPEED': { const n = Number(rest.replace(/[X,]/g, '')); return SPEEDS.includes(n) ? { cmd: 'SPEED', n } : { error: `SPEED is one of ${SPEEDS.join(', ')}` }; }
    case 'TRACK': return rest ? { cmd: 'TRACK', town: rest } : need('town');
    case 'SHOW': case 'HIDE': return !rest ? need('layer') : LAYERS[rest] ? { cmd: 'LAYER', name: LAYERS[rest], on: w === 'SHOW' } : { error: `No layer ${rest}. Type LAYERS` };
    case 'CAM': case 'CAMERA': return CAMS.includes(rest) ? { cmd: 'CAM', mode: rest.toLowerCase() } : { error: `CAM is one of ${CAMS.join(', ')}` };
    case 'CLOSE': case 'STORM': {
      const m = rest.match(/^(\S+)(?: (\d+(?:\.\d+)?)(?: ?H(?:OURS?)?)?)?$/), t = m && parseTarget(m[1]);
      if (!t || t.kind !== 'base') return need('base, as in CLOSE FOB-MEX-1 6');
      const hours = m[2] ? Number(m[2]) : 6;
      return hours > 0 && hours <= 24 ? { cmd: 'ORDER', type: w.toLowerCase(), base: t.code, hours } : { error: 'Hours must be between 0 and 24' };
    }
    case 'RECALL': { const t = parseTarget(rest); return t.kind === 'jet' ? { cmd: 'RECALL', n: t.n } : need('jet, as in RECALL SLEIGH 214'); }
    case 'MONITOR': case 'MODE': return ['EGA', 'COLOR', 'COLOUR', 'GREEN', 'AMBER'].includes(rest) ? { cmd: 'MONITOR', name: /^COL/.test(rest) ? 'ega' : rest.toLowerCase() } : { error: 'MONITOR is EGA, GREEN or AMBER' };
    case 'PAGE': { const n = Number(rest); return n >= 1 && n <= 10 && Number.isInteger(n) ? { cmd: 'PAGE', n } : { error: 'PAGE is 1 to 10' }; }
    case 'FORMAT': return { say: ['Permission denied. The naughty list is on that disk.'] };
    default: return { error: 'Bad command or file name. Type HELP' };
  }
}
// returns the lines to print; api methods may be async and return a string, lines or nothing
export async function run(line, api) {
  const c = parse(line);
  if (c.error) return [c.error];
  if (c.say) return c.say;
  const out = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
  switch (c.cmd) {
    case 'NOP': return null;
    case 'HELP': return HELP.map(([a, b]) => `${a.padEnd(19)}${b}`);
    case 'LAYERS': return ['Layers for SHOW and HIDE:', Object.keys(LAYERS).join(' ')];
    default: {
      const f = api[c.cmd.toLowerCase()];
      return f ? out(await f(c)) : ['Not available here'];
    }
  }
}
