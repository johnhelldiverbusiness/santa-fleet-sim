// Drives headless Chrome over the DevTools protocol: loads the app at a set time, clicks a visible jet,
// and prints the info box text plus any page errors. Usage: node tests/browser/click_jet.mjs [url]
import { spawn } from 'node:child_process';
const url = process.argv[2] || 'http://127.0.0.1:8765/web/?t=2026-12-24T23:30Z&play=0&lat=35&lon=10';
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1440,900',
  '--remote-debugging-port=9333', `--user-data-dir=${process.env.TMPDIR || '/tmp'}/santa-cdp`, 'about:blank']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 50; i++) {
  try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); break; } catch { await sleep(200); }
}
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg.result); pending.delete(msg.id); }
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || 'exception');
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
for (let i = 0; i < 180; i++) { await sleep(500); if (await evalJS('!!(window.__santa && window.__santa.fleetLayer && window.__santa.breakdown && !document.getElementById("loading"))')) break; }
await sleep(1500);
console.log('right now:', await evalJS(`['d-homes','d-jets','d-jets-sub','d-tankers','d-tankers-sub','d-fuel'].map(i => i + '=' + document.getElementById(i).textContent).join(' | ')`));
// find a visible jet, tanker and base on screen, click each, print the info box
for (const kind of ['jets', 'tankers', 'bases']) {
  const pt = await evalJS(`(() => {
    const s = window.__santa, F = s.fleetLayer, cam = s.globe.camera, cv = s.globe.renderer.domElement, r = cv.getBoundingClientRect();
    const dir = cam.position.clone().normalize(), arr = F['${kind}'], pos = F.positions['${kind}'];
    for (let k = 0; k < arr.length; k++) {
      const v = cam.position.clone().set(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
      if (v.lengthSq() < 0.5 || v.clone().normalize().dot(dir) < 0.5) continue;
      v.project(cam);
      const pt = { k, x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
      if (pt.x < 260 || pt.y < 300 || pt.y > r.bottom - 120) continue; // clear of the overlays
      const hit = F.pick(pt.x, pt.y);
      if (hit && hit.obj === arr[k]) return pt;
    }
    return null;
  })()`);
  console.log(kind, 'target', pt);
  if (!pt) continue;
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await sleep(500);
  console.log('  info box:', (await evalJS('document.getElementById("cell-info").innerText')).replace(/\n/g, ' / '));
}
console.log('checks:', await evalJS(`[...document.querySelectorAll('#checks .check')].map(c => c.className.replace('check ','') + ': ' + c.innerText.slice(0,150)).join('\\n')`));
console.log('breakdown:', await evalJS(`document.getElementById('bd-table').innerText.slice(0,900)`));
console.log('page errors:', errors.length ? errors : 'none');
ws.close(); chrome.kill();
