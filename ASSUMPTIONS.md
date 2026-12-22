# Assumptions

Every assumption the simulation rests on. **Source** is one of: *real* (cited data), *estimate*
(reasoned number, range given), or *magic* (no physics required, per the brief). **Sensitivity** says how
much the headline result moves if the value is wrong. Values live in `scenario.json`; this file explains them.

Headline results quoted here are from the baseline run of `pipeline/build_homes.py` (see `web/data/summary.json`).

## Magic (no physics)

| # | Assumption | Source |
|---|---|---|
| M1 | Presents weigh nothing and take up no space | magic |
| M2 | Presents can be guided precisely into a chimney (or nearest door) once released | magic |
| M3 | The North Pole and the forward bases are hidden from the outside world | magic |

## Stage 1 — Households and time window

### A1. Population grid: GHS-POP R2023A, epoch 2025, 30 arc-seconds (EPSG:4326)

- **Value:** `data.population_source`. Summed into `data.grid_deg` = 0.25° cells.
- **Source:** real. European Commission JRC, *GHS-POP R2023A — GHS population grid multitemporal (1975–2030)*,
  Schiavina, Freire, Carioli, MacManus (2023), doi:10.2905/2FF68A52-5B5B-4A22-8F40-C41DA8332CFE.
  Download: `jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_POP_GLOBE_R2023A/`.
- **Why GHSL over the alternatives:**
  - *GPW v4* (CIESIN/NASA SEDAC): last epoch is 2020 and downloads need an Earthdata login. It spreads census counts
    evenly over each admin unit, which smears rural areas.
  - *WorldPop*: excellent, but the global mosaics are per country/year or at 100 m (very large). Its constrained
    and unconstrained versions also differ a lot.
  - *GHSL*: global, one file, no login, has a 2025 epoch, and spreads people using built-up area seen from
    satellites. That puts homes where buildings actually are, which is what a delivery planner needs.
- **Range:** the 2025 world total is within about ±2% of UN WPP 2024 (8.16 B). Locally, cell counts can be off by
  tens of percent in places with poor census data.
- **Sensitivity:** total homes scales 1:1 with total population. The grid's main job is *where*, which drives
  route length (Stage 3) more than fleet size.

### A2. Time zones: timezone-boundary-builder, "with oceans" release

- **Source:** real. E. Siroky et al., `github.com/evansiroky/timezone-boundary-builder` (built from OpenStreetMap,
  IANA tz database IDs). Offsets for the night of 24–25 Dec 2026 come from the IANA tz database (Python `zoneinfo` +
  `tzdata`), so summer time in the southern hemisphere, half-hour zones (India, Adelaide, Newfoundland, Marquesas)
  and 45-minute zones (Nepal, Chatham Islands, Eucla) are exact.
- **Range:** boundaries are exact to OSM accuracy. Uncertainty is negligible.
- **Sensitivity:** sets the delivery window and which homes are due when. Errors here would show up as homes
  delivered outside their local window. A sanity check verifies every zone window.

### A3. Country boundaries: Natural Earth 1:10m admin-0 (v5)

- **Source:** real. naturalearthdata.com. Used to match each population pixel to a country (for age data and visit
  share) and a World Bank region (`REGION_WB`).
- Pixels just outside a coastline polygon are matched with an "all touched" second pass.
- **Sensitivity:** negligible. The share of population left unmatched is reported in the summary and checked in-app.

### A4. Children under 18 per country

- **Formula:** `under18 = pop(0–14) + data.share_of_15_19_under_18 × pop(15–19)`, divided by total population.
- **Source:** real. World Bank WDI indicators SP.POP.TOTL, SP.POP.0014.TO, SP.POP.1519.FE, SP.POP.1519.MA, newest
  year with all four (2024 for nearly every country), via `api.worldbank.org`. These are UN WPP estimates.
- **`share_of_15_19_under_18` = 0.6:** estimate. Ages 15, 16 and 17 are 3 of the 5 years in the band. Range
  0.58–0.62 (cohort sizes differ by a few percent year to year). Moves global children by about ±0.5%.
- **Missing territories** (34 small ones, e.g. Jersey, Cook Islands, Western Sahara) use their World Bank region's
  population-weighted average. **Taiwan** (not in WDI) uses `data.child_share_override_by_country` = 0.14 (estimate
  from Taiwan MOI household registration, 2024; range 0.13–0.15).
- **Check:** world under-18 share 29.5% (≈ 2.4 B), matching UNICEF's "about 2.4 billion children".
- **Sensitivity:** homes scale 1:1 with the child share.

### A5. Kids per household (`households.kids_per_household_by_region`)

- **Meaning:** average number of under-18s in a household *that has at least one child*. Visited children ÷ this =
  homes visited.
- **Source:** estimate, with ranges guided by the UN DESA *Database on Household Size and Composition* (2022) and the
  OECD Family Database SF1.1 (children per family with children ≈ 1.6–1.9 across OECD countries). Not a direct
  regional statistic: the UN database reports household size and share of households with children, not this ratio.

  | Region | Value | Low | High |
  |---|---|---|---|
  | North America | 1.9 | 1.7 | 2.0 |
  | Latin America & Caribbean | 2.0 | 1.7 | 2.4 |
  | Europe & Central Asia | 1.7 | 1.5 | 1.9 |
  | Sub-Saharan Africa | 3.0 | 2.4 | 3.8 |
  | East Asia & Pacific | 1.6 | 1.3 | 1.9 |
  | South Asia | 2.3 | 1.9 | 2.8 |
  | Middle East & North Africa | 2.4 | 2.0 | 3.0 |

- **Sensitivity:** homes scale with 1/value. Sub-Saharan Africa matters most because its range is widest
  (see results below).
- **Note:** households with several generations or several families count as one home here. That is the right unit
  for one chimney.

### A6. Share of children who get a Santa visit

- **Values:** `households.santa_visit_share_by_region` (default per World Bank region),
  `households.santa_visit_share_by_country` (overrides) and `households.santa_visit_share_global_multiplier`
  (UI slider, result capped at 1).
- **Source:** estimate anchored on real data. Pew Research Center, *Global Christianity* (Dec 2011, 2010 data). Its
  regional Christian shares: Sub-Saharan Africa 63%, Asia-Pacific 7% (both confirmed in the report summary), and
  roughly North America 77%, Latin America 90%, Europe 75%, MENA 4% (from the report's regional chapter; please
  check). Pew's June 2025 report *How the Global Religious Landscape Changed From 2010 to 2020* has newer figures.
  Defaults are nudged up where secular Christmas with Santa is common (North America 0.85; Japan 0.5, Korea 0.4 as
  country overrides). Countries the World Bank groups into a region that doesn't fit them get an override (e.g.
  the Philippines 0.9 in East Asia; Kazakhstan, Turkey and the Central Asian republics in Europe & Central Asia;
  Nigeria 0.46 and the Sahel in Sub-Saharan Africa).
- **Range:** this is the least certain input. A fair low/high for the *global* result is ×0.7 to ×1.3 of baseline.
  Whether to count families who celebrate secularly is a policy choice for the North Pole, not a fact.
- **Sensitivity:** homes scale 1:1 with the share. This is the biggest lever in Stage 1, which is why it has the
  slider.

### A7. Delivery window: local 22:00 → 05:00 (`delivery_window.*`)

- **Source:** estimate (when kids are reliably asleep). Range: start 21:00–23:00, end 05:00–06:00.
- **Result:** the window is computed from the data, not assumed: from 22:00 on 24 Dec in Kiritimati (UTC+14) at
  08:00 UTC, to 05:00 on 25 Dec in American Samoa (UTC−11) at 16:00 UTC on the 25th. That is **32 hours** for
  populated zones (33 h if uninhabited Baker/Howland Island, UTC−12, is counted). The brief's "about 31 hours" is 1 h
  short: populated zones span 25 h of offset (+14 to −11), plus the 7 h local window.
- **Sensitivity:** each extra local hour adds 1 h to the global window and about 14% (1/7) more time per zone.
  Fleet size falls roughly in proportion (Stage 3+).

## Stage 1 results (baseline)

- Population 8.19 B · children under 18 2.42 B · children visited 786 M · **homes to visit 364 M**
- 173,251 populated 0.25° cells, 191,881 (cell, zone, country) records
- Window: 2026-12-24 08:00 UTC (Pacific/Kiritimati) → 2026-12-25 16:00 UTC (UTC−11: Pago Pago / Niue) = **32 h**
- Classic comparison: the 1990 *Spy* "Physics of Christmas" estimate was 91.8 M homes (378 M children ÷ 3.5 per home). The bigger figure here comes mostly from Latin America, Sub-Saharan Africa and the Philippines, plus fewer kids per home.

| Region | Children | Homes | Homes if kids/home at low end | at high end |
|---|---|---|---|---|
| North America | 80 M | 36.0 M | 40.2 M | 34.2 M |
| Latin America & Caribbean | 183 M | 82.6 M | 97.1 M | 68.8 M |
| Europe & Central Asia | 194 M | 58.3 M | 66.0 M | 52.1 M |
| Sub-Saharan Africa | 617 M | 104.4 M | 130.5 M | 82.4 M |
| East Asia & Pacific | 527 M | 70.8 M | 87.2 M | 59.7 M |
| South Asia | 641 M | 8.5 M | 10.3 M | 7.0 M |
| Middle East & North Africa | 176 M | 3.2 M | 3.8 M | 2.5 M |

- Kids-per-home range alone moves the total from **307 M to 435 M** (−16% / +20%).
- Visit-share range (x0.7 to x1.3) moves it 255 M to 473 M. Together, a fair low/high for Stage 1 is **about 210–570 M homes**; baseline 364 M.

### Hand checks (also shown in the app)

