// Loading files. A small local server can drop a connection when many files are asked for at once, so a load that fails
// on the way is tried again, a little later each time. A missing file (404) is an answer and is not retried.
const WAITS = [150, 400, 1000];
async function retry(f) {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) { if (!(e instanceof TypeError) || i >= WAITS.length) throw e; await new Promise((r) => setTimeout(r, WAITS[i])); }
  }
}
const ok = (r) => { if (!r.ok) throw new Error(`${r.url}: ${r.status}`); return r; };
export const getHead = (url, opts) => retry(() => fetch(url, { method: 'HEAD', ...opts }));
export const getText = (url, opts) => retry(async () => ok(await fetch(url, opts)).text());
export const getBuffer = (url) => retry(async () => ok(await fetch(url)).arrayBuffer());
export const getJSON = async (url) => JSON.parse(await getText(url));
