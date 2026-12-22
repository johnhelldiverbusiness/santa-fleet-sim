// The real world without serve.py: on a plain web host the browser asks the services itself. Same answers in the same
// shape as serve.py gives. Real air traffic and hazard areas are missing: their services do not answer to other web pages.
const NOW = ['temperature_2m', 'dew_point_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'weather_code', 'visibility', 'cloud_cover_low', 'cloud_cover_mid'], KT = 1.943844;
const get = async (url, ms = 20000) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`${r.status}`); return r; };
const json = async (url, ms) => (await get(url, ms)).json(), secs = () => Math.floor(Date.now() / 1000), maybe = (p) => p.catch(() => null);

export function wmoOf(symbol) {
  const s = symbol || ''; if (s.includes('thunder')) return 95;
  const level = s.includes('light') ? 0 : s.includes('heavy') ? 4 : 2, snow = /snow|sleet/.test(s);
  if (s.includes('showers')) return snow ? 85 : 80; if (snow) return 71 + level; if (s.includes('rain')) return 61 + level;
  return [['fog', 45], ['partlycloudy', 2], ['cloudy', 3], ['fair', 1]].find(([k]) => s.startsWith(k))?.[1] ?? 0;
}
// MET Norway's forecast in Open-Meteo's shape (see met_hours in serve.py)
export function metHours(d, start, end) {
  const out = Object.fromEntries(['time', ...NOW, 'snowfall'].map((k) => [k, []])), L = d.properties.timeseries, r1 = (v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v ?? null);
  L.forEach((x, i) => {
    const t = Date.parse(x.time), n = i + 1 < L.length ? Math.round((Date.parse(L[i + 1].time) - t) / 36e5) : 1, now = x.data.instant.details, one = x.data.next_1_hours, ahead = one || x.data.next_6_hours || {};
    const symbol = ahead.summary?.symbol_code || '', mm = (ahead.details?.precipitation_amount || 0) / (one ? 1 : 6), kt = now.wind_speed * KT, foggy = symbol.startsWith('fog') || (now.fog_area_fraction || 0) >= 50;
    const row = [now.air_temperature, now.dew_point_temperature, kt, now.wind_from_direction ?? 0, now.wind_speed_of_gust != null ? now.wind_speed_of_gust * KT : kt * 1.5, foggy ? 45 : wmoOf(symbol), foggy ? 800 : null, now.cloud_area_fraction_low, now.cloud_area_fraction_medium, symbol.includes('snow') ? 0.7 * mm : 0];
    for (let h = 0; h < Math.max(1, Math.min(n, 6)); h++) { const s = new Date(t + h * 36e5).toISOString().slice(0, 16); if (s.slice(0, 10) < start || s.slice(0, 10) > end) continue; out.time.push(s); [...NOW, 'snowfall'].forEach((k, j) => out[k].push(r1(row[j]))); }
  });
  return out;
}
export function atHour(h, now = Date.now()) {
  if (!h.time.length) throw new Error('no hours'); let k = 0; h.time.forEach((s, i) => { if (Math.abs(Date.parse(`${s}Z`) - now) < Math.abs(Date.parse(`${h.time[k]}Z`) - now)) k = i; });
  return Object.fromEntries(Object.entries(h).map(([f, v]) => [f, v[k]]));
}
async function met(lats, lons, start, end) {
  const out = []; for (let i = 0; i < lats.length; i += 8) out.push(...await Promise.all(lats.slice(i, i + 8).map(async (lat, j) => { const hourly = metHours(await json(`https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${lat}&lon=${lons[i + j]}`, 6000), start, end); return { now: atHour(hourly), hourly }; })));
  return out;
}
const KEY = 'osn.weather', copy = (id) => { try { const c = JSON.parse(localStorage.getItem(KEY)); return c?.id === id && secs() - c.body.as_of < 4 * 86400 ? c.body : null; } catch { return null; } };
// Open-Meteo; then this browser's own copy under 3 hours old; then MET Norway; then an older copy
async function weather(q, keep = true) {
  const p = new URLSearchParams(q), lat = p.get('lat'), lon = p.get('lon'), start = p.get('start'), end = p.get('end'), id = [lat, lon, start, end].join('|');
  try {
    const d = await json(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&wind_speed_unit=kn&timezone=GMT&current=${NOW}&hourly=${[...NOW, 'snowfall']}&start_date=${start}&end_date=${end}`, 7000);
    const body = { as_of: secs(), source: 'OPEN-METEO', places: (Array.isArray(d) ? d : [d]).map((x) => ({ now: x.current, hourly: x.hourly })) };
    if (keep) try { localStorage.setItem(KEY, JSON.stringify({ id, body })); } catch { /* storage full or blocked */ }
    return body;
  } catch { /* the next source */ }
  const old = keep ? copy(id) : null;
  if (!old || secs() - old.as_of > 3 * 3600) try { return { as_of: secs(), source: 'MET NORWAY', places: await met(lat.split(','), lon.split(','), start, end) }; } catch { /* the old copy */ }
  if (!old) throw new Error('NO ANSWER'); return { ...old, saved: true, places: old.places.map((x) => ({ ...x, now: atHour(x.hourly) })) };
}
const SWPC = 'https://services.swpc.noaa.gov';
const SOURCES = {
  weather, spot: (q) => weather(q, false),
  async space() {
    const [kp, a, s] = await Promise.all([json(`${SWPC}/products/noaa-planetary-k-index.json`), maybe(json(`${SWPC}/json/ovation_aurora_latest.json`)), maybe(json(`${SWPC}/products/noaa-scales.json`))]);
    return { as_of: secs(), kp: kp.filter((x) => !Array.isArray(x)).slice(-8).map((x) => [x.time_tag, x.Kp]), aurora: a && a.coordinates.filter((c) => c[2] >= 5 && c[0] % 2 === 0 && c[1] % 2 === 0), scales: s?.['0'] ? Object.fromEntries(['R', 'S', 'G'].map((k) => [k, Number(s['0'][k]?.Scale) || 0])) : null };
  },
  async rain() {
    for (let back = 6; back < 25; back++) {
      const t = (Math.floor(secs() / 1800) - back) * 1800, q = new URLSearchParams({ SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.3.0', LAYERS: 'IMERG_Precipitation_Rate_30min', CRS: 'EPSG:4326', BBOX: '-90,-180,90,180', WIDTH: 720, HEIGHT: 360, FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: new Date(t * 1000).toISOString().replace('.000', '') });
      const b = new Uint8Array(await (await get(`https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?${q}`)).arrayBuffer()); if (b[1] !== 80 || b[2] !== 78 || b.length <= 8000) continue; // not a picture, or an empty one
      let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return { as_of: t, png: btoa(s) };
    }
    throw new Error('NO ANSWER');
  },
  async alerts() {
    const [d, n] = await Promise.all([json('https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP'), maybe(json('https://api.weather.gov/alerts/active?status=actual&severity=Extreme,Severe'))]), us = n && {}; for (const x of n?.features || []) us[x.properties.event] = (us[x.properties.event] || 0) + 1;
    return { as_of: secs(), us, alerts: d.features.filter((x) => ['TC', 'VO', 'FL', 'EQ'].includes(x.properties.eventtype) && x.geometry.type === 'Point').map(({ properties: p, geometry: g }) => ({ type: p.eventtype, name: p.eventname || p.name, where: p.country, level: p.alertlevel, lat: g.coordinates[1], lon: g.coordinates[0], text: p.severitydata?.severitytext, to: p.todate })) };
  },
};
export async function direct(name, query) { const f = SOURCES[name]; if (!f) throw new Error('NOT AVAILABLE ONLINE'); return f(query.replace(/^\?/, '')); }
