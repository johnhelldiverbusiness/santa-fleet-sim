"""Serve the project on this computer only: python serve.py [port], then open http://localhost:8765/web/

With --lan, phones and other computers on the same network can open it too (the address is printed). They can read the
page, its data and scenario.json, and nothing else in this folder. Leave it off on networks you do not trust.

Like `python -m http.server`, with three differences:
- room for 128 waiting connections instead of 5: the page asks for about 60 files at once and some were turned away;
- the browser checks for newer files every time, so it cannot mix old and new scripts after an update;
- /live/... passes on real-world data. Browsers may not read most of these services directly. Answers are kept for a
  while, so the services are asked rarely, and nothing about you or the page is sent (only the places to look up);
- the weather at the bases is fetched as soon as the server starts, then every 3 hours, and the last answer is kept in
  data/raw/live. If Open-Meteo does not answer: a copy under 3 hours old, then MET Norway, then an older copy.
"""
import base64
import json
import re
import socket
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from functools import partial
from http.client import HTTPException
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen


def fetch(url, timeout=20, agent="python-urllib"):
    with urlopen(Request(url, headers={"User-Agent": agent, "Accept": "*/*"}), timeout=timeout) as r:
        return r.read()


def get(url, **how):
    return json.loads(fetch(url, **how))


def traffic(_):
    """Every airborne aircraft OpenSky hears: [call sign, lat, lon, altitude m, speed m/s, track deg, country, time, squawk]."""
    d = get("https://opensky-network.org/api/states/all")
    ac = [[(s[1] or "").strip(), round(s[6], 3), round(s[5], 3), round(s[7] or s[13] or 0), round(s[9] or 0), round(s[10] or 0), s[2], s[3], s[14]]
          for s in d["states"] or [] if s[5] is not None and s[6] is not None and not s[8] and s[3]]
    return {"as_of": d["time"], "aircraft": ac}


def hazards(_):
    """International SIGMETs in force: storms, turbulence, icing, ash, cyclones."""
    out = []
    for s in get("https://aviationweather.gov/api/data/isigmet?format=json"):
        ring = [[round(c["lon"], 2), round(c["lat"], 2)] for c in s.get("coords") or [] if isinstance(c, dict)]
        out.append({"hazard": s.get("hazard"), "what": s.get("qualifier"), "fir": s.get("firName") or s.get("firId"), "from": s.get("validTimeFrom"), "to": s.get("validTimeTo"), "top_ft": s.get("top"), "ring": ring})
    return {"as_of": int(time.time()), "hazards": out}


def space(_):
    d = [x for x in get("https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json") if isinstance(x, dict)][-8:]
    out = {"as_of": int(time.time()), "kp": [[x["time_tag"], x["Kp"]] for x in d], "aurora": None, "scales": None}
    try:  # chance of aurora overhead, forecast for the next hour or so: every second degree, small values left out
        a = get("https://services.swpc.noaa.gov/json/ovation_aurora_latest.json")
        out["aurora"] = [c for c in a["coordinates"] if c[2] >= 5 and c[0] % 2 == 0 and c[1] % 2 == 0]
    except (OSError, ValueError, KeyError) as e:
        print(f"live space, aurora: {e!r}", flush=True)
    try:  # NOAA scales now: R radio blackout, S radiation storm, G geomagnetic storm
        s = get("https://services.swpc.noaa.gov/products/noaa-scales.json")["0"]
        out["scales"] = {k: int(s[k]["Scale"] or 0) for k in "RSG"}
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f"live space, scales: {e!r}", flush=True)
    return out


def rain(_):
    """Rain and snow over the whole world from satellites (NASA IMERG, about 4 to 6 hours old): a small PNG."""
    now = time.time()
    for back in range(6, 25):  # the newest half hour that has a picture
        t = (now // 1800 - back) * 1800
        png = fetch("https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?" + urlencode({
            "SERVICE": "WMS", "REQUEST": "GetMap", "VERSION": "1.3.0", "LAYERS": "IMERG_Precipitation_Rate_30min", "CRS": "EPSG:4326", "BBOX": "-90,-180,90,180",
            "WIDTH": 720, "HEIGHT": 360, "FORMAT": "image/png", "TRANSPARENT": "TRUE", "TIME": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))}))
        if png[:4] == b"\x89PNG" and len(png) > 8000:
            return {"as_of": int(t), "png": base64.b64encode(png).decode()}
    raise OSError("no rain picture")


