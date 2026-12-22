"""Serve the project on this computer only: python serve.py [port], then open http://localhost:8765/web/

With --lan, phones and other computers on the same network can open it too (the address is printed). They can read the
page, its data and scenario.json, and nothing else in this folder. Leave it off on networks you do not trust.

Like `python -m http.server`, with three differences:
- room for 128 waiting connections instead of 5: the page asks for about 60 files at once and some were turned away;
- the browser checks for newer files every time, so it cannot mix old and new scripts after an update;
- /live/... passes on real-world data. Browsers may not read most of these services directly. Answers are kept for a
  while, so the services are asked rarely, and nothing about you or the page is sent (only the places to look up).
"""
import base64
import json
import re
import socket
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen


def fetch(url):
    with urlopen(Request(url, headers={"User-Agent": "python-urllib", "Accept": "*/*"}), timeout=20) as r:
        return r.read()


def get(url):
    return json.loads(fetch(url))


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


def weather(q):
    """Weather now at the given places and, with start and end (dates), hour by hour."""
    num = r"-?\d{1,3}(\.\d{1,3})?"
    lat, lon = q["lat"][0], q["lon"][0]
    if not all(re.fullmatch(rf"{num}(,{num}){{0,99}}", x) for x in (lat, lon)):
        raise ValueError("bad place")
    p = {"latitude": lat, "longitude": lon, "wind_speed_unit": "kn", "timezone": "GMT",
         "current": "temperature_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,visibility"}
    if "start" in q:
        if not all(re.fullmatch(r"\d{4}-\d\d-\d\d", q[k][0]) for k in ("start", "end")):
            raise ValueError("bad date")
        p |= {"hourly": "wind_gusts_10m,visibility,snowfall,weather_code", "start_date": q["start"][0], "end_date": q["end"][0]}
    d = get("https://api.open-meteo.com/v1/forecast?" + urlencode(p, safe=","))
    return {"as_of": int(time.time()), "places": [{"now": x["current"], "hourly": x.get("hourly")} for x in (d if isinstance(d, list) else [d])]}


# name: (function, seconds to keep). OpenSky allows about 100 whole-world requests a day without an account.
LIVE = {"traffic": (traffic, 900), "hazards": (hazards, 600), "space": (space, 1800), "rain": (rain, 1200), "alerts": (alerts, 900), "weather": (weather, 900)}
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
        if body and now - at < keep:
            return 200, body
        if now - failed > 60:  # after a failure, wait a minute before asking again
            try:
                body = f(parse_qs(query))
                cache[key] = (now, body, 0)
                return 200, body
            except (ValueError, KeyError) as e:
                if body is None and name == "weather" and "bad" in str(e):
                    return 400, {"error": str(e)}
                print(f"live {name}: {e!r}", flush=True)
            except OSError as e:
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
        if Handler.lan:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(("192.0.2.1", 9))  # sends nothing; shows which address this computer uses
                print(f"on this network: http://{s.getsockname()[0]}:{port}/web/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
