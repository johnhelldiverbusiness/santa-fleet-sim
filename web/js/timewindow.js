// Delivery-window math in minutes after the scenario's time base (date_local 00:00 UTC).
// Offsets are minutes east of UTC (Kiritimati +840, Pago Pago -660).

export function hhmmToMin(s) {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

// UTC window for a zone with a fixed offset over the night.
export function windowUtc(offsetMin, localStartMin, localEndMin) {
  const endLocal = localEndMin + (localEndMin <= localStartMin ? 1440 : 0);
  return { start: localStartMin - offsetMin, end: endLocal - offsetMin };
}

// Is the zone's window open at sim time t (minutes after time base)?
export function isOpen(t, start, end) {
  return t >= start && t < end;
}

// Local wall-clock time at sim time t for an offset, as "HH:MM" plus day shift.
export function localClock(t, offsetMin) {
  const m = t + offsetMin;
  const day = Math.floor(m / 1440);
  const mm = ((m % 1440) + 1440) % 1440;
  const hh = String(Math.floor(mm / 60)).padStart(2, '0');
  const mi = String(mm % 60).padStart(2, '0');
  return { text: `${hh}:${mi}`, day };
}

export function fmtOffset(offsetMin) {
  const sign = offsetMin >= 0 ? '+' : '−';
  const a = Math.abs(offsetMin);
  const h = Math.floor(a / 60), m = a % 60;
  return `UTC${sign}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`;
}

// Midnight-band intensity (0..1) for a zone at sim time t. Mirrors the globe shader.
export function bandIntensity(t, offsetMin, halfWidthMin) {
  const lm = (((t + offsetMin) % 1440) + 1440) % 1440;
  const d = Math.min(lm, 1440 - lm);
  const x = Math.max(0, Math.min(1, d / halfWidthMin));
  return 1 - x * x * (3 - 2 * x); // 1 - smoothstep(0, half, d)
}

// Christmas in real time: the moment on the scenario's night that matches the real clock, or null outside it. The month,
// day and UTC time are kept and the year is the scenario's, so it works every Christmas. It covers the timeline (t0 to
// t1, ms) and all of 24 and 25 December where the viewer is. localDay: "12-24" for the viewer.
export function realTime(nowMs, timeBaseMs, t0, t1, localDay) {
  const d = new Date(nowMs);
  const ms = Date.UTC(new Date(timeBaseMs).getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds());
  return (ms >= t0 && ms <= t1) || localDay === '12-24' || localDay === '12-25' ? ms : null;
}
