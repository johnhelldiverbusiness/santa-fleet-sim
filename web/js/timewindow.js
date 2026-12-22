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