- Children under 18: hand 2.40 B vs simulation 2.42 B (+0.7%). World Bank world population 8.14 B x world under-18 share 0.295.
- Delivery window: hand 32.0 h vs simulation 32.0 h (+0.0%). UTC+14 (Kiribati) to UTC-11 (American Samoa) = 25 h, plus the 7 h local window.
- Homes to visit: hand 360 M vs simulation 364 M (+1.1%). Same household rules applied to national totals, no grid (tests the gridding, not the rules).

### Data fixes applied

- **Coastline snap** (`data.coast_snap_km` = 25 km): 34.6 M people in waterfront pixels (Rio, Mombasa, Hong Kong, Singapore, the Yangtze) sat in "sea" on the generalized 1:10m coastline. They take the nearest country; 0.32 M (0.004%) remain unmatched, mostly on small islands.
- **Zone slivers:** a handful of pixels in gaps between time-zone polygons take the nearest zone.
- **Duplicate codes:** Natural Earth files some territories under the parent's ISO code (Clipperton → FRA). The national hand check counts each code once.

## Stage 2 — Globe

### A8. Sun position (`web/js/sun.js`)

- **Method:** real. The low-precision solar coordinates from the *Astronomical Almanac* (the same formulas NOAA's
  simple solar calculator uses): mean longitude and anomaly → ecliptic longitude → declination and right ascension,
  minus Greenwich mean sidereal time = the longitude where the sun is overhead.
- **Accuracy:** about 0.01° in declination for 1950–2050. A map cell is 0.25°, so the error is invisible. Tests check the
  2026 December solstice (−23.44°), the March equinox (0°), and the sun over Greenwich at noon UTC on 25 Dec, when the
  equation of time is near zero.
- **Terminator:** the soft edge covers civil twilight (`globe.twilight_deg` = 6°: sun 0–6° below the horizon). Display only.

### A9. Local-midnight band and open-window shading

- These use each cell's **real UTC offset** (from the time-zone polygons, `pipeline/build_tz_grid.py`), not
  longitude ÷ 15. So the band jumps zone by zone and follows borders: China's single UTC+8 zone, India at +5:30,
  Nepal at +5:45. It is not a smooth solar-midnight line.
- `globe.midnight_band_half_width_min` = 60: a zone glows fully at 00:00 local and fades to nothing at ±60 min.
  Below 60, the band disappears at :30 past each hour, because most zones are whole hours.
- The "window open" shading marks cells whose local time is inside `delivery_window.local_start`–`local_end`.

### A10. Earth imagery (display only)

- Day: NASA *Blue Marble* (Earth Observatory). Night lights: NASA *Black Marble* (2016, VIIRS). Both public domain.
  Served as 4096×2048 equirectangular copies from the `three-globe` package (unpkg), because NASA's image server
  timed out. They don't affect any number in the simulation.

## Stage 3 — Routes

### A11. Cruise speed from the standard atmosphere (`fleet.sr72s.cruise_mach`, `cruise_alt_m`)

- **Source:** real physics. International Standard Atmosphere (ISO 2533 / US Standard Atmosphere 1976), implemented to
  47 km in `pipeline/atmos.py` and `web/js/atmos.js`, and tested against the USSA 1976 tables at 0, 11, 20, 24 and 30 km.
- At 24,000 m: T = 220.6 K, a = 297.7 m/s, so **Mach 6 = 1,786 m/s (6,431 km/h,
  3,996 mph)**. Using the sea-level speed of sound would overstate this by 14%.
- **Range:** Mach 5–7 and 21–27 km are plausible. TAS changes 1:1 with Mach and by under 1% across 21–27 km (the
  stratosphere is nearly isothermal there).
- **Sensitivity:** jets needed scale with 1/TAS.

### A12. Delivery clusters (`routes.cluster_deg` = 0.5°, `cluster_min_homes` = 1, `cluster_merge_max_km` = 100)

- **Model:** estimate, plus magic M2. A cluster is one 0.5° grid square (about 56 km) within one UTC offset. The jet
  passes a single release point at the homes-weighted centre, and the guided presents cover the rest of the square.
  Stage 5 (present release) checks that a glider released at 24 km and Mach 6 can actually reach the corners.
- Squares expecting fewer than 1 home are merged into the nearest bigger square with the same offset, but only within
  100 km. Farther ones stay as their own stop. 5,919 squares were merged.
- **Sensitivity** (cluster size is the biggest routing lever):

| Cluster | Clusters | Route | Jets (dedicated) | Jets (reuse) | Floor |
|---|---|---|---|---|---|
| 0.25° (~28 km) | 150,001 | 4.13 M km | 114 | 47 | 43 |
| 0.5° (~56 km) | 48,174 | 2.52 M km | 79 | 28 | 26 |
| 1.0° (~111 km) | 15,753 | 1.60 M km | 59 | 17 | 16 |
| 2.0° (~222 km) | 5,375 | 1.03 M km | 46 | 11 | 10 |

### A13. Route optimisation

- Each UTC-offset group gets one tour: **nearest neighbour**, improved by **neighbour-list 2-opt** with don't-look bits
  (`routes.two_opt_neighbors` = 10), on great-circle distances. The closed tour is cut at its longest edge to make an
  open path. 2-opt shortens the nearest-neighbour tours by 13–20% for the big groups (UTC+8: 293k → 252k km) and by up to 47% for the small island groups.
- Each path is cut into sectors of equal length, each no longer than TAS × 7 h × `routes.window_use_fraction` (1.0 for
  now) = 45,015 km. **One jet flies one sector.** It starts at its window's opening and flies at
  cruise TAS, so every visit falls inside the window. The app checks this.
- Tested: 2-opt never lengthens the nearest-neighbour tour, gets within 10% of the optimum on a 10×10 grid, and is
  within 20% of the BHH estimate for random points.

### A14. Rooftop routes and the "spread evenly" estimate

