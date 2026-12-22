// The look: military (grey, color only as a status; the default) or color (the full EGA picture). Chosen in SETUP or with
// STYLE COLOR / STYLE MILITARY; it is read once when the page loads, so changing it reloads the page.
const q = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('style');
if (q === 'color' || q === 'military') { try { localStorage.setItem('osn.style', q); } catch { /* storage blocked */ } }
let saved = q; try { saved ??= typeof localStorage === 'undefined' ? null : localStorage.getItem('osn.style'); } catch { /* storage blocked */ }
export const COLOR = saved === 'color';
export function setStyle(name) {
  localStorage.setItem('osn.style', name);
  const u = new URL(location.href); u.searchParams.delete('style'); u.searchParams.delete('boot');
  sessionStorage.setItem('osn.skip', '1'); // no logon again just for a new look
  if (u.href === location.href) location.reload(); else location.replace(u);
}
