// Call signs, bases, sectors and tracks are links wherever they are printed. The text itself is not touched: the word
// under the pointer is looked up when it is pointed at or clicked.
const RX = /\b(?:(SLEIGH|MISTLETOE|POLARIS|SNOWGLOBE|TINSEL|GUARDIAN|HUNTER|SECTOR) (\d{1,4})|(NPHQ|(?:FOB-)?[A-Z]{3}-\d{1,2})|TRACK ([A-Z]+-\d{1,3}))\b/gi;
const KIND = { SLEIGH: 'jet', MISTLETOE: 'tanker', POLARIS: 'e25', SNOWGLOBE: 'rq24', TINSEL: 'tinsel', GUARDIAN: 'hh28', HUNTER: 'hunter', SECTOR: 'sector' };
// the reference at character i of a text, or null: { kind, n | code | name, text, start, end }
export function refAt(text, i, known = () => true) {
  RX.lastIndex = 0;
  for (let m; (m = RX.exec(text));) {
    const start = m.index, end = start + m[0].length; if (i < start) return null; if (i >= end) continue;
    const r = { text: m[0].toUpperCase(), start, end };
    if (m[1]) { const k = KIND[m[1].toUpperCase()], n = Number(m[2]); Object.assign(r, k === 'jet' && n < 100 ? { kind: 'reindeer' } : { kind: k, n }); }
    else if (m[3]) { const c = m[3].toUpperCase(); Object.assign(r, { kind: 'base', code: c === 'NPHQ' || c.startsWith('FOB-') ? c : `FOB-${c}` }); if (!known(r.code)) return null; }
    else Object.assign(r, { kind: 'track', name: m[4].toUpperCase() });
    return r;
  }
  return null;
}
const OUT = 'input, select, textarea, button, canvas, svg, #boot, #auth, #brief, #standdown, #fkeys, #feed header';
export function initLinks({ known, open }) {
  const find = (e) => {
    if (!e.target?.closest || e.target.closest(OUT)) return null;
    const r = document.caretRangeFromPoint?.(e.clientX, e.clientY), n = r?.startContainer; if (n?.nodeType !== 3) return null;
    for (const i of [r.startOffset, r.startOffset - 1]) { // the caret goes to the nearest gap between letters
      const ref = i >= 0 && refAt(n.data, i, known); if (!ref) continue;
      const range = document.createRange(); range.setStart(n, ref.start); range.setEnd(n, ref.end);
      if ([...range.getClientRects()].some((b) => e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom)) return { ref, range };
    }
    return null;
  };
  const mark = (hit) => { document.body.classList.toggle('on-ref', !!hit); if (globalThis.CSS?.highlights) { if (hit) CSS.highlights.set('ref', new Highlight(hit.range)); else CSS.highlights.delete('ref'); } };
  let last = null, asked = false;
  addEventListener('pointermove', (e) => { last = e; if (asked) return; asked = true; requestAnimationFrame(() => { asked = false; mark(last.pointerType === 'mouse' && !last.buttons ? find(last) : null); }); });
  addEventListener('click', (e) => { if (!e.isTrusted || getSelection().toString()) return; const hit = find(e); if (!hit) return; e.preventDefault(); e.stopPropagation(); mark(null); open(hit.ref); }, true);
}
