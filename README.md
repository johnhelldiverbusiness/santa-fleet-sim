# Operation Silent Night — Santa Fleet Simulation

**[Open it in your browser](https://johnhelldiverbusiness.github.io/santa-fleet-sim/)** (best on a computer; nothing to install)

This is a Christmas simulation and fiction. It is not made by, endorsed by or connected with NORAD or any government, and
nothing in it is classified. Data credits and licenses: [`CREDITS.md`](CREDITS.md).

On the web page your browser asks the weather services directly (Open-Meteo, MET Norway, NOAA, NASA, GDACS). If you set a
home, its position goes to the weather service rounded to 0.1 degree. Real air traffic and aviation hazard areas need the
local server (`serve.py`), because their services do not answer to other web pages.

A physics-grounded mission-planning tool that happens to be about Santa. Every tunable number lives in
`scenario.json` (value, unit, note); every assumption, with its source and range, is in `ASSUMPTIONS.md`.

## Layout

- `scenario.json` — all tunables
- `ASSUMPTIONS.md` — each assumption, value, source, low/high range, sensitivity
- `pipeline/` — Python data step (population, age, time zones → homes per cell)
- `web/` — the app (plain ES modules, Three.js in `web/vendor/three`, no build step; internet only for the real-world data)
- `tests/` — pytest (`tests/*.py`) and Vitest (`tests/js/*.test.js`)
- `data/raw/` — downloaded source data (not committed); `data/processed/` — intermediate outputs

## Run it

```sh
# one-time setup
/opt/homebrew/bin/python3.12 -m venv .venv
.venv/bin/pip install numpy pandas scipy rasterio shapely pyproj pyshp tzdata requests pytest
npm install

# data (Stage 1) — downloads listed in ASSUMPTIONS.md A1-A3 go into data/raw first
.venv/bin/python pipeline/fetch_age.py
.venv/bin/python pipeline/build_homes.py
.venv/bin/python pipeline/build_tz_grid.py   # Stage 2: UTC offset per cell
.venv/bin/python pipeline/build_routes.py    # Stage 3: clusters, routes, sectors, fleet
.venv/bin/python pipeline/build_fleet.py     # Stage 4: fuel, refueling, tanker tracks, bases, schedules (reference)
.venv/bin/python pipeline/build_places.py    # town names for the Santa tracker (Natural Earth)
.venv/bin/python pipeline/build_inputs.py    # Stage 5: base candidates, airline corridors, GFS winds (needs internet, ~5 min)

# tests
.venv/bin/python -m pytest -q tests
npx vitest run
node tests/browser/click_jet.mjs   # headless browser check (server must be running)

# app — serve the project root so the page can read scenario.json
.venv/bin/python serve.py
open http://localhost:8765/web/
```

## Stages

1. **Data** — done: homes per grid cell, real delivery window, globe heat map
2. **Globe** — done: day/night Earth, city lights, local-midnight band on real zones, open-window shading, time
   slider with 1×–10,000× playback. URL options: `?t=2026-12-24T23:00Z&play=0&speed=100&layers=heat,band&lat=40&lon=-75`
3. **Routes** — done: 0.5° delivery clusters, nearest-neighbor + 2-opt tours per UTC offset, one sector per jet,
   fleet from route length and speed (79 dedicated, 28 with reuse), jets and trails on the globe, delivery counters
4. **Fuel and tankers** — done: SR-72S fuel model calibrated on the SR-71, 50.7 min refuel cycle, 135 tanker tracks,
   30 forward bases from the optimizer, 89 jets and 271 tankers, jets, tankers and bases clickable on the globe
5. **Realism layers** — done: the night runs in the browser (Web Worker) with nine toggles (present release,
   sonic booms a/b, heat, crew, refueling, weather, airspace, spares, reindeer) and a fleet breakdown per layer.
   URL options: `?realism=all` or `?realism=refuel,crew` and `&boom=magic`
6. **Support fleet** — done: E-25 command (moving regions with controller capacity), RQ-24 scouting routes,
   Tinsel relay double cover, C-26 pre-season airlift, HH-28 rescue sites and alert orbits (every route point within
   3 h), C-27 crew shuttles; each sized from the simulated night and drawn on the globe (`layers=e25,rq24,tinsel,hh28`)
7. **Logistics** — done: fuel production sites, supply ships and C-26 legs, special and jet fuel at every base through
   the night, parking and bays with queues, de-icing, maintenance hours and spare parts, people, food and power, the
   season timeline, cost in cookies; random events with responses and a Monte Carlo (500 nights + spare search for 99.9%)
8. **Aircraft viewer** — done: `web/viewer.html`, all eight aircraft as simple models at true scale (fitted to
   `viewer.*` in `scenario.json`) with a person, an elf and Rudolph; spec cards (job, size, speed, range, crew, fleet
   from tonight's simulation); a refueling view with the boom hooked up and night-vision goggles for the IR beacon.
   URL options: `viewer.html?view=refuel`, `?realism=all`
9. **Dashboard and polish** — done: mission tiles (homes, fleets, elves, fuel, chance of a perfect night, cookies),
   live tiles for aircraft on the ground (cooling, servicing, parked), ground crew at work and regions that missed
   their window; a "Base fuel now" globe layer and live base cards (fuel, parking, open bays); scenario save, load
   (checked against the default scenario) and reset; a one-page "Mission summary" PNG export (A4 landscape, 150 dpi)
10. **Visual pass** — done: what a mid-1980s IBM PC with EGA could show, on both pages: a 640 x 350, 16-colour EGA
   framebuffer with ordered dithering and a CRT shader, wireframe aircraft, the IBM EGA 8x14 font, a BIOS boot
   screen, a classification banner, scanlines with an off switch, reduce-motion; call signs everywhere (SLEIGH 101, MISTLETOE 01, ...), a Zulu
   mission clock, an alert feed built only from the simulation's events (click a line to jump there), camera modes
   (orbit, follow, refuel cam with the real models, keys 0-3), a radar of nearby
   aircraft, aurora, blinking hex bases, refuel and shuttle arcs, optional sound; rebuilt aircraft models with
   working parts, IR-only lights, low-vis markings, UV-only candy-cane stripes, and the original sleigh. No simulation
   numbers changed. Details and checks: ASSUMPTIONS.md, "Visual pass".
11. **80s pass and tonight's events** — done. Current look and controls (this replaces the layout described in 9 and 10):
   - The whole page is one EGA text screen: 8x14 IBM characters, 16 colors, scanlines and dot mask over everything.
     Two looks, switched in SETUP or with `STYLE COLOR` / `STYLE MILITARY`: military (the default) is grey on black with
     an outline map, where yellow is a caution and red needs action; color is the full 16-color EGA picture.
   - **War Room board** (WAR ROOM in the top row, key B or `BOARD`): flat map with military symbols and track numbers, base readiness, LERTCON 5
     to 1 worked out from the night, alerts that wait for `ACK`, and a zoom to the rescue when a crew ejects.
   - **Message traffic** (key M or `TRAFFIC`): every closure, fault, ejection, rescue and order as a formatted message.
   - **Launch authorization** after the program box: checklist and two codes from the card. It cannot be skipped, and
     nothing of the program shows before it (`?boot=0`, for tests, leaves it out). All times are Zulu.
   - **Christmas in real time**: opened on 24 or 25 December (your date), the night runs on
     the real clock, in Zulu with seconds and LIVE next to it. Moving, stopping or speeding up the clock leaves it; `LIVE`
     goes back. `?now=2026-12-25T01:00Z` previews it on any day.
     Ten pages on **F1-F10** (globe, tonight, feed, fleet, events, logistics, realism, tracker, checks, setup).
   - **Start-up**: NORAD banner and warnings, a terminal logon (it fills itself in), then a system log of the real files being loaded with their
     sizes and counts, then a small program box for about a second, then the program. Esc, Enter or Space skips it. The log shows
     on every load, except right after a style change; Calm only stops the typing. `?boot=0` leaves it out, `?boot=1`
     always shows it; SETUP can show it again.
   - **Command line**: type `HELP`. Examples: `GOTO SLEIGH 214`, `TRACK LISBON`, `STATUS FOB-MEX-1`, `TIME 25 02:00`,
     `CLOSE FOB-MEX-1 6`, `CANCEL`, `SHOW HEAT`, `MONITOR AMBER`.
   - **Events and orders** (F5): storms that close bases, diversions, jet failures, an ejection and its rescue. You can
     give orders yourself; the rest of the night is simulated again and what already happened stays as it was.
   - **Tracker** (F8): type a town, get the simulated delivery time and aircraft.
   - Monte Carlo and layer results are kept in the browser between visits and recalculated when code, data or scenario change.
   - The mission summary prints as a dot-matrix page.
   Details: ASSUMPTIONS.md, "Tonight's events and the 80s pass".

## Random nights, real-world data and windows

- **Nights** differ on each visit. Screen 5 shows the number; `NIGHT 214` plays that one, `NIGHT NEW` draws another,
  `?seed=214` opens it. On 24 and 25 December bases close on actual weather instead.
- **Weather** (key W): satellite rain and snow and aviation hazard areas on the globe; storm systems, base weather with a
  24-hour outlook, cyclones, volcanoes, floods, earthquakes and US warnings on the screen. Click a line to go there.
- **Air traffic** (key A): real aircraft, on the globe and listed; click one for its call sign, level and speed.
  `HIDE RAIN`, `HIDE HAZARDS`, `HIDE TRAFFIC`, or `?live=0` for none. Sources and limits: `ASSUMPTIONS.md` A51.
- **Windows**: drag a title to move, an edge or corner to resize, double-click a title to put it back. The side panel,
  the War Room base list and the command window resize at their inner edge. `WINDOWS` puts everything back.

## NORAD features

The setting is fiction; this project is not connected to NORAD. Details: `ASSUMPTIONS.md` A52-A54.

- `HOME LISBON`: countdown on the globe and alerts for your town (kept in this browser only). `HOME OFF` clears it.
- **The desk** (screen 1): status on the left of the globe, what comes next on the right, the feed below. Storms are listed only once forecast. The radar opens when something is selected.
- **Links**: click any call sign, base, sector or track in any text to see it on the map.
- **The map** shows weather, hazards and borders in full only when zoomed in. Aircraft point where they fly, with a 600 km trail.
- **Stand down**: when the last aircraft lands the clock stops, the stand-down message comes in, then the morning report. `OFF` switches the terminal off; any key starts it again.
- **Countdown**: after the codes the last hour runs at 100x while the bases report ready, then the usual speed.
- **Auto camera** (key 4, `CAM AUTO`): goes to whatever matters most; drag the globe to take over.
- **After action map** (`MAP`): the night so far on one page, below the morning report, with its own print button.
- **Room sound** (`ROOM`, off at first): hum, keyboards, a telephone now and then, all made in the browser.
- **Tube**: white, green or amber phosphor, each with its own afterglow; brightness and contrast knobs under the glass; hum bar off at first (Setup).
- **Map marks**: range rings and a data block (level, speed) on what you select; `POLAR` shows the War Room map from above the pole.
- **Weather screens**: `FORECAST` the brief for every base with those likely to close, `CEILING` every base green, yellow or red, `WINDS` wind barbs at 24 km on both maps. With a home set, its line shows the forecast for the hour of delivery.
- **Weather that does not answer**: `serve.py` fetches the base weather as it starts and keeps a copy in `data/raw/live`. If Open-Meteo fails it uses a copy under 3 hours old, then MET Norway, then an older copy (up to 4 days). Setup says which.
- **Random nights only**: a jet may go silent (search area on the maps), a tanker run short, a child be awake. Never on 24-25 December. Settings: `events.tonight`.
- **More screens**: `SHEET SLEIGH 214` one jet's status, `RADAR THULE` (key R) what one real site can see, `LOG` (key L) the console printer and `TEAR` to save it, `CALL FOB-RUS-2` to telephone a base.
- `REPLAY`: the night in 60 seconds, then the stand-down and the morning report. `REPORT` (screen 15) prints on one page.
- `WALL`: full-screen display that changes screen every 20 seconds; any key ends it. `RADIO`: alerts read aloud by a voice on this computer.
- Real storms move tanker tracks, fighters escort SLEIGH 01 over North America, and tankers close to real aircraft raise a TRAFFIC alert.
- **Phone**: `.venv/bin/python serve.py --lan` prints an address for phones on the same Wi-Fi. Anyone on that network can then open the
  page, its data and `scenario.json`, and nothing else. Without `--lan` only this computer can.
- **Teletype**: urgent messages print line by line on the globe, with a bell and print noise when the speaker is on. `TELETYPE` turns it off.
- **Watch briefing**: back after 10 minutes or more, you first see what changed. `BRIEF` shows it again.
- **Clocks** in the War Room: Zulu, Cheyenne, North Pole and your home (or this computer's zone), all in mission time.
- **Space weather**: NOAA's aurora forecast on the globe (`HIDE AURORA`), HF radio and the relay network in the War Room and on the Weather screen.
