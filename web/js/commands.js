// The command line. parse() turns a line into { cmd, ... } or { error }; run() carries it out through `api`, so the
// page and the tests share the same commands. Only things the simulation or the page can really do are here.
export const HELP = [
  ['GOTO SLEIGH 214', 'fly to an aircraft, base or town'], ['STATUS FOB-GRL-1', 'details of an aircraft or base'],
  ['TIME 23:00Z', 'set the clock (add 24 or 25 for the day)'], ['PLAY / PAUSE', 'run or stop the clock'], ['LIVE', 'follow the real clock (24 and 25 December)'], ['SPEED 1000', '1, 10, 100, 1000 or 10000 times'],
  ['TRACK LISBON', 'delivery time at a town'], ['SHOW / HIDE JETS', 'map layers (LAYERS lists them)'], ['CAM ORBIT', 'FREE, ORBIT, FOLLOW or REFUEL'],
  ['CLOSE FOB-MEX-1 6', 'order: close a base for 6 hours'], ['STORM FOB-MEX-1 6', 'order: close it for weather'], ['RECALL SLEIGH 214', 'order: send a jet home'],
  ['ORDERS / CANCEL', 'list orders / cancel the last'], ['STORMS', 'closures tonight'], ['MONITOR GREEN', 'GREY, GREEN or AMBER'], ['STYLE COLOR', 'MILITARY or COLOR'], ['PAGE 3', 'same as the function keys'], ['HELP 4', 'notes on screen 4'],
  ['BOARD / TRAFFIC', 'war room board / message traffic (keys B, M)'], ['ACK', 'acknowledge the latest alert'], ['AUTHORIZE', 'launch authorization'],
  ['EXPORT, SOUND, REBOOT, CLS', ''],
];
// HELP n: the notes that belong to a screen
export const NOTES = {11: [`SLEIGHCON 5 normal. 4 storm forecast. 3 base closed, or a sector waiting for a`, `spare. 2 crew down. 1 homes missed.`, ``, `Arch: jet. Arch with a base line: tanker. Box: base. X: base closed.`, `Cross: rescue helicopter. Numbers are call signs: 214 is SLEIGH 214, M61 is`, `MISTLETOE 61. Dashed line: midnight by the sun.`, ``, `Bases: OPN open, FCS storm forecast, CLS closed. FUEL is special fuel as a`, `share of the stock at the start. ACFT is aircraft on the ground.`, ``, `Click the map to zoom, click again for the world.`], 12: [`O immediate, P priority, R routine. All times are Zulu.`, `Base closures, ejections and missed homes wait for you to acknowledge them.`], 4: [`With the current layers. Jets leave the route at bingo fuel, glide down to a`, `KC-25 at Mach 0.8 / 7,600 m, refill on the boom and climb back.`, ``, `Each fleet is sized from tonight's simulated aircraft, bases and crews, with`, `the current realism layers.`, ``, `Route length, and the fleet it would take from length and speed alone.`, ``, `Bigger clusters mean fewer release points and shorter routes, but presents`, `must glide farther.`], 5: [`Storms, jet failures, ejections and rescues in tonight's night. Click a line`, `to go to that moment.`, ``, `Give an order now and the rest of the night is planned again. What has`, `already happened stays as it was.`, ``, `Random breakdowns, ejections, storms, network outages and naughty-list`, `changes, each with a response, over many simulated nights. A night is`, `perfect if every present lands inside its home's window.`], 6: [`Fuel supply chain, bases, people, maintenance, the season timeline and the`, `cost, for tonight's simulated fleet.`], 7: [`Each layer is a toggle; the night is re-simulated in your browser when you`, `change one. Layer 1 is the route itself, measured on real population data.`, ``, `Layers added one at a time in this order, all other settings as configured.`, `Order matters: a layer added later is costed on top of the earlier ones.`], 8: [`Type your town, or a latitude and longitude such as 51.5, -0.1. The answer`, `is tonight's simulated delivery to your part of the map.`, ``, `Towns: Natural Earth, public domain.`], 9: [`Earliest zone on the left. Each zone's window opens at local 22:00.`], 10: [`Multiplies every regional and country share in scenario.json; each result is`, `capped at 100%.`]};
export const LAYERS = { LIGHTS: 'lights', BAND: 'band', WINDOW: 'window', HEAT: 'heat', ROUTES: 'routes', JETS: 'jets', TANKERS: 'tankers', BASES: 'bases', SLEIGH: 'reindeer', COMMAND: 'e25', SCOUTS: 'rq24', RELAYS: 'tinsel', RESCUE: 'hh28', FUEL: 'basefuel', BORDERS: 'borders' };
const CAMS = ['FREE', 'ORBIT', 'FOLLOW', 'REFUEL'], SPEEDS = [1, 10, 100, 1000, 10000];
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
      if (!m || +m[2] > 23 || +(m[3] || 0) > 59) return { error: 'Invalid time. Try TIME 23:00Z or TIME 25 03:30' };
      return { cmd: 'TIME', day: m[1] ? +m[1] : null, min: +m[2] * 60 + +(m[3] || 0) };
    }
    case 'LIVE': case 'PLAY': case 'PAUSE': case 'STORMS': case 'ORDERS': case 'CANCEL': case 'LAYERS': case 'EXPORT': case 'SOUND': case 'REBOOT': case 'CLS': case 'DIR': case 'VER': case 'DATE': case 'BOARD': case 'TRAFFIC': case 'ACK': case 'AUTHORIZE': return { cmd: w };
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
    case 'MONITOR': case 'MODE': return ['GREY', 'GRAY', 'EGA', 'GREEN', 'AMBER'].includes(rest) ? { cmd: 'MONITOR', name: /^(GR[EA]Y|EGA)$/.test(rest) ? 'ega' : rest.toLowerCase() } : { error: 'MONITOR IS GREY, GREEN OR AMBER' };
    case 'STYLE': return ['MILITARY', 'COLOR', 'COLOUR'].includes(rest) ? { cmd: 'STYLE', name: rest === 'MILITARY' ? 'military' : 'color' } : { error: 'STYLE IS MILITARY OR COLOR' };
    case 'PAGE': { const n = Number(rest); return n >= 1 && n <= 12 && Number.isInteger(n) ? { cmd: 'PAGE', n } : { error: 'PAGE is 1 to 12' }; }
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