- **Even spread (the brief's ~220 M km):** N homes spread evenly over all land outside Antarctica
  (`routes.land_area_km2` = 134.7 M km²; real, CIA World Factbook) sit sqrt(A/N) = 0.61 km apart, so the
  route is N × spacing = sqrt(N·A) = **221 M km**. With the BHH constant (0.7124), the shortest tour
  through randomly placed homes would be 158 M km.
- **Real data:** the BHH formula (Beardwood, Halton & Hammersley 1959, tour ≈ 0.7124·sqrt(n·A)) applied inside every
  30-arcsecond GHSL pixel and summed gives **35.9 M km**, which is 0.16× the even spread.
  Real people cluster in towns, so the rooftop route is about 6 times shorter. (This leaves out the hops between pixels,
  which are small next to the in-pixel tours where most homes are.)
- **Jet route (one release point per cluster):** **2.52 M km**, which is 1.1% of the even-spread figure.

### A15. Fleet size from route length and speed only

- **Dedicated: 79 jets.** One jet per sector, no reuse. This is the Stage 3 headline.
- **Reuse: 28 jets.** A jet that finishes its sector can start a later one, assuming repositioning
  takes no time. This is a lower bound; Stage 4 adds transit, refueling and turnaround.
- **Floor: 26 jets.** Each group's jet-hours spread evenly across its window, at the busiest moment.
- Total work: 392 jet-hours at Mach 6.

### Known limitation: turns

- At Mach 6, a 2 g turn has a radius of v²/(g·sqrt(n²−1)) = **188 km**. The 2-opt route
  zigzags between clusters 56 km apart, and **84% of its turns are tighter than that**.
  The Stage 3 route is therefore a geometric lower bound, not a flyable track. Stage 5 (present release) replaces it
  with straight release lanes ("a wide strip, not a line over every roof"); expect route length and fleet to grow then.
- `fleet.sr72s.max_load_factor_g` = 2 (estimate; the SR-71 was limited to about 2–2.5 g at speed).

### Stage 3 hand checks

- Cruise TAS, Mach 6 at 24 km: hand 1,787 m/s vs simulation 1,786 m/s (-0.0%). T = 216.65 + (24 - 20) K = 220.65 K, a = sqrt(1.4 x 287 x T) = 297.8 m/s, x 6.
- Cluster tour length: hand 2.37 M km vs simulation 2.52 M km (+6.2%). One cluster side per cluster (a tour through a filled grid of squares); 2-opt is longer where clusters are scattered.
- Jets (dedicated sectors): hand 79 vs simulation 79 (+0.0%). Sum over offset groups of ceil(route / (TAS x window)) = ceil(L / 45,015 km); fractional total 56.0.

## Stage 4 — Fuel, tankers and bases

Code: `pipeline/fuel.py` (aircraft model), `pipeline/build_fleet.py` (sectors, tracks, bases, schedules), `web/js/fleet.js`.

### A16. SR-72S mass and fuel (estimate, scaled from the SR-71)

- Public SR-71 data: about 30.6 t empty, about 36.3 t (80,000 lb, 12,219 US gal) of JP-7, burn 36,000–44,000 lb/h
  (16.3–20.0 t/h) at Mach 3.2, refuelled every 90 min to 2 h, about 3,000 mi (4,800 km) range per tankful.
  Sources: Smithsonian NASM SR-71 record; The Aviationist on JP-7 and SR-71 fuel; 19FortyFive SR-71 range article.
- `fleet.sr72s.zero_fuel_mass_kg` = 32 t (range 28–38 t) and `usable_fuel_kg` = 40 t (range 34–46 t): the SR-71
  plus about 10% for the heavier Mach 6 structure. **Estimate.** Sensitivity: high (fuel sets the refuel count).
- `reserve_fuel_kg` = 4 t (range 2–6 t): never planned below this. **Estimate.**

### A17. Cruise burn from drag power (estimate)

- ṁ = m·g·V / ((L/D)·η·LHV). At Mach 6 / 24 km, mean mass 52 t, L/D 5 (range 4.5–6; the Küchemann
  limit 4(M+3)/M = 6 is a ceiling), overall efficiency η 0.42 (range 0.35–0.50), LHV 43.5 MJ/kg (JP-7):
  **35.9 t/h (79,143 lb/h), 5.58 kg/km.** Sensitivity: high; burn scales with 1/(L/D·η).
- Calibration: the same formula with SR-71 numbers (L/D 6, η 0.36, Mach 3.2) gives 17.4 t/h, inside the published
  16.3–20.0 t/h.
- A full tank lasts 60 min at Mach 6, against about 2 h for the SR-71 at Mach 3.2: twice the speed costs roughly
  twice the fuel per second and the tank is about the same size.

### A18. Refueling cycle (`refuel.*`, brief: Mach 0.8 at about 7,600 m, 10 min hookup)

Modelled with energy height E = h + V²/2g, so speed and altitude trade honestly:
- **Glide down** from Mach 6 / 24 km to Mach 0.8 / 7.6 km at idle (5% of cruise burn), glide L/D 6:
  14.8 min, 1,056 km, 444 kg.
- **Join** the tanker: 5 min at Mach 0.8, subsonic L/D 8, η 0.25: 453 kg.
- **On the boom:** the longer of 10 min (brief) and the transfer at the boom rate. Boom rate 3,600 kg/min from the KC-46
  boom's 1,200 US gal/min (Boeing, US Air Force fact sheets). Takes 36.9 t in 10.3 min while burning 928 kg.
- **Climb and accelerate** back to Mach 6 / 24 km at 0.12 g excess thrust, efficiency 0.25 (estimates; range 0.15–0.35):
  20.6 min, 1,466 km, 11.4 t. This is the expensive part: kinetic energy at Mach 6 is
  1.6 MJ/kg of aircraft.
- **Total: 50.7 min away from the route.** After the climb the jet has 28.6 t, enough for
  39.6 min of Mach 6 delivery before the next bingo. So jets spend more time refueling than delivering.
- Bingo fuel = reserve + glide + join fuel = 4.9 t.
- Simplification: the excursion leaves the route at a point and rejoins at the same point; the glide out (1,056 km) and
  climb back (1,466 km) cover the trip to the tanker track and back. Deliveries pause during it.

### A19. KC-25 tankers (`tankers.kc25.*`)

- 110 t transferable special fuel per sortie, Mach 0.8, one boom (brief). It carries the special fuel in separate tanks and
  flies on its own regular jet fuel: 6 t/h (estimate, KC-46 class 5.5–7 t/h), endurance 12 h (estimate, 10–14 h).
- One refill is 36.9 t, so a tanker serves at most 2 jets per sortie (110 // 36.9 = 2; three would need 110.8 t). Sensitivity: high.
  A KC-25 with 111 t would cut sorties by about a third.
- Racetrack tracks: refuel requests within `track_radius_km` = 900 km share a track. The limit keeps every request within
  the jet's descent glide of its tanker (check: max 973 km ≤ 1,056 km).
- Each tanker arrives 30 min before its first contact, keeps a 5 min gap between contacts on the boom, and goes home
  after 3 h idle or at the endurance limit, minus transit.

### A20. Bases (`bases.*`)

- North Pole HQ (fixed) plus 30 forward bases chosen by the optimiser from every 1° land cell (Natural Earth, small
  islands included). Objective: total transit time, with jets to sector starts and ends at Mach 6, and tankers
  to their tracks at Mach 0.8, weighted by estimated sorties. Greedy k-median, then swap passes.
- Chosen: Nigeria, Federated States of Micronesia, Venezuela, Canada, Canada, United States, Democratic Republic of the Congo, Brazil, China, Switzerland, Kiribati, Pakistan, Ethiopia, Canada, United States, Russian Federation, Russian Federation, Botswana, Indonesia, Mauritania, Brazil, Argentina, Kuwait, United States, Madagascar, Russian Federation, China, Fiji, Australia, Russian Federation.
- Simplification for Stage 4: bases have no parking, fuel-storage or crew limits yet. Stage 7 sizes them, and
  the per-base fuel and aircraft totals are listed in the app for that.

### A21. Turnarounds and repositioning

- Jet ground turnaround 120 min for servicing (refuel, reload, checks; estimate, range 90–240 min). With the Stage 5 heat
  layer on, the computed cool-down (A25) is added. Tanker 150 min (estimate).
- An aircraft that lands at one base may fly to another to take a later sector or sortie, if it gets there in time.
  Without this the fleet is 137 jets and 303 tankers; with it, 89 and 271.
  The 50 jet and 32 tanker repositioning flights burn 2,852 t special fuel and 1,635 t jet fuel, counted in the totals.

## Stage 4 results

- **SR-72S: 89 jets** for 140 sectors (Stage 3: 79). Re-cutting with refueling takes 79 sectors to 140, because
  refueling eats 438 of 943 jet-hours; bases with repositioning bring the fleet back down to 89.
- **KC-25: 271 tankers** flying 318 sorties to 135 tracks.
- **518 refuels** (3.7 per sector, max 5); 38 of them are needed just to get home.
- **Fuel:** 5.6 kt special fuel loaded on the ground, 19.1 kt passed by tankers,
  22.9 kt burned on sectors and 2.9 kt on repositioning. Tankers burn 7.6 kt of their own jet fuel, plus 1.6 kt repositioning.
- These are from `pipeline/build_fleet.py`. The in-browser engine (Stage 5) reproduces them with only the
  refueling layer on: 89 jets, 277 tankers (+2%: tie-breaks in track clustering), tested in `tests/js/stage5.test.js`.

### Stage 4 hand checks

- SR-71 burn (fuel model on SR-71 numbers): hand 16.3–20.0 t/h published vs simulation 17.4 t/h (-4.0%). Same drag-power formula with SR-71 mass, L/D 6, efficiency 0.36 at Mach 3.2; published 36,000–44,000 lb/h.
- Refuels on the routes: hand 453 vs simulation 480 (+6.0%). (Delivery cruise 388 h - 140 sectors x 38 min on the take-off tank) / 39.6 min of cruise per refill.
- Tanker sorties: hand 259 vs simulation 318 (+22.8%). 518 refuels / 2 per sortie (110 t // 36.9 t = 2: three fills need 110.8 t). Extra sorties come from the first tanker on each of 135 tracks and the one boom.

### Stage 4 sanity checks (shown in the app)

- No aircraft runs out: lowest fuel at a tanker 4.00 t, at landing 4.01 t (reserve 4 t).
- Special fuel balances: loaded + transferred = burned + left (error 2e-16).
- No tanker runs dry or exceeds endurance; every boom transfer is within the boom rate; 0 visits outside the window.

## Stage 5 — Realism layers

The night is now simulated in the browser (`web/js/sim/engine.js`, in a Web Worker) so each layer can be
switched on and off. Layer 1 is the real-data route from Stage 3. Layers add in `layers.order`; the app
shows each one's share of the fleet. Inputs: `pipeline/build_inputs.py` (base candidates, corridors, winds).

### A22. Present release (`layers.present_release.*`, layer 2)

| Value | Number | Source | Range | Sensitivity |
|---|---|---|---|---|
| Glider L/D, hypersonic | 2.5 | estimate (HTV-2 class boost-gliders are quoted at 2.5–3.5) | 2–4 | high: down-range scales linearly |
| Glider L/D, subsonic | 5 | estimate (small finned glider) | 3–8 | low |
| Switch to subsonic | Mach 1.2, 15 km | estimate | | low |
| Cross-range / down-range | 0.35 | estimate (lifting-body gliders 0.2–0.5) | 0.2–0.5 | sets lane spacing |
| Release rate limit | 1,000 presents/s | magic-adjacent estimate (belly doors) | 300–3,000 | medium: dwell over cities |
| Lane cluster size | 1.0° | chosen so p99 reach 126 km < cross-range 182 km | 0.5–1.5° | medium |

- Energy-height glide: E = h + V²/2g = 186.7 km at release; range = L/D × ΔE in two phases.
  **Result: 520 km down-range, 182 km cross-range, 35.1 min to the ground.** Jets release 35 min early.
- Route: 15,753 lane clusters (1.6 M km). Homes farther than the cross-range from the path get a sidestep (5 clusters, 78 km).
- Turns: 17% of lane turns are tighter than a 2 g turn radius (188 km) minus the gliders' spare reach; those
  are flown as wider loops, adding 481 k km. Dwell over dense clusters to hold 1,000/s: 1,802 jet-minutes.

### A23. Sonic booms (`layers.sonic_boom.*`, layer 3)

- Method: Carlson's simplified sonic-boom prediction (NASA TP-1122, 1978):
  Δp = Kp·Kr·√(p_v·p_g)·(M²−1)^⅛·h^(−¾)·l^(¾)·Ks. Kr 2.0 (ground reflection), Kp 1.0 at cruise.
- Shape factor Ks is calibrated, not guessed: the SR-71 at Mach 3 and 80,000 ft measured about 0.9 psf
  (NASA Dryden fact sheet FS-016) gives **Ks = 0.141**.
- **SR-72S at Mach 6, 24 km: 54 Pa (1.13 psf).** Concorde was 1.9–2 psf; the X-59 target is about 75 PLdB (~0.3 psf).
- Limit over populated areas: 15 Pa (0.31 psf, X-59-like; estimate, range 10–30 Pa). Populated = cluster
  density ≥ 5 people/km² (estimate, range 1–20). Sensitivity: very high, see the results.
- Option (b) "slow": over populated clusters jets cruise at Mach 1.1 at 18 km, below the Mach cutoff (a_ground/a_alt = 1.153),
  so the boom refracts upward and never reaches the ground (L/D 7, η 0.30; estimate).
- Option (a) "magic": suppression, no cost.

### A24. Heat (`layers.heat.*`, layer 4)

- Stagnation temperature T0 = T(1 + 0.2M²) = **1,809 K** at Mach 6, 24 km; recovery (r = 0.89) 1,634 K.
- Acreage skin in radiative equilibrium (emissivity 0.85, flat-plate Reynolds-analogy heating at 10 m, 88 W/m²K): **1,026 K (753 °C)**.
  For comparison, X-15 Inconel X skin saw about 1,200 °F (650 °C) peaks; SR-72S needs similar hot structure (estimate).
- Inner structure soaks to 55% of the skin rise (663 K), cools with τ = 25 min in the landing glide (446 K), then
  needs **30 min** on the ground (τ 30 min) to reach 330 K for handling (estimates; range 15–60 min). Adds 30 min to every turnaround.

### A25. Crew limits (`layers.crew.*`, layer 5)

- Duty ≤ 12 h including 60 min preflight and 30 min debrief (brief; real military limits are 12–16 h basic crew).
- Two elves per SR-72S, three per KC-25 (estimate). Sectors, tanker sorties and repositioning flights are cut to fit.

### A26. Refueling overhead (layer 6) — Stage 4 model, with booked transfers

- Each refuel books what the jet actually needs, at the boom rate. Switching between fast and quiet cruise refuels first
  if the change would drop the jet below the new condition's bingo fuel.

### A27. Weather (`layers.weather.*`, layer 7)

- **Real:** GFS forecast for 24–25 Dec 2026 from the Open-Meteo API (`api.open-meteo.com`, GFS 0.25° sampled on a 5° grid,
  3-hourly). Winds at 30 hPa (cruise, ~24 km) and 400/300 hPa (refuel level); CAPE. Cached in `data/raw/winds/`.
  Note: this is a forecast fetched on 21 Dec; rerun `build_inputs.py` closer to the night to update it.
- Wind adds or subtracts its along-track component from the TAS on every leg. Mach 6 is ~36× the wind, so the effect is small (77 jet-minutes lost tonight).
- Tanker tracks are flagged for **storms** (CAPE > 1,000 J/kg) and **turbulence** (shear 400–300 hPa > 8 m/s per km; estimate, range 5–12).
  They are flagged, not moved (Stage 6 can re-site them).

### A28. Airspace (`layers.airspace.*`, layer 8)

- Eastbound 24 km, westbound 25 km (semicircular rule); up to 4 more levels 500 m apart (estimate).
- Separation: 20 km horizontal on the same level (estimate; oceanic airliners use 50–30 NM procedurally), checked every 30 s,
  conflicts resolved by moving jets to other levels.
- Tanker tracks stay 150 km + half a racetrack clear of airline corridors. The corridors are simplified polylines in
  `data/airspace/oceanic_corridors.json` (NAT, NOPAC, PACOTS, EUR-SAM, WATRS and others; drawn from public route charts; estimate of position ±200 km).
  A track is moved only as far as every jet's glide allows; 9 of 173 tracks could not clear fully (they refuel at 7.6 km, below airline levels).

### A29. Spares and failures (`layers.spares.*`, layer 9)

- 30% spares (brief) for jets and tankers.
- In-flight failure 0.4% per flight hour (estimate; rate for a new hypersonic type, range 0.1–1%), exponential, seeded (20261224).
  A failed jet aborts to the nearest base and is grounded. Up to two spares take over its remaining clusters, one from each end.
- 30 min from call to launch (estimate). Homes a spare cannot reach in their window count as missed.
- Spares keep covering the gaps a failed jet leaves (up to 8 sorties per failure), and can fly again after landing and
  turnaround. Every base with departures holds at least one.
- **Planning reserve:** a failure in a sector's last hour would leave homes no ground spare can reach before the window
  closes. So each sector's deliveries end early by its longest spare call-out: 30 min launch + take-off and climb (27 min)
  + transit from the nearest base + 5 min margin (`reserve_margin_min`; estimate). Mean 64 min, longest 86 min.
  This costs 50 SR-72S (385 → 435) and in return **no homes are missed on any of 40 failure seeds tested**
  (without it, 0.001–0.012% of homes were missed on 2 of 4 seeds).

### A30. Reindeer (`layers.reindeer.*`, layer 10)

- Ceremonial: the original sleigh flies a seeded wander that follows local midnight (±35° latitude). Delivers nothing. Magic.

## Stage 5 results (all layers on, sonic boom option b)

| Layer added | SR-72S | Spares | KC-25 (incl. spares) | Flight elves |
|---|---|---|---|---|
| None (Stage 3 route, bases, transit, turnaround; unlimited fuel) | 44 | 0 | 0 | 132 |
| + Present release | 45 | 0 | 0 | 132 |
| + Sonic booms (slow down) | 368 | 0 | 0 | 970 |
| + Heat | 374 | 0 | 0 | 972 |
| + Crew | 374 | 0 | 0 | 1,266 |
| + Refueling | 387 | 0 | 157 | 1,809 |
| + Weather | 385 | 0 | 158 | 1,824 |
| + Airspace | 385 | 0 | 158 | 1,829 |
| + Spares (incl. planning reserve) | 435 | 131 | 199 | 1,925 |
| + Reindeer | 435 | 131 | 199 | 1,925 |
| All layers, option (a) magic boom suppression | 109 | 33 | 370 | 1,285 |

- **Sonic booms dominate.** 78% of the route is over clusters above 5 people/km²; at Mach 1.1 jets fly 5.5× slower there.
  With option (a) the fleet is 142 SR-72S + 370 KC-25; with (b) 566 + 199 (spares included). Option (b) needs fewer tankers because
  quiet cruise burns far less fuel per hour.
- 10 failures tonight, 10 spare sorties, 11 of 131 spares used (one more replaces a grounded jet); **no homes missed**.
- 709 jet crews and 169 tanker crews (1,925 flight elves, after Stage 6 allows a second duty after 10 h rest); longest duty within 12.0 h.

### Stage 5 hand checks (shown in the app)

- Glider down-range: 2.5 × (186.7 − 21.4) + 5 × 21.4 = 520.2 km vs simulation 520.2 km.
- SR-72S boom scaled from the SR-71's 0.9 psf: √(p ratio) × (35/8)^⅛ × (h ratio)^−¾ × (l ratio)^¾ = 1.135 psf vs simulation 1.135 psf.
- Stagnation temperature: 220.65 × (1 + 0.2 × 36) = 1,809 K vs simulation 1,809 K.
- SR-71 burn and tanker sorties (Stage 4 checks) recomputed from the engine run.

### Stage 5 sanity checks (shown in the app)

- Fuel: lowest at a tanker 4.00 t, at landing 4.04 t (reserve 4 t); conservation error 2e-16; every refuel point within its own glide of the track.
- Crew: 0 over the limit. Release rate peak 1,000/s. Separation: 6 close pairs, 0 left. 0 visits outside the window.
- Every home delivered despite the failures.
- Warnings: 8 tracks near corridors, 5 in storms, 13 in turbulence; 17% wide turns.

## Stage 6 — Support fleet

Computed in `web/js/sim/support.js` from each simulated night (the aircraft positions every 30 min, the tanker
tracks, the transit legs, the bases and the crew schedule). All values in `scenario.json` under `support`.
Comparisons with real aircraft were looked up (sources at the end of this section).

### A31. E-25 Polaris — command and airspace control (`support.e25`)

| Value | Number | Real comparison | Source | Sensitivity |
|---|---|---|---|---|
| Span | 45 m | E-3 Sentry 44.4 m | real (USAF fact sheet) | none (display) |
| Cruise | Mach 0.75, 800 km/h | E-3 about Mach 0.6-0.7 on station | estimate | low |
| On station | ≤ 12 h, one KC-25 top-up past 9 h | E-3: more than 8 h unrefuelled | brief / real | medium |
| Region radius | 2,000 km | E-3 radar more than 400 km low-level; the rest through the Tinsel datalink, like an oceanic control sector | estimate, 1,000-3,000 km | **high**: count ~ 1/radius |
| Aircraft per mission elf | 6 (48 per E-25) | AWACS weapons directors run a few flights each | estimate, 4-10 | medium |
| Crew duty | 16 h augmented, 11 aboard | USAF augmented crews 16-24 h | real | low |

- Model: every 30 min, the fewest E-25 stations (capacitated greedy cover) such that every airborne SR-72S and KC-25
  is within the region radius and no E-25 controls more than 48. Stations are kept where possible; E-25s move at
  800 km/h between steps, new ones launch from the nearest base, and a fresh E-25 takes over (30 min overlap) when the
  on-station slice or crew duty runs out. Sorties are then chained into aircraft with a 3 h turnaround and repositioning.
- Brief said "one per region at all times": a fixed region map does not fit a night whose traffic sweeps west at up to
  1,670 km/h, so the regions move with it. A first try with fixed radar-sized regions (550 km) needed 545 E-25s.

### A32. RQ-24 Snowglobe — weather scout (`support.rq24`)

- Real: RQ-4B Global Hawk span 39.8 m, 60,000 ft, 310 kt (574 km/h), more than 34 h (USAF fact sheet). Brief: 40 m, 18 km, 30 h.
- Jobs: every tanker track and every 10° cell of the route, each scouted between 120 and 60 min before its first use
  (dwell 20 min over a track, 15 min over a route cell). Drones are routed greedily (nearest drone that can make the
  window and still get home within 30 h; otherwise a new launch from the nearest base).
- Sensitivity: the 10° scouting cell (estimate) drives the count: 5° cells need 337 drones, 10° 156, 15° 107.
- Two remote operators per drone per 12 h shift (estimate).

### A33. Tinsel relay network (`support.tinsel`)

- Real: Airbus Zephyr, about 25 m span, flights of 64 days (2022) and 67 days (2025) at about 23 km. Brief: 25 m, 20 km, weeks aloft.
- Link radius 400 km (estimate, 300-600 km). Line of sight from 20 km reaches 505 km to the ground and 816 km to a
  tanker at 7.6 km; 400 km leaves margin. **Sensitivity high:** count ~ 1/radius².
- Model: greedy set multicover so every route point, transit leg (sampled every 250 km), tanker track and base is
  within 400 km of at least 2 relays (backup overlap). Candidates are the points themselves and a 2° lattice. Checked
  exactly on every point afterwards. 15% spares for losses over the weeks aloft (estimate).

### A34. C-26 Sleighlifter — heavy cargo (`support.c26`)

- Real: C-17 payload 77.5 t, Mach 0.74, about 1,064 m runway (USAF fact sheet). Brief: 80 t, Mach 0.7, 1,200 m; ski
  version like the LC-130.
- Pre-season (42 days, 16 flying hours a day per aircraft): each forward base gets the night's fuel + 20% reserve,
  25 t of kit per SR-72S and 10 t per KC-25 based there, and its flight crews (150 kg per elf with kit), all by air from
  North Pole HQ. 4 more on standby on the night. **Preliminary:** Stage 7 adds production sites and supply ships, which
  will move most of the fuel and cut both the fleet and the 114 kt of jet fuel the C-26s burn hauling it from the Pole.

### A35. HH-28 Guardian — search and rescue (`support.hh28`)

- Real: V-22 Osprey cruise 241-266 kt (446-493 km/h), probe refueling, 5 h or more with auxiliary tanks. Brief: 500 km/h, 3 h response.
- Reach = 500 km/h × (3 h − 15 min to launch) = **1,375 km**.
- Model: greedy set cover of every route point and transit leg by standby sites chosen from the bases and land cells
  (bases slightly preferred), 2 HH-28s per site (one on alert, one backup; estimate). Points no land site can reach
  get airborne alert orbits, flown in 5 h sorties for as long as traffic is near (KC-25 top-up where the transit is long).

### A36. C-27 Sugarplum — crew shuttle (`support.c27`)

- Business-jet class (estimate): 12 seats, 850 km/h, 6,000 km range with a 60 min fuel stop beyond it, 40 min boarding allowance.
- Crew model (also changes layer 5): a crew may start a second duty after **10 h rest** (FAA Part 117 minimum; USAF crew
  rest is 12 h), at its own base or carried by a C-27 to another one. The night is about 33 h, so only a few crews get a
  second duty (2 with all layers on); the C-27 fleet is those shuttles plus 4 on standby to move a crew wherever a jet
  needs one. Crews deploy to their bases weeks ahead on the C-26 flights and go home in the recovery week (Stage 7).

## Stage 6 results (all layers on, sonic boom option b; option a in brackets)

| Aircraft | Fleet | Spares | How it is sized |
|---|---|---|---|
| E-25 Polaris | 119 (97) | 36 | peak 20 on station, 163 sorties |
| RQ-24 Snowglobe | 156 (158) | 47 | 492 scouting jobs, none late |
| Tinsel relays | 1,543 (1,476) | 232 | double cover of 24,514 points |
| C-26 Sleighlifter | 25 (20) | 8 | 58,196 t in 740 trips over 42 days |
| HH-28 Guardian | 203 (203) | 1 | 100 sites (23 at bases) × 2, plus 3 alert orbits |
| C-27 Sugarplum | 6 (8) | 2 | 2 crew swaps, 4 on standby |

- 2,052 support aircraft (1,962 with option a) + 326 spares; 3,417 elves aboard crewed support aircraft and 312 drone operators.
- KC-25 contacts for support aircraft: 23 (E-25 sorties over 9 h, far HH-28 orbits). Not yet added to the KC-25 fleet (Stage 7 logistics).
- The E-25 count is the most uncertain: it scales with the region radius and the controller capacity.

### Stage 6 hand checks (shown in the app)

- HH-28 reach: 500 × (3 − 0.25) = 1,375 km vs simulation 1,375 km.
- C-26 trips: 58,196 t / 80 t = 727 vs simulation 740 (+1.7%: whole trips per base, 30 bases).
- E-25 at the busiest moment: airborne aircraft / 48 is the floor; the simulation needs more because of geography.

### Stage 6 sanity checks (shown in the app)

- **Every route point is inside rescue range:** farthest point 1,333 km from an HH-28 site or orbit (reach 1,375 km).
- Every airborne SR-72S and KC-25 is within an E-25 region at every 30-min step; E-25 crews within 16 h.
- Every point linked to at least 2 Tinsel relays (0 short).
- Every tanker track and route cell scouted in time (0 late); no RQ-24 over 30 h.
- Every crew shuttle arrives a full rest before the crew's duty.

### Sources looked up for Stage 6

- E-3 Sentry: [USAF fact sheet](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104504/e-3-sentry-awacs/), [Tinker AFB fact sheet](https://www.tinker.af.mil/About-Tinker/Fact-Sheets/Display/Article/384781/e-3-sentry-awacs/)
- RQ-4 Global Hawk: [USAF fact sheet](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104516/rq-4-global-hawk/)
- Airbus Zephyr: [Wikipedia](https://en.wikipedia.org/wiki/Airbus_Zephyr), [FlightGlobal on the 67-day flight](https://flightglobal.com/aerospace/aalto-buoyed-by-zephyrs-record-67-day-flight-despite-vehicles-loss/162847.article)
- V-22 Osprey: [Bell Boeing V-22](https://bellflight.com/military/bell-boeing-v-22), [CV-22 USAF fact sheet](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104531/cv-22b-osprey/)
- C-17 and FAA rest from earlier knowledge (C-17 USAF fact sheet; 14 CFR Part 117).

## Stage 7 — Logistics and things going wrong

Code: `web/js/sim/logistics.js` (one night's logistics, run after the support fleet) and `web/js/sim/montecarlo.js`
(random events and many nights, run in the Web Worker after the breakdown). Numbers in `scenario.json` → `logistics.*`
and `events.*`.

### A37. Fuel supply chain (`logistics.supply`)

- **Production sites:** 4 hidden coastal sites (magic: Santa makes his own fuel), placed by a greedy k-median over coastal
  land cells, weighted by each base's fuel need. With all layers on they land in Arctic Russia, Colombia, Papua New Guinea
  and the Red Sea coast.
- **Ships:** medium-range product tankers, 40,000 t at 26 km/h (14 kn), 2 days per port call (real class figures: MR tankers
  are about 45,000 DWT and cruise at 13–15 kn). Sea distance = great circle × 1.35 for coasts in the way (estimate, range
  1.1–1.6). Fuel ships over 30 days of the pre-season; ships = ship-days / 30.
- **Inland legs:** a base more than 50 km from its port gets its fuel by C-26 from the port. Kit and elves fly from HQ
  (Stage 6 tonnage minus fuel). This replaces Stage 6's "every tonne from HQ" C-26 sizing.
- **Storage (estimate):** 4,000 t special fuel and 3,000 t jet fuel at a forward base, 60,000 t of each at HQ (large air
  base tank farms hold 5–40 kt). Each base starts with tonight's need + 20% reserve, capped by storage. A base that would
  go below its reserve calls a C-26 top-up from its port (lands 30 min before the draw). With all layers on, one base
  (FOB-RUS-2, 4,223 t of special fuel) needs 13 top-ups.
- Special fuel (SR-72S, and what KC-25s pass to it) and jet fuel (KC-25 own burn, E-25, RQ-24, ferries) are tracked separately.
- Support KC-25 contacts (23, from Stage 6) are added as one tanker each (conservative: they are scattered); the low
  bound, if one tanker could serve several in turn, is shown too.

### A38. Bases (`logistics.bases`)

- Parking 160 at a forward base, 800 at HQ (estimate; large air bases hold 100–200 aircraft). Spares, HH-28s and standby
  aircraft are parked all night.
- Bays: 24 cool-down (SR-72S only) and 40 service bays at a forward base, 80 of each at HQ (estimate: sized so the busiest
  base, about 20 cool-downs and 38 services at once, never queues). A landing jet goes through cool-down then service; if
  every bay is full it waits (FIFO). A queue that would delay a planned departure is reported; none does.
- **De-icing:** bases north of 45° (or south of −60°) are cold in December: 15 min de-icing per departure (airliners
  5–20 min), now part of the planned turnaround (so the engine's fleet includes it), fluid per departure by type (estimate,
  a 747 uses 1,500–4,000 L). 7 cold bases with all layers on.
- **Runways:** every hidden base has 3,200 m (10,500 ft); the SR-71 used about 3,000 m runways; HH-28 is a tiltrotor.
- Power and heat: 4 kW per elf and 30 kW per parked aircraft at a cold base, 1.5 and 10 kW at a warm one (estimate).

### A39. Maintenance and parts (`logistics.maintenance`, `logistics.parts`)

- Maintenance man-hours per flight hour: SR-72S 150 (the SR-71 needed "hundreds"; range 50–300, the largest single
  people driver), KC-25 15, E-25 25, RQ-24 10, HH-28 20, C-26 15, C-27 4 (estimates by class; B-2 about 25, F-16 about 19).
- Turnaround teams of 10 (SR-72S) and 6 (KC-25) on top. 12 h shifts, 75% productive, each elf works 2 shifts in the
  night's operation (about 33 h).
- Parts (estimate rates): combined-cycle engine 0.002 per flight hour, heat-shield panel 0.25 per Mach 6 flight hour,
  tyre 0.12 per landing, avionics 0.03 per flight hour, KC-25 engine 0.0004 per flight hour, boom 0.004 per contact,
  E-25 radar panel, HH-28 gearbox. Stocked to the 99.9% Poisson level, so running out tonight has under 0.1% chance.
- Rehearsals: 2 full-dress rehearsals at 25% of the night's flying, plus 2 qualification sorties of 2 h per SR-72S and
  KC-25 crew. Recovery week: 400 h inspection per SR-72S, 60 per KC-25, 80 per E-25.

### A40. People, food, housing (`logistics.people`)

- Flight crews from the engine and Stage 6; C-26 crews 4 per aircraft, two crews each.
- Planners 0.04 per sector + 10, 30 forecasters, 5 controllers per base per shift, 0.03 network staff per Tinsel relay per
  shift, medics 1 per 50 elves (+1 per base), cooks 1 per 50 elves (estimates).
- 2 meals and 6 cookies per elf per shift (brief). Beds = elves on the base. Reindeer: 9 × 5 kg of lichen a day over the
  season (real: reindeer eat 4–8 kg a day).

### A41. Timeline

- Day −42 (12 Nov): bases open; kit and setup flights in the first two weeks; crews deploy days −21 to −14 (on C-26s).
- Fuel ships days −35 to −6; inland C-26 fuel legs days −33 to −4; Tinsel launched days −23 to −10 (1–14 Dec).
- Rehearsals days −14 and −7. Christmas Eve: the night's C-26 top-ups. Recovery: aircraft home days +1 to +3, Tinsel
  recovered by day +7.
- The busiest C-26 days are the base setup (day −33 to −29: about 36 flights a day); the busiest fuel shipping is days
  −35 to −6 (about 1 ship arriving and 2,200 t a day).

### A42. Cost, for fun (`logistics.cookies`)

- 400 cookies per tonne of fuel, 250 per flight hour, 10 per elf duty hour, 2,000 per spare part. Fuel includes the
  C-26 airlift, rehearsals and the E-25s. Magic numbers.

### A43. Random events (`events.*`)

| Event | Rate (estimate) | Response |
|---|---|---|
| SR-72S breakdown | 0.004 per delivering flight hour (as layer 9) | The engine's own spare logic: the nearest free spare picks up at the failure point; gaps are filled from the far end, each spare obeying fuel, crew duty and the window. |
| Crew ejection | 5% of breakdowns | HH-28 from the nearest site or alert orbit: launch 15 min + distance at 500 km/h. |
| KC-25 breakdown | 0.002 per flight hour | Spare KC-25 launches in 45 min. A jet waits up to 20 min on its reserve; longer, it aborts and a spare SR-72S takes over. |
| Base closed by a storm | 8% per cold base, 2% per other base, 3–10 h | Forecast 6 h ahead: its sectors are flown by spares from open bases (not before the planned start), its tanker sorties launch from the nearest open base (late only if the extra transit exceeds the forecast lead), landings divert. |
| Tinsel outage | 0.5 a night, 1,500 km region, 30–120 min | Tanker joins in the region by voice, 10 min slower each. |
| Naughty/nice change | 2 × 10⁻⁵ per home (about 7,300 a night), half nice | Before the jet passes: applied. After: a nice child goes on the zone's mop-up run if the change is more than 60 min before the window ends; later changes go on next year's list. Naughty children who already got a present keep it. |

- A night is **perfect** if every home's present lands inside its window. Homes late are counted by UTC offset.
- The Monte Carlo replans the night without the seeded layer-9 failures, then draws all events afresh per night (500 nights,
  seed 1225). Spares are placed at the bases in the plan's proportions.
- **Spare search:** 4,000 nights at each spare share from 0% to 40% (SR-72S and KC-25 spares scaled together).

### A44. What the Monte Carlo does not model

- Failures during transit to the first home (a spare launches from base before the sector starts: no delay).
- Second failures of a spare jet; crew-duty effects of storm diversions (a C-27 moves crews).
- Correlated storms (one storm closing several nearby bases).

## Stage 7 results (all layers on, sonic boom option b)

- **Fuel:** 45,600 t special fuel + 10,400 t jet fuel tonight (+20% reserve), in 31 voyages from 4 production sites:
  22 ships. C-26: 12 for the pre-season airlift (786 inland fuel legs, 174 kit flights), 13 for tonight's top-ups at one
  base: 13 C-26s in all (Stage 6 said 25 when everything flew from HQ). The pre-season C-26 airlift burns 37,000 t of jet fuel.
- **KC-25:** 153 scheduled + 23 for support contacts + 46 spares.
- **Bases:** busiest base 48% of its parking at peak; no bay queue delays a departure; no base below its reserve or over storage.
- **People:** 48,500 elves: 5,764 flying (1,424 SR-72S, 507 KC-25, 1,793 E-25, 1,612 HH-28, 312 drone operators, 104 C-26,
  12 C-27), 40,400 ground crew, 310 controllers, 950 medical staff, 919 cooks, 93 network staff, 38 planners, 30 forecasters.
- **Food and power:** 188,000 meals and 564,000 cookies tonight, 47,000 beds, 126 MW, 790,000 L of de-icing fluid at 7 cold bases.
- **Maintenance:** 706,000 elf-hours for 7,900 flight hours (SR-72S 654,000); 1,360 parts expected, 1,571 stocked
  (1,090 heat-shield panels expected, 1,193 stocked). Rehearsals 6,100 flight hours and 116,000 t of fuel; recovery
  inspections 249,000 elf-hours.
- **Monte Carlo (500 nights):** 500 of 500 perfect (95% CI 99.2%–100%). Average night: 12.8 jet breakdowns, 0.78 tanker
  breakdowns, 0.6 ejections (slowest rescue 2.8 h, inside the 3 h target), 1.06 storm closures, 0.53 outages, 7,272 list
  changes (403 nice children on 22 mop-up runs, 1,389 on next year's list).
- **Spares for 99.9%:**

| Spare share | SR-72S + KC-25 | Perfect nights (4,000) | Homes late, average |
|---|---|---|---|
| 0% | 0 + 0 | 0% | 5,890,000 |
| 5% | 22 + 8 | 60.8% | 295,000 |
| 10% | 44 + 16 | 93.4% | 24,800 |
| 15% | 66 + 23 | 98.0% | 2,480 |
| 20% | 88 + 31 | 99.5% | 378 |
| 25% (24–26) | 106–114 + 37–40 | 99.7–99.8% | 93–114 |
| **30%** | **132 + 46** | **99.90%** | 79 |
| 35% | 154 + 54 | 99.93% | 4 |
| 40% | 176 + 62 | 99.95% | 0 |

  The brief's default 30% (held tonight) is exactly the smallest share that reaches 99.9% on the point estimate; being
  95% sure of 99.9% needs more nights than 4,000 per level (the interval at 40% still starts at 99.82%).

### Stage 7 hand checks (shown in the app)

- Supply ships: voyages × (2 × average sea leg / 26 km/h + 4 days in port) / 30 days, against the simulation's per-base sum (shown in the app with both values).
- SR-72S maintenance: 4,360 flight hours × 150 = 654,000 h vs simulation 654,000 h (sum per landing).
- Heat-shield panels: 4,360 h × 0.25 = 1,090 vs simulation 1,090; stock 1,193 vs mean + 3.1√mean = 1,192.

### Stage 7 sanity checks (shown in the app)

- **No base over its fuel storage or below its reserve**, special fuel and jet fuel separately.
- **No base over its parking**; no departure late because the bays were full.
- Every runway long enough for every type.
- The Monte Carlo reaches 99.9% with the spares held.
- Tests: `tests/js/stage7.test.js` (queue, peak, Poisson quantile, Wilson interval, fuel balance, storage and parking,
  quiet nights perfect, determinism, spares help, failure counts against the rate).

### Sources looked up for Stage 7

- SR-71 maintenance "hundreds" of man-hours per flight hour: [Air Force Magazine, Feb 1998](https://www.airandspaceforces.com/PDF/MagazineArchive/Magazine%20Documents/1998/February%201998/0298blackbird.pdf); fuel leaks drove it "sky high": [Smithsonian interview with Don Campbell](https://www.smithsonianmag.com/air-space-magazine/don-campbell-180964338/).
- B-2 about 25 and F-16 about 19 MMH/FH: [StrategyPage 2010](https://www.strategypage.com/htmw/htcbtsp/20101203.aspx), [StrategyPage 2009](https://www.strategypage.com/htmw/htmurph/20091029.aspx).
- MMH/FH definition: [IEEE](https://technav.ieee.org/topic/maintenance-manhours-per-usage-time/).
- Product tanker size and speed, reindeer feed, de-icing volumes: from earlier knowledge (MR tanker class; reindeer 4–8 kg/day; airliner de-icing 5–20 min).

## Stage 8 — Aircraft viewer

Code: `web/viewer.html`, `web/js/viewer/models.js` (models), `web/js/viewer/viewer.js` (scene, cards, refueling view).
Each model is built near its real proportions and then fitted exactly to the length, span and height below (the fit
changes no axis by more than 15%). Fleet sizes on the cards come from a run of the night in the viewer's own worker.

### A45. Sizes (`viewer.*`)

| Type | Length | Span | Height | Compared with |
|---|---|---|---|---|
| SR-72S | 33 m | 17 m | 5.6 m | SR-71: 32.7 × 16.9 × 5.6 m (real) |
| KC-25 | 25 m | 60 m | 5.5 m | B-2: 21 × 52.4 × 5.2 m, scaled to the brief's 60 m span |
| E-25 | 20 m | 45 m | 5 m | brief span; length from B-2 proportions (estimate) |
| RQ-24 | 14.5 m | 40 m | 4.7 m | RQ-4 Global Hawk: 14.5 × 39.9 × 4.7 m (real) |
| Tinsel | 4 m | 25 m | 1.5 m | Airbus Zephyr: 25 m span (real); length and height estimates |
| C-26 | 45 m | 62 m | 15 m | blended wing for 80 t; C-17: 53 × 51.8 × 16.8 m (estimate) |
| HH-28 | 17.5 m | 25.8 m | 6.7 m | V-22: 17.5 m long, 25.8 m with rotors turning, 6.7 m high, 11.6 m rotors (real) |
| C-27 | 20.4 m | 19.2 m | 6.5 m | Gulfstream G280 class: 20.4 × 19.2 × 6.5 m (real) |

- Person 1.75 m; elf 1.2 m (magic); reindeer 1.9 m long, 1.1 m at the shoulder (real: 1.6–2.1 m, 0.85–1.35 m).
- Boom 14 m from pivot to nozzle at contact, 30° below the tanker (estimate: the KC-135 fact sheets give the aircraft,
  not the boom; booms work at about 20–40°). The SR-72S receptacle is on the spine behind the cockpit, as on the SR-71.
- The refueling card uses the Stage 4 cycle: 14.8 min glide, 5 min join, 10.3 min on the boom passing 37 t at
  3,600 kg/min, 20.6 min climb: 50.7 min.

### Stage 8 checks

- Tests (`tests/js/stage8.test.js`): every model's measured length, span and height equal the scenario values, sitting
  on the ground; the SR-72S is 33 m and the KC-25 spans 60 m; person, elf and reindeer sizes.
- Hand check: boom tip offset = (−L cos a, −L sin a) from the pivot, against the model's tip position (exact).
- Hand check: SR-72S true air speed at Mach 6 and 24,000 m = 6 × 297.7 m/s = 6,431 km/h (card) — the speed of sound
  from the standard atmosphere at 24 km, as tested in Stage 1.
- Browser: no errors; whole line in view; clicking a model or card focuses it; refueling view and goggles work.

## Stage 9 — Dashboard and polish

- **Mission tiles** at the top of the panel: homes, SR-72S and KC-25 (including the support tankers) with spares,
  support aircraft (C-26 as refined in Stage 7), elves, fuel, chance of a perfect night (Monte Carlo), cost in cookies.
- **Right now:** aircraft on the ground split into SR-72S cooling down, aircraft being serviced, and parked or on
  standby (from the Stage 7 bay queues, every 30 min); ground crew at work = aircraft in service × the turnaround team
  (10 per SR-72S, 6 per KC-25), next to the ground elves on shift; regions (UTC offsets) whose window has closed with
  homes undelivered from tonight's seeded failures, and the share of Monte Carlo nights where any region missed.
- **Logistics view:** the "Base fuel now" globe layer colours each base by its special-fuel stock against storage
  (sequential blue, bright = full); clicking a base shows fuel, parking, open bays and cool-downs at the current time;
  the per-base charts, the season timeline and the Monte Carlo results are in the Stage 7 sections.
- **Save / load:** saves the whole scenario (with the current toggles and slider) as JSON. A loaded file must contain
  every tunable value of the default `scenario.json` with the same kind of value, or it is refused with the names of
  the missing or mistyped values. Reset goes back to `scenario.json`.
- **Mission summary:** one page, A4 landscape at 150 dpi (1754 × 1240 px PNG): the globe at the moment of export, the
  headline numbers, the fleet by type with spares, the spare curve from the Monte Carlo, and the sanity checks (failures
  and warnings first).

### Stage 9 checks

- Tests (`tests/js/stage9.test.js`): a saved scenario round-trips; missing and mistyped values are named; a non-scenario
  is refused; bays in use never exceed the bays and parking never exceeds the spots at any 30-min step; fuel stock stays
  between the reserve and storage.
- Hand check: total cool-down time sampled every 30 min against SR-72S landings × cool-down minutes (within 10%: sampling).
- Browser: no errors; dashboard tiles live; base fuel layer; export draws the page; loading a modified scenario
  (magic boom) re-runs the night (109 + 33 jets); a bad file is refused.

## Visual pass — terminal HUD, call signs, event feed, models

The visual pass changes no simulation numbers: the engine, the scenario's physics values and every result are the
same as after Stage 9. It changes how the night is shown, and these five viewer sizes (`viewer.*`, used only by the models):

| # | Value | Before | Now | Source / range |
|---|---|---|---|---|
| A46 | SR-72S span | 17 m | **18 m** | Visual pass brief (~18 m); SR-71 16.9 m. Viewer only. |
| A47 | C-26S span | 62 m | **65 m** | Brief (~65 m); C-17 51.7 m, An-124 73.3 m bracket it. Viewer only. |
| A48 | HH-28 rotor diameter (new) | — | **11.5 m** | Brief (~11.5 m); V-22 11.6 m, V-280 10.7 m. Span with rotors stays 25.8 m. |
| A49 | Person height | 1.75 m | **1.8 m** | Brief. Scale figure only. |
| A50 | Reindeer shoulder height | 1.1 m | **1.2 m** | Brief; large male reindeer are about 1.1–1.4 m at the shoulder. Scale figure only. |

Not changed: the brief gives the C-26S a crew of 3; `logistics.people.c26_crew` stays at 4 because the Stage 7 people
totals use it. The model has three flight-deck seats' worth of windows; the card shows the scenario value.

- **Look: what a mid-1980s IBM PC with an EGA card could show.** The 3D views (globe, aircraft viewer, refuel
  close-up) are drawn into a 640-column, 350-line framebuffer (EGA, 1984), each pixel snapped to the 16 EGA colours
  with 4x4 ordered (Bayer) dithering (`web/js/crt.js`). No photo textures are shown: the Blue Marble and city-lights
  images are read only as data (a land/sea/ice mask and where the lights are) and drawn as flat EGA fills and dots.
  Aircraft are hidden-line wireframes, like *Elite* (1984). Night vision is a monochrome green screen, as on a mono
  monitor. Text uses the IBM EGA 8x14 ROM font (VileR's Ultimate Oldschool PC Font Pack, CC BY-SA 4.0, in
  `web/fonts`) at 14 px or exactly 2x, only EGA colours, no translucency, no rounded corners, code-page-437 glyphs
  (►, ║, √). A CRT shader imitates the tube without adding colours: barrel curvature, a beam profile on each of the 350
  lines, an aperture grille, phosphor glow, vignette and a slight flicker; the text panels get scanlines. Pointer
  picks and labels are mapped through the curvature. "Scan" turns the tube effects off (the 350-line EGA picture
  stays); "Calm" (reduce motion) stops the flicker, the aurora drift, the auto-orbit and the camera moves.
- **Globe:** a flat EGA map (blue sea, green land, light grey ice, black and dark green at night, yellow city-light
  dots), dark-grey borders, the midnight band as a dithered brown fill with a yellow outline on the zone borders,
  open-window shading in dithered cyan; a dithered green aurora around 67° N; hexagon base markers whose rings blink
  with departures and landings within ±10 min; refueling arcs from each tanker to the jet in contact; C-27 shuttle
  arcs; routes shown only while they are being flown (light grey) or done (dark grey).
- **Call signs, the same on every page and in the feed:** SR-72S `SLEIGH 101` up (engine jet id + 100; spare flights
  numbered after the fleet), KC-25 `MISTLETOE 01`, E-25 `POLARIS 1`, RQ-24 `SNOWGLOBE 01`, Tinsel `TINSEL 001`,
  C-26S `SLEIGHLIFTER 01`, HH-28 `GUARDIAN 01`, C-27S `SUGARPLUM 01`; bases `NPHQ` and `FOB-<country>-<n> (Region)`.
- **Mission clock:** Zulu time ("24 DEC 08:00Z") plus the inhabited UTC offset nearest local midnight and its local
  time. The night runs from the first window opening (22:00 at UTC+14 = 08:00Z on 24 Dec, Kiritimati) to the last
  inhabited window closing (05:00 at UTC−11 = 16:00Z on 25 Dec). UTC−12 (Baker and Howland Islands) closes an hour later
  at 17:00Z but has no homes. Both come from the time-zone data, and both are tested.
- **Alert feed:** built only from the simulation's own events (sector launches, tankers on station, refueling
  contacts and fuel passed, sector completions with their homes, engine faults, spare launches, first and last
  present, milestones every 100 million homes, missed windows) with fixed message templates. Three or more of the same
  launch or arrival within 15 min are grouped ("6 AIRCRAFT LAUNCHED FROM FOB-IDN-1 (11:56Z–11:57Z)"). Clicking a line
  moves the time and the camera to it and selects the aircraft. Scrubbing back rebuilds the feed from the log. The
  seed is fixed, so a replay gives the same feed.
- **Camera modes:** Free (0), Orbit (1), Follow the selected aircraft (2), Refuel cam (3: the real KC-25 and SR-72S
  models hooked up, for a live contact or the next one), Cinematic (4: cuts every 7 s between the first delivery, the
  busiest minute, the first engine fault, the first spare launch and the last delivery, all from the event log).
- **Radar:** a 96 x 96 pixel display of the real aircraft and bases within 1,500 km of the selected one, from the same
  positions as the globe; blips are bright just after the sweep passes and dim afterwards (two palette steps).
- **Sound (off by default):** pings for launches and tankers on station, chimes for cautions and warnings, a low hum,
  sleigh bells every 10 million homes. Only while playing.
- **Models (Visual pass):** rebuilt to the brief: faceted bodies with aligned edges, no round inlets in view on the
  covert types, no antennas, IR-only lights (shown with the night-vision goggles), low-vis grey markings (snowflake
  roundel, tail code NP, fleet number). Candy-cane stripes show only with UV goggles. Moving parts: SR-72S inlet ramp,
  receptacle cover, sack-bay doors; KC-25 boom-bay doors and split drag rudders; HH-28 nacelle tilt and hi-vis rescue
  panels; Tinsel wing flex; C-26S rear ramp and skis. Also the shoebox glider and the original sleigh with nine
  reindeer (four pairs, Rudolph alone in front).

### Visual pass checks

- Tests (`tests/js/visual.test.js`, `tests/js/models_visual.test.js`):
  - the night starts at 08:00Z on 24 Dec at UTC+14 and the last inhabited window closes at 16:00Z on 25 Dec at UTC−11;
  - the homes counter equals the sum over sectors at six times in the night;
  - the SECTOR COMPLETE messages add up to the final total, and delivered plus missed equals all homes;
  - at each completion the counter includes all that sector's homes;
  - every feed line matches a fixed template, in time order; faults in the feed = the engine's failures; milestones
    fall where the counter passes them; the same scenario gives the same feed;
  - every model is designed within 12% of its real size before the fit (all are within 6.4%), then fitted exactly;
    the HH-28 rotors are 11.5 m; KC-25 sawtooth segments are exactly parallel to the 35° leading edges; the boom is
    stowed with the doors shut until it refuels; stripes hidden until UV, IR lights dark until NVG on all 8 types;
    Tinsel has 8 props and flexes; the sleigh has nine reindeer with Rudolph alone in front.
- Hand checks:
  - The night is 32 h: 22:00 at UTC+14 to 05:00 at UTC−11 is (14 − (−11)) h + 7 h = 32 h.
  - The midnight band at 08:00Z sits at UTC−8: local = 08:00 − 8 h = 00:00.
  - HH-28 rotor: disc radius × the fit scale = 11.5 m across.

## Tonight's events and the 80s pass

### A46. Tonight's storms and ejections (`events.tonight`)
- The displayed night now includes storm closures and ejections, drawn with the same rates as the Monte Carlo (A43) from
  one seed. **Seed 2 was picked by hand** from seeds 1-24 because it gives an eventful night; it is not a typical draw.
  All 24 seeds end with 0 missed homes.
- With seed 2: 3 bases close (FOB-MRT-1, FOB-RUS-2, FOB-NGA-1), 15 diversions, 2 top-ups in the air for diverted jets,
  13 jets held on the ground, 10 jets lost to the sector (1 crew ejects and is rescued), 23 of 132 spares fly, 0 homes
  missed. Before this change the displayed night had 10 failures and 11 spares used.
- `pickup_min` = 20: minutes for an HH-28 to find and lift a crew. Estimate, range 10-40.
- The Monte Carlo and the layer breakdown do not use this seed, so the chance of a perfect night is unaffected.

### A47. Orders (`orders`)
- An order takes effect at the simulated time it is given. Decisions are made in stages, so nothing before an order
  changes. Storms are known to planners only from their forecast.

### A48. Fleet totals
- One total everywhere: tankers include the 22 for support aircraft; C-26 is the larger of the airlift and top-up needs.

### A49. Towns (tracker)
- Natural Earth 1:10m populated places, public domain, 7,342 towns. The answer is for the most populated record in the
  town's own 0.25° map square (or the nearest square with homes); it is not a per-house time.

### A50. Random nights
On ordinary days the storms, jet failures and ejections use a random seed from 1 to 9999, drawn on each visit. The
chances and lengths are those of the Monte Carlo (`events`), so most nights are quieter than the standard one, whose
seed was chosen by hand for an eventful night. The Monte Carlo and the layer breakdown keep the standard seeds.
On 24 and 25 December (the viewer's date) the seeds are the standard ones.

### A51. Real-world data (`serve.py`, `web/js/live.js`)
| Data | Source | Asked at most every |
|---|---|---|
| Weather now and by the hour at the bases | Open-Meteo forecast API (CC BY 4.0) | 15 min |
| Airborne aircraft | OpenSky Network, all state vectors; only aircraft its receivers hear, few over oceans | 15 min |
| Hazards (international SIGMETs) | NOAA Aviation Weather Center | 10 min |
| Planetary K index | NOAA Space Weather Prediction Center | 30 min |
| Rain and snow worldwide | NASA GPM IMERG early run, 30-minute rate, through NASA GIBS; 4 to 6 hours old | 20 min |
| Cyclones, volcanoes, floods, earthquakes | GDACS (UN and European Commission) | 15 min |
| Severe warnings, United States | National Weather Service | 15 min |

- **Storm systems** are ours: 2.5 degree squares with rain or snow of about 1 mm/h or more over a quarter of them, joined to their
  neighbours. Heavy is about 4 mm/h or more. The amounts are read back from the picture's colours, so they are steps.
- Between reports an aircraft is moved along its last course and speed; after 30 minutes without a report it is dropped.
- Real traffic is shown only. The simulated aircraft do not avoid it.
- **On 24 and 25 December real weather closes bases**, in place of the random storms: gusts of 50 kt or more, visibility
  under 400 m, snowfall of 2.5 cm an hour or more, or a thunderstorm in that hour (estimates; real limits depend on the
  airfield and aircraft). Bad hours up to an hour apart are one closure. It is read once, at start-up. If it cannot be
  read, the standard night is used and screen 5 says so.
- No voice radio is used: live air traffic control audio has no source that is free to rebroadcast.

### What the display does and does not copy
- Copied: 16-color EGA palette, IBM EGA 8x14 characters, one square-wave speaker voice, text-mode controls, dot mask,
  scanlines, green and amber one-color monitors.
- Not copied: EGA's 640 x 350 pixels were taller than wide on a 4:3 screen; here pixels are square and the grid grows
  with the window. The glass is drawn flat (no curvature). Motion runs at the browser's frame rate, far faster than a PC
  of the time could draw this globe.

### Checks
- Vitest 128 and pytest 38 pass. In headless Chrome at 1600x913 and 1280x720: no page errors, no outside requests, no
  characters outside the IBM set. 60 frames a second at 1600x913 while playing at 1,000x.

## Military look, War Room, messages and launch authorization

- **Color** in the military look means a status only: yellow caution, red warning. The earlier look is kept as STYLE COLOR.
- **LERTCON** borrows the name of NORAD's alert levels; the meaning here is ours, worked out from the simulated night: 1 homes missed, 2 crew down (ejection until
  pickup), 3 a base closed or a sector waiting for a spare, 4 a storm forecast, 5 none of these.
- **Board fuel** is special fuel as a share of the stock at the start of the night, from the 30-minute logistics series;
  the time in the AS OF column is that of the step. A dash: the base needs no special fuel tonight.
- **Messages** use the general shape of military traffic (precedence, date-time group, from, to, BT, numbered
  paragraphs). They are not copies of a real format. Each one comes from an event or order in the simulation.
- **Authorization codes** are worked out from the plan and shown on the screen. They are part of the setting, not security.
- **Midnight line** on the board is mean solar midnight; delivery windows still use real time zones.

## NORAD setting, escorts, storms and traffic

- **Setting**: the NORAD name, Cheyenne Mountain and System 427M set the scene. The emblem is our own drawing. This is not a NORAD product and has no link to it.
- **A52 Escorts**: fighters meet the reindeer sleigh over North America. The sites are real fighter or alert bases with their usual
  type; which one flies is our choice. Reach 900 km to start and 1,100 km to stay, 30 km/min out, 15 km/min home (estimates). They do not change the delivery plan.
- **A53 Real storms**: before the first run, storm systems with over 15,000 km2 of heavy rain (4 to 6 hours old) and active
  thunderstorm or cyclone areas reaching 25,000 ft become circles of at most 500 km. A tanker track inside one moves by the
  shortest way that every jet's glide still allows, up to 1,000 km; if none exists it stays and is reported. The storms are held still
  all night. Jets cruise at 24 km, above the weather, and are not moved. The standard night, the Monte Carlo and the layer comparison leave real storms out.
- **A54 Traffic advisories**: a tanker within 10 NM and 3,000 ft of a real aircraft. Real aircraft are where they are now, whatever the
  mission clock says, so an advisory is only a true coincidence of time when the clock is LIVE. None above 1,000x.
- **A55 Space weather**: Kp, the R, S and G scales and the aurora forecast (OVATION, chance of aurora overhead) are NOAA SWPC's, now.
  HF radio: day side WEAK from R1, OUT from R3; polar WEAK from S1, OUT from S4, close to NOAA's own descriptions. The relay rule is
  ours: from 20% aurora chance overhead a relay loses 1% of its reach for each 1% more, down to 20% of it. Real line-of-sight links
  would hardly notice. It is reported, and does not change the delivery plan.
- **A56 Clocks and watch**: the North Pole has no time zone, so its clock keeps Zulu. The briefing compares with a note of the last
  watch kept in this browser only. Outside Christmas each visit is a new night, so it then shows how the last night was left.
- **A57 Second weather source**: MET Norway Locationforecast 2.0 (CC BY 4.0), used only when Open-Meteo fails and no copy is under 3
  hours old. It has no visibility, so it never closes a base for that, and gusts only near Scandinavia: elsewhere a gust is taken as
  1.5 times the mean wind, so closures from it are rougher. Its six-hour steps are repeated hour by hour; snow depth is 0.7 cm per mm.
- **A58 Ceiling and base colors**: the ceiling is an estimate. Low cloud over more than half the sky: 125 m for each degree between
  temperature and dew point; middle cloud: 10,000 ft; fog: 200 ft. RED is fog, under 1.6 km, below the
  closing limits, or under 500 ft with under 5 km (never the estimated ceiling alone); YELLOW under 1,000 ft or 5 km, close to the FAA's flight categories, or gusts of 35 kt (ours).
- **A59 Wind barbs**: GFS wind at 30 hPa (about 24 km) from the file the plan uses, not the wind of this minute.
- **A60 Forecast at home**: the home town's position goes to the weather service rounded to 0.1 degree, and is not written to disk by serve.py.
