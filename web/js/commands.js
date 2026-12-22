// The command line. parse() turns a line into { cmd, ... } or { error }; run() carries it out through `api`, so the
// page and the tests share the same commands. Only things the simulation or the page can really do are here.
export const HELP = [
  ['GOTO SLEIGH 214', 'fly to an aircraft, base or town'], ['STATUS FOB-GRL-1', 'details of an aircraft or base'],
  ['TIME 23:00Z', 'set the clock (add 24 or 25 for the day)'], ['PLAY / PAUSE', 'run or stop the clock'], ['LIVE', 'follow the real clock (24 and 25 December)'], ['SPEED 1000', '1, 10, 100, 1000 or 10000 times'],
  ['TRACK LISBON', 'delivery time at a town'], ['SHOW / HIDE JETS', 'map layers (LAYERS lists them)'], ['CAM ORBIT', 'FREE, ORBIT, FOLLOW, REFUEL or AUTO'],
  ['CLOSE FOB-MEX-1 6', 'order: close a base for 6 hours'], ['STORM FOB-MEX-1 6', 'order: close it for weather'], ['RECALL SLEIGH 214', 'order: send a jet home'],
  ['ORDERS / CANCEL', 'list orders / cancel the last'], ['STORMS', 'closures tonight'], ['MONITOR GREEN', 'WHITE, GREEN or AMBER'], ['STYLE COLOR', 'MILITARY or COLOR'], ['PAGE 3', 'same as the function keys'], ['HELP 4', 'notes on screen 4'],
  ['NIGHT NEW', 'draw another night. NIGHT 214 plays number 214'], ['WEATHER', 'real storms and weather (key W)'], ['FORECAST / CEILING', 'weather brief / every base green, yellow or red'], ['WINDS', 'wind barbs at 24 km, on or off'], ['AIR', 'real air traffic (key A)'], ['WINDOWS', 'put all windows back'],
  ['HOME LISBON', 'set home: countdown, alert. HOME OFF clears'], ['REPLAY', 'the night in 60 seconds'], ['REPORT / MAP', 'morning report / after action map'], ['SHEET SLEIGH 214', 'one jet: fuel, speed, level, next stop, crew'], ['RADAR THULE', 'what one real radar site can see'], ['CALL FOB-RUS-2', 'telephone a base'], ['LOG / TEAR', 'console printer / save the sheet and start a new one'], ['POLAR', 'war room map from above the pole, on or off'], ['ROOM', 'room sound, on or off'], ['WALL', 'rotating wall display, any key ends'], ['RADIO', 'alerts read aloud, on or off'], ['TELETYPE', 'urgent messages print on the globe, on or off'], ['BRIEF', 'what changed since your last watch'], ['OFF', 'switch the terminal off'],
  ['BOARD / TRAFFIC', 'war room board / message traffic (keys B, M)'], ['ACK', 'acknowledge the latest alert'], ['AUTHORIZE', 'launch authorization'],
  ['EXPORT, SOUND, REBOOT, CLS', ''],
];
// HELP n: the notes that belong to a screen
export const NOTES = {
  2: ['Counts at the time shown.'], 4: ['Current layers. Fleet sized from tonight.'], 5: ['Click a line: go there. Orders replan the rest of the night.'], 6: ['Special fuel: SR-72S. Jet fuel: all others.'],
  7: ['Toggle a layer: the night is rerun.'], 1: ['Zoom in for weather and borders. Click any call sign.'], 8: ['Town, or 51.5, -0.1. SET HOME: countdown and alert.'], 9: ['Tonight against hand figures.'], 10: ['Visit share scales every country.'],
  11: ['Clocks: mission time. RELAY NET and HF: real space weather.', 'LERTCON 5 normal, 4 forecast, 3 closure or gap, 2 crew down, 1 missed.', 'Arch jet. Arch and bar tanker. Box base. X closed. Cross rescue. V fighters.', 'Dots civil traffic. Hatch rain, yellow heavy.', 'FUEL % of start. Click to zoom.'],
  19: ['Real forecast. Limits: gust 50 KT, vis 400 M, thunderstorm, heavy snow.'], 20: ['RED: fog, under 1.6 KM or below limits.', 'YELLOW: under 1,000 FT or 5 KM, or gusts of 35 KT.', 'Ceiling estimated from temperature and dew point.'],
  16: ['Fuel is worked back from the plan.'], 17: ['Range: radio horizon for the height of the target.'], 18: ['TEAR OFF saves a text file.'], 12: ['O immediate, P priority, R routine.'], 13: ['Real reports, real time. Yellow: below limits.', 'Limits: gust 50 KT, vis 400 M, thunderstorm, heavy snow.', 'NASA, NOAA, NWS, GDACS, Open-Meteo (CC BY 4.0).'], 14: ['Real aircraft. OpenSky Network. Click: go there.'], 15: ['Interim until the last delivery.'],
};
export const LAYERS = { LIGHTS: 'lights', BAND: 'band', WINDOW: 'window', HEAT: 'heat', ROUTES: 'routes', JETS: 'jets', TANKERS: 'tankers', BASES: 'bases', SLEIGH: 'reindeer', COMMAND: 'e25', SCOUTS: 'rq24', RELAYS: 'tinsel', RESCUE: 'hh28', FUEL: 'basefuel', BORDERS: 'borders', TRAFFIC: 'airtraffic', RAIN: 'rain', HAZARDS: 'hazards', AURORA: 'aurora', WINDS: 'winds' };
const CAMS = ['FREE', 'ORBIT', 'FOLLOW', 'REFUEL', 'AUTO'], SPEEDS = [1, 10, 100, 1000, 10000];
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
    case 'HELP': case '?': { const n = Number(rest); return !rest ? { cmd: 'HELP' } : NOTES[n] ? { cmd: 'HELP', n } : { error: `NO NOTES FOR ${rest}. SCREENS WITH NOTES: ${Object.keys(NOTES).join(' ')}` }; }
    case 'GOTO': case 'STATUS': case 'FIND': return rest ? { cmd: w === 'FIND' ? 'GOTO' : w, target: parseTarget(rest) } : need('call sign, base or town');
    case 'TIME': {
      if (!rest) return { cmd: 'TIME' };
      const m = rest.match(/^(?:(2[3-6])(?: DEC)? )?(\d{1,2}):?(\d{2})Z?$/) || rest.match(/^()(\d{1,2})Z$/);
      if (!m || +m[2] > 23 || +(m[3] || 0) > 59) return { error: 'INVALID TIME. TIME 23:00Z' };
      return { cmd: 'TIME', day: m[1] ? +m[1] : null, min: +m[2] * 60 + +(m[3] || 0) };
    }
    case 'SHEET': { const t = rest ? parseTarget(/^\d+$/.test(rest) ? `SLEIGH ${rest}` : rest) : null; return !t ? { cmd: 'SHEET' } : t.kind === 'jet' ? { cmd: 'SHEET', n: t.n } : { error: 'SHEET SLEIGH 214' }; }
    case 'CALL': { const t = rest && parseTarget(rest === 'NPHQ' || rest.startsWith('FOB-') ? rest : `FOB-${rest}`); return t && t.kind === 'base' ? { cmd: 'CALL', base: t.code } : { error: 'CALL FOB-RUS-2' }; }
    case 'FORECAST': case 'CEILING': case 'WINDS': return { cmd: w };
    case 'RADAR': return { cmd: 'RADAR', site: rest };
    case 'LOG': case 'TEAR': case 'POLAR': case 'MAP': case 'ROOM': case 'LIVE': case 'PLAY': case 'PAUSE': case 'STORMS': case 'ORDERS': case 'CANCEL': case 'LAYERS': case 'EXPORT': case 'SOUND': case 'REBOOT': case 'CLS': case 'DIR': case 'VER': case 'DATE': case 'BOARD': case 'TRAFFIC': case 'ACK': case 'AUTHORIZE': case 'OFF': case 'BRIEF': case 'TELETYPE': case 'REPLAY': case 'REPORT': case 'WALL': case 'RADIO': case 'WEATHER': case 'AIR': case 'WINDOWS': return { cmd: w };
    case 'SPEED': { const n = Number(rest.replace(/[X,]/g, '')); return SPEEDS.includes(n) ? { cmd: 'SPEED', n } : { error: `SPEED is one of ${SPEEDS.join(', ')}` }; }
    case 'NIGHT': { const n = Number(rest); return !rest ? { cmd: 'NIGHT', n: null } : rest === 'NEW' ? { cmd: 'NIGHT', n: 0 } : Number.isInteger(n) && n > 0 && n < 1e6 ? { cmd: 'NIGHT', n } : { error: 'NIGHT NEW, or NIGHT and a number' }; }
    case 'HOME': return { cmd: 'HOME', town: rest };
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
    case 'MONITOR': case 'MODE': return ['WHITE', 'GREY', 'GRAY', 'EGA', 'GREEN', 'AMBER'].includes(rest) ? { cmd: 'MONITOR', name: /^(WHITE|GR[EA]Y|EGA)$/.test(rest) ? 'ega' : rest.toLowerCase() } : { error: 'MONITOR IS WHITE, GREEN OR AMBER' };
    case 'STYLE': return ['MILITARY', 'COLOR', 'COLOUR'].includes(rest) ? { cmd: 'STYLE', name: rest === 'MILITARY' ? 'military' : 'color' } : { error: 'STYLE IS MILITARY OR COLOR' };
    case 'PAGE': { const n = Number(rest); return n >= 1 && n <= 20 && Number.isInteger(n) ? { cmd: 'PAGE', n } : { error: 'PAGE is 1 to 20' }; }
    default: return { error: 'COMMAND NOT RECOGNIZED. TYPE HELP' };
  }
}
// returns the lines to print; api methods may be async and return a string, lines or nothing
export async function run(line, api) {
  const c = parse(line);
  if (c.error) return [c.error];
  const out = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
  switch (c.cmd) {
    case 'NOP': return null;
    case 'HELP': return c.n ? NOTES[c.n] : HELP.map(([a, b]) => `${a.padEnd(19)}${b}`);
    case 'LAYERS': return ['Layers for SHOW and HIDE:', Object.keys(LAYERS).join(' ')];
    default: {
      const f = api[c.cmd.toLowerCase()];
      return f ? out(await f(c)) : ['Not available here'];
    }
  }
}
