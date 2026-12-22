// The DOS prompt at the bottom of the screen: typing, history, the output window. The commands are in commands.js.
import { run } from './commands.js';

export function createConsole(api) {
  const $ = (id) => document.getElementById(id), box = $('console'), out = $('con-out'), input = $('cmd-in'), past = [];
  let k = 0, lines = [], timer = null;
  const show = () => { out.textContent = lines.join('\n'); box.hidden = !lines.length; box.scrollTop = box.scrollHeight; };
  const print = (x) => { lines.push(...(Array.isArray(x) ? x : [x])); lines = lines.slice(-200); show(); };
  const close = () => { clearTimeout(timer); box.hidden = true; };
  const cls = () => { lines = []; show(); };
  async function exec(line) {
    clearTimeout(timer);
    if (box.hidden) lines = []; // a closed window starts afresh
    print(`C:\\NIGHT>${line.toUpperCase()}`);
    let r; try { r = await run(line, { cls, ...api }); } catch (e) { r = [`Error: ${e.message}`]; }
    if (r === null) { close(); return; }
    if (/^\s*cls\s*$/i.test(line)) return;
    print(r);
    box.style.height = `${(r.length + 1) * 14 + 1}px`; // this answer; earlier ones are a scroll away
    box.scrollTop = box.scrollHeight;
    if (r.length <= 2) timer = setTimeout(close, 6000); // short answers tidy themselves away
  }
  $('cmdline').addEventListener('submit', (e) => { e.preventDefault(); const l = input.value; input.value = ''; if (l.trim()) { past.push(l); k = past.length; } exec(l); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); k = Math.max(0, Math.min(past.length, k + (e.key === 'ArrowUp' ? -1 : 1))); input.value = past[k] || ''; }
    if (e.key === 'Escape') { input.value = ''; close(); input.blur(); }
  });
  box.addEventListener('click', () => { if (!getSelection().toString()) close(); });
  return { print, exec, close, focus: () => input.focus() };
}
