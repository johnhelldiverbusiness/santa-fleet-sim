// The teletype: urgent messages come off it line by line, with a bell and the chatter of the head if the speaker is on.
export const COLS = 42;
const LINE_MS = 150, LEAVE_MS = 20000, QUEUE = 3, KEEP = 60;
export function createTeletype({ box, out, sound, calm }) {
  let on = true, queue = [], busy = false, away = false, lines = [], leave = null;
  const show = () => { out.textContent = lines.join('\n'); out.scrollTop = out.scrollHeight; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function run() {
    busy = true; away = false; clearTimeout(leave); box.hidden = false;
    while (queue.length && on && !away) {
      const m = queue.shift(); sound.bell(); if (!calm()) await wait(500);
      for (const l of [...m, '']) { lines.push(l); lines = lines.slice(-KEEP); show(); if (!calm() && !away) { if (l) sound.head(); await wait(LINE_MS); } }
    }
    busy = false; leave = setTimeout(() => { box.hidden = true; }, LEAVE_MS);
  }
  return {
    get on() { return on; },
    set(v) { on = v; if (!v) { queue = []; box.hidden = true; } },
    dismiss() { queue = []; away = true; box.hidden = true; }, // until the next message
    // when messages come faster than it prints, the oldest waiting ones are left to the Messages screen
    print(m) { if (!on) return; queue.push(m); queue = queue.slice(-QUEUE); if (!busy) run(); else if (away) { away = false; box.hidden = false; } },
  };
}