def alerts(_):
    """Cyclones, volcanoes, floods and earthquakes worldwide (GDACS), and counts of severe warnings in the US (NWS)."""
    out, us = [], {}
    for x in get("https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP")["features"]:
        p = x["properties"]
        if p.get("eventtype") in ("TC", "VO", "FL", "EQ") and x["geometry"]["type"] == "Point":
            lon, lat = x["geometry"]["coordinates"][:2]
            out.append({"type": p["eventtype"], "name": p.get("eventname") or p.get("name"), "where": p.get("country"), "level": p.get("alertlevel"), "lat": lat, "lon": lon,
                        "text": (p.get("severitydata") or {}).get("severitytext"), "to": p.get("todate")})
    try:
        for x in get("https://api.weather.gov/alerts/active?status=actual&severity=Extreme,Severe")["features"]:
            us[x["properties"]["event"]] = us.get(x["properties"]["event"], 0) + 1
    except (OSError, ValueError, KeyError) as e:
        print(f"live alerts, US: {e!r}", flush=True)
        us = None
    return {"as_of": int(time.time()), "alerts": out, "us": us}


NOW = ["temperature_2m", "dew_point_2m", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "weather_code", "visibility",
       "cloud_cover_low", "cloud_cover_mid"]
SAVED = Path(__file__).resolve().parent / "data" / "raw" / "live" / "weather.json"
FRESH_S, MAX_AGE_S = 3 * 3600, 4 * 86400
saving = threading.Lock()


def open_meteo(lat, lon, start, end):
    p = {"latitude": lat, "longitude": lon, "wind_speed_unit": "kn", "timezone": "GMT", "current": ",".join(NOW),
         "hourly": ",".join([*NOW, "snowfall"]), "start_date": start, "end_date": end}
    d = get("https://api.open-meteo.com/v1/forecast?" + urlencode(p, safe=","), timeout=7)
    return [{"now": x["current"], "hourly": x["hourly"]} for x in (d if isinstance(d, list) else [d])]


def wmo(symbol):
    """MET Norway's symbol name as the WMO code Open-Meteo would use."""
    s = symbol or ""
    if "thunder" in s:
        return 95
    level = 0 if "light" in s else 4 if "heavy" in s else 2
    if "showers" in s:
        return 85 if "snow" in s or "sleet" in s else 80
    if "snow" in s or "sleet" in s:
        return 71 + level
    if "rain" in s:
        return 61 + level
    return next((c for k, c in (("fog", 45), ("partlycloudy", 2), ("cloudy", 3), ("fair", 1)) if s.startswith(k)), 0)


