// The console printer: every line of the feed goes to paper as it happens. TEAR OFF saves the sheet as a text file and
// starts a new one.
import { zulu } from './feed.js';
export const line = (base, e) => `${zulu(base, e.t).padEnd(15)}${({ caution: 'CTN', warning: 'WRN' })[e.level] || '   '} ${e.text.replace(/[–−]/g, '-').replace(/°/g, '')}`;
export const sheet = (base, feed, from, to) => feed.filter((e) => e.t > from && e.t <= to).map((e) => line(base, e));
export const file = (base, lines, n, from, to) => ['TOP SECRET NOFORN', `NORAD CMC  CONSOLE LOG  SHEET ${n}`, `${Number.isFinite(from) ? zulu(base, from) : 'START'} TO ${zulu(base, to)}`, '', ...lines, '', 'END OF SHEET', ''].join('\r\n');