def met_hours(d, start, end):
    """MET Norway's forecast in Open-Meteo's shape, hour by hour; its six-hour steps later on are repeated.
    It has no visibility, and gusts only near Scandinavia: elsewhere a gust is taken as 1.5 times the wind."""
    out = {k: [] for k in ["time", *NOW, "snowfall"]}
    L = d["properties"]["timeseries"]
    for i, x in enumerate(L):
        t = datetime.fromisoformat(x["time"].replace("Z", "+00:00"))
        n = 1
        if i + 1 < len(L):
            n = round((datetime.fromisoformat(L[i + 1]["time"].replace("Z", "+00:00")) - t).total_seconds() / 3600)
        now, one, six = x["data"]["instant"]["details"], x["data"].get("next_1_hours"), x["data"].get("next_6_hours")
        ahead = one or six or {}
        symbol = ahead.get("summary", {}).get("symbol_code", "")
        mm = ahead.get("details", {}).get("precipitation_amount", 0) / (1 if one else 6)
        kt = now["wind_speed"] * 1.943844
        foggy = symbol.startswith("fog") or now.get("fog_area_fraction", 0) >= 50
        row = [now["air_temperature"], now.get("dew_point_temperature"), kt, now.get("wind_from_direction", 0),
               now["wind_speed_of_gust"] * 1.943844 if "wind_speed_of_gust" in now else kt * 1.5, 45 if foggy else wmo(symbol),
               800 if foggy else None, now.get("cloud_area_fraction_low"), now.get("cloud_area_fraction_medium"),
               0.7 * mm if "snow" in symbol else 0]
        for h in range(max(1, min(n, 6))):
            s = (t + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M")
            if start <= s[:10] <= end:
                out["time"].append(s)
                for k, v in zip([*NOW, "snowfall"], row):
                    out[k].append(round(v, 1) if isinstance(v, float) else v)
    return out


def at_hour(h, now=None):
    """The row of hourly weather nearest to now."""
    now = now or datetime.now(timezone.utc)
    if not h["time"]:
        raise ValueError("no hours")
    away = [abs((datetime.fromisoformat(s).replace(tzinfo=timezone.utc) - now).total_seconds()) for s in h["time"]]
    i = away.index(min(away))
    return {k: v[i] for k, v in h.items()}


def met_norway(lat, lon, start, end, old=None):
    def one(at):
        d = get("https://api.met.no/weatherapi/locationforecast/2.0/complete?" + urlencode({"lat": at[0], "lon": at[1]}),
                timeout=6, agent="weather-client/1.0")
        h = met_hours(d, start, end)
        return {"now": at_hour(h), "hourly": h}
    with ThreadPoolExecutor(8) as pool:
        places = list(pool.map(one, zip(lat.split(","), lon.split(","))))
    for k, p in enumerate(places if old else []):  # the hours already past come from the saved copy
        a, b = old["places"][k]["hourly"], p["hourly"]
        n = sum(t < b["time"][0] and t[:10] >= start for t in a["time"])
        i = next((i for i, t in enumerate(a["time"]) if t[:10] >= start), 0)
        p["hourly"] = {f: a.get(f, [None] * len(a["time"]))[i:i + n] + b[f] for f in b}
    return places


def saved():
    try:
        return json.loads(SAVED.read_text())
    except (OSError, ValueError):
        return []


def save(place, start, end, body):
    with saving:
        same = lambda x: x["place"] == place
        L = saved()
        mine = [x for x in L if same(x) and (x["start"], x["end"]) != (start, end)][:2]
        others = [p for p in dict.fromkeys(tuple(x["place"]) for x in L) if list(p) != place][:1]
        L = [{"place": place, "start": start, "end": end, "body": body}, *mine, *(x for x in L if tuple(x["place"]) in others)]
        SAVED.parent.mkdir(parents=True, exist_ok=True)
        tmp = SAVED.with_suffix(".tmp")
        tmp.write_text(json.dumps(L, separators=(",", ":")))
        tmp.replace(SAVED)


def copy_for(place, start, end):
    """The newest saved copy for these places that has any of these days; the same days come first."""
    L = [x for x in saved() if x["place"] == place and x["start"] <= end and x["end"] >= start and time.time() - x["body"]["as_of"] < MAX_AGE_S]
    return max(L, key=lambda x: ((x["start"], x["end"]) == (start, end), x["body"]["as_of"]), default={}).get("body")


def span(day):
    """The days to ask for: today and tomorrow, and from 20 December to the 26th, the whole night."""
    y = day.year
    if (day.month, day.day) >= (12, 20) and (day.month, day.day) <= (12, 26):
        return min(day.isoformat(), f"{y}-12-23"), f"{y}-12-26"
    return day.isoformat(), (day + timedelta(days=1)).isoformat()


def weather(q, keep_copy=True):
    """Weather now and hour by hour at the given places."""
    num = r"-?\d{1,3}(\.\d{1,3})?"
    lat, lon = q["lat"][0], q["lon"][0]
    if not all(re.fullmatch(rf"{num}(,{num}){{0,99}}", x) for x in (lat, lon)) or lat.count(",") != lon.count(","):
        raise ValueError("bad place")
    today = datetime.now(timezone.utc).date()
    start, end = (q.get(k, [d])[0] for k, d in zip(("start", "end"), span(today)))
    if not all(re.fullmatch(r"\d{4}-\d\d-\d\d", x) for x in (start, end)):
        raise ValueError("bad date")
    place, old, body = [lat, lon], None, {"as_of": int(time.time())}
    try:
        body |= {"source": "OPEN-METEO", "places": open_meteo(lat, lon, start, end)}
        if keep_copy:
            save(place, start, end, body)
        return body
    except (OSError, HTTPException, ValueError, KeyError) as e:
        print(f"live weather, open-meteo: {e!r}", flush=True)
    old = copy_for(place, start, end) if keep_copy else None
    if not old or time.time() - old["as_of"] > FRESH_S:
        try:
            return body | {"source": "MET NORWAY", "keep": 300, "places": met_norway(lat, lon, start, end, old)}
        except (OSError, HTTPException, ValueError, KeyError) as e:
            print(f"live weather, met norway: {e!r}", flush=True)
    if not old:
        raise OSError("no weather source answered")
    return old | {"saved": True, "keep": 300, "places": [{**p, "now": at_hour(p["hourly"])} for p in old["places"]]}


def spot(q):
    """The same for one place, the visitor's home town. It is never written to disk."""
    if "," in q["lat"][0]:
        raise ValueError("bad place")
    return weather(q, keep_copy=False)


def ahead(every=3 * 3600):
    """Fetch the weather at the places of the last visits before a page asks, and keep the copy recent."""
    while True:
        start, end = span(datetime.now(timezone.utc).date())
        for lat, lon in dict.fromkeys(tuple(x["place"]) for x in saved()):
            live("weather", f"lat={lat}&lon={lon}&start={start}&end={end}")
        time.sleep(every)


# name: (function, seconds to keep). OpenSky allows about 100 whole-world requests a day without an account.
LIVE = {"traffic": (traffic, 900), "hazards": (hazards, 600), "space": (space, 1800), "rain": (rain, 1200), "alerts": (alerts, 900), "weather": (weather, 900), "spot": (spot, 900)}
cache, locks, guard = {}, {}, threading.Lock()


def live(name, query):
    if name not in LIVE:
        return 404, {"error": "no such data"}
    f, keep = LIVE[name]
    key = (name, query)
    with guard:
        lock = locks.setdefault(key, threading.Lock())
        for k in sorted(cache, key=lambda k: cache[k][0])[:-40]:
            cache.pop(k, None)
    with lock:
        at, body, failed = cache.get(key, (0, None, 0))
        now = time.time()
        if body and now - at < body.get("keep", keep):
            return 200, body
        if now - failed > 60:  # after a failure, wait a minute before asking again
            try:
                body = f(parse_qs(query))
                cache[key] = (now, body, 0)
                return 200, body
            except (ValueError, KeyError) as e:
                if body is None and name in ("weather", "spot") and "bad" in str(e):
                    return 400, {"error": str(e)}
                print(f"live {name}: {e!r}", flush=True)
            except (OSError, HTTPException) as e:
                print(f"live {name}: {e!r}", flush=True)
            cache[key] = (at, body, now)
        return (200, {**body, "stale": True}) if body else (502, {"error": "no answer from the source"})


class Server(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


def shared(path, root):
    """May other computers read this file? Only the page and its scenario; no hidden files, no links leading outside."""
    p = Path(path).resolve()
    web = root / "web"
    return p == root / "scenario.json" or ((p == web or web in p.parents) and not any(x.startswith(".") for x in p.relative_to(web).parts))


class Handler(SimpleHTTPRequestHandler):
    lan = False

    def send_head(self):
        if self.lan and not shared(self.translate_path(self.path), Path(self.directory).resolve()):
            self.send_error(404)
            return None
        return super().send_head()

    def do_GET(self):
        u = urlsplit(self.path)
        if not u.path.startswith("/live/"):
            return super().do_GET()
        code, body = live(u.path[6:], u.query)
        data = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        if self.path.split("?")[0].endswith(("/", ".html")):
            self.send_header("Clear-Site-Data", '"cache"')  # drops copies kept from before this rule
        super().end_headers()


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--lan"]
    Handler.lan = "--lan" in sys.argv
    port = int(args[0]) if args else 8765
    handler = partial(Handler, directory=str(Path(__file__).resolve().parent))
    with Server(("" if Handler.lan else "127.0.0.1", port), handler) as server:
        print(f"http://localhost:{port}/web/", flush=True)
        threading.Thread(target=ahead, daemon=True).start()
        if Handler.lan:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(("192.0.2.1", 9))  # sends nothing; shows which address this computer uses
                print(f"on this network: http://{s.getsockname()[0]}:{port}/web/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
