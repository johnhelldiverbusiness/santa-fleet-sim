# Visual pass brief (deferred)

The user pasted this on 2026-12-21, during Stage 4, and chose to run it **after Stages 5–9 are done**.
Status: done (2026-12-21), then reworked for accurate mid-1980s EGA; see ASSUMPTIONS.md. Full text below, as pasted.

---

# Operation Silent Night: Visual Pass

Now make this look like a classified military mission-control system that happens to belong to Santa. Don't change the math or remove any features. This pass covers how things look, how the aircraft are modeled, and making sure every piece of on-screen information is correct.

## 1. Aircraft designs

Build each aircraft as a simple but accurate 3D model (low-poly is fine, the proportions must be right). Keep every size in `scenario.json` and build the models from those numbers, so changing a value changes the model. Show all of them side by side at true scale in the aircraft viewer, with a 1.8 m person and a 1.2 m-tall (at the shoulder) reindeer for size.

General rules for every design:
- Every visible part must have a job. If a part wouldn't work in real life, change it or leave it out.
- Stealth aircraft: edges line up at only a few angles, no round engine openings visible from the front or below, no antennas sticking out, no visible lights except infrared ones.
- Markings are low-visibility gray: a snowflake roundel, the tail code "NP", and a fleet number. No bright colors on the stealth aircraft.
- Candy-cane stripes exist only under the radar-absorbing coating. Show them only in a "UV goggles" view toggle.

**SR-72S "Sleighbird" — hypersonic delivery jet**
- About 33 m long, about 18 m wingspan, 2 crew (pilot and drop-systems officer) sitting one behind the other
- Long, sharp nose blending into a delta wing with a bend partway out, plus sharp ridges along the sides of the body (like the SR-71) that help with lift and radar
- Flat underside so the shock wave at Mach 6 helps hold it up
- Two vertical tails, slightly tilted inward, set in from the wing edges
- Two combined engines: a regular jet engine for low speed and a scramjet for high speed, sharing one wide air intake under the body with a movable ramp
- Skin: black heat-resistant composite, with lighter gray ceramic on the nose and wing leading edges, which get hottest
- Small, flush cockpit windows (big windows can't handle Mach 6 heat)
- A refueling opening on top, behind the cockpit, with a sliding cover (the tanker's boom connects from above, like on the SR-71)
- A belly bay holding the magic sack, with a row of small doors that fire the guided presents
- Each present: a small glider about the size of a shoebox, with fold-out wings and a little steerable tail

**KC-25 "Mistletoe" — stealth tanker**
- Tailless flying wing, about 60 m span, about 25 m long, leading edges swept back about 35°
- Sawtooth trailing edge, every segment parallel to one of the leading edges
- Split drag rudders at both wingtips (they open like a clamshell to steer)
- Four turbofans buried in the wing, with S-shaped inlets on top near the leading edge and flattened exhausts in shallow channels on top near the trailing edge
- Refueling boom stowed in a belly bay with doors, on the centerline near the back. When it's out, it angles down and back toward the receiver.
- The boom is steered remotely by camera, so there's no operator window
- Small faceted cockpit windshield, crew of 3
- Matte midnight blue-black coating
- Infrared "Rudolph" beacon on the boom tip

**E-25 "Polaris" — airborne command post**
- Flying wing, about 45 m span, thicker in the middle for a crew cabin of about 8
- Flat radar panels built into the leading edges and belly (no rotating dish)
- Two buried engines, same inlet and exhaust style as the KC-25
- Refueling opening on top
- Same coating and markings as the KC-25

**RQ-24 "Snowglobe" — weather scout drone (no crew)**
- Long, thin, straight wing, about 40 m span, on a slim body about 15 m long
- V-shaped tail
- One small jet engine on top near the back
- Rounded nose with a radar dome and a laser wind sensor
- Thin sensor probes on both wingtips
- Light gray, since it flies very high where it's hard to see anyway

**"Tinsel" — solar relay drone (no crew)**
- One very thin, flexible wing, about 25 m span, with no real body
- Solar cells covering the top of the wing, batteries inside the wing
- Eight small electric propellers spread along the leading edge
- Two small pods hanging under the wing for the radio gear and landing skids
- Very light. The wing should visibly flex upward in flight.

**C-26S "Sleighlifter" — heavy cargo plane**
- Blended wing body (the wing and body form one wide shape), about 65 m span
- Three turbofans mounted on top at the back, which keeps them clear of snow and gravel kicked up on rough runways
- Wide loading ramp in the middle of the back
- Two vertical tails at the back corners
- Strong landing gear for rough runways, with an optional ski version for ice
- Flight deck windows at the front of the center section, crew of 3
- Dark gray, not stealthy (it flies before Christmas Eve, when hiding matters less)

**HH-28 "Guardian" — search-and-rescue tiltrotor**
- About 17.5 m long, two large rotors (about 11.5 m across each) on engine pods at the wingtips that tilt from straight up (helicopter mode) to forward (airplane mode)
- Refueling probe sticking out of the nose
- Rescue hoist above the side door
- Infrared camera ball under the nose
- Dark gray, with small high-visibility panels near the door that only show during a rescue
- Crew of 4 plus a small medical area

**C-27S "Sugarplum" — crew shuttle**
- Business-jet size, about 20 m long, about 19 m span
- Two engines mounted on the sides of the body at the back, T-shaped tail
- Large flaps for short runways and sturdy landing gear for rough strips
- About 12 seats
- Dark gray

**The original sleigh**
- Classic open sleigh with nine reindeer in pairs (Rudolph in front). This is the one aircraft that doesn't need to follow physics.

## 2. Making sure on-screen information is correct

Everything on screen must come from the simulation's actual state. No placeholder text, no made-up numbers, no randomly generated messages.

**Names and call signs**
- SR-72S: `SLEIGH 101`, `SLEIGH 102`, and so on
- KC-25: `MISTLETOE 01`, and so on
- E-25: `POLARIS 1`, and so on
- RQ-24: `SNOWGLOBE 01`
- Tinsel drones: `TINSEL 001`
- C-26S: `SLEIGHLIFTER 01`
- HH-28: `GUARDIAN 01`
- C-27S: `SUGARPLUM 01`
- Bases: North Pole HQ is `NPHQ`. Forward bases get a short code and a region name, like `FOB-GRL-1 (Greenland)`.
- Every call sign in the feed, the dashboard, and the spec cards must match the object on the globe. Clicking a call sign anywhere moves the camera to that object.

**Time**
- The mission clock shows UTC with a "Z", day and time (for example `24 DEC 08:00Z`).
- Also show local time at the center of the current midnight band.
- The night starts when the first delivery window opens (10 pm local in Kiribati's UTC+14 time zone, which is 08:00Z on December 24) and ends when the last window closes. Calculate both from the time-zone data and add a test that checks them.

**Alert feed**
- The feed is built only from the simulation's event log, with the event's simulation time as its timestamp.
- Use fixed message templates, filled in with real values:
  - `SLEIGH 214 LAUNCHED FROM FOB-AUS-2, SECTOR 47`
  - `MISTLETOE 09 ON STATION, TRACK PACIFIC-3`
  - `SLEIGH 214 REFUELING WITH MISTLETOE 09`
  - `SLEIGH 214 REFUEL COMPLETE, 31.4 T TRANSFERRED`
  - `SECTOR 47 COMPLETE, 284,112 HOMES`
  - `SLEIGH 307 ENGINE FAULT, RETURNING TO FOB-CHL-1`
  - `SLEIGH 331 (SPARE) LAUNCHED TO COVER SECTOR 52`
  - `FOB-RUS-1 CLOSED: STORM. 6 AIRCRAFT DIVERTING`
  - `CREW EJECTION 18°S 142°W. GUARDIAN 04 LAUNCHED, ETA 1 H 52 MIN`
  - `MILESTONE: 100,000,000 HOMES DELIVERED`
  - `WARNING: SECTOR 12 BEHIND SCHEDULE, 14 MIN`
- Three alert levels, each with its own color and a small icon so color isn't the only cue: information (cyan), caution (amber), warning (red). Use red only for safety problems and missed delivery windows.
- Group repeated events so the feed stays readable, for example `38 AIRCRAFT LAUNCHED FROM NPHQ (07:40–07:55Z)`.
- Clicking a feed item jumps the time slider and camera to that event.

**Numbers**
- Every number shows its unit. Use the same rounding everywhere (for example, fuel to 0.1 t, distances to whole km, percentages to 0.1%).
- Dashboard totals must equal the sum of the individual aircraft and bases. Add a test that checks this at several points in the night.
- Counters must match the event log. If the feed says a sector finished with 284,112 homes, the total goes up by exactly that much.
- Spec cards pull their values from `scenario.json` and the simulation results, never from text typed into the interface.

**Replay**
- Use a fixed random seed so the same scenario always produces the same night and the same feed.
- Dragging the time slider backward rebuilds the feed and all counters for that moment.

## 3. Overall look

- Dark command-center theme: deep navy background, glowing cyan and amber lines and text, a monospace font for numbers, and candy-cane red only for warnings
- A banner across the top: `TOP SECRET // NORTH POLE EYES ONLY // OPERATION SILENT NIGHT`
- Panels styled like glass screens with thin glowing borders, corner brackets, and faint grid lines behind them
- Very subtle scanlines and screen flicker, with a setting to turn them off

**Globe**
- Realistic Earth with a glowing atmosphere around the edge
- City lights glowing on the night side
- A soft green aurora moving over the North Pole
- The midnight band as a glowing wave sweeping west
- Jets as bright points with glowing trails, tankers as slow pulsing loops, bases as hexagon markers that pulse when busy
- Thin glowing arcs for refueling meetups and crew shuttles
- Bloom (a post-processing glow) on lights and trails

**Camera modes** (buttons plus keyboard shortcuts)
- Orbit: slow, smooth spin around the globe
- Follow: chase a selected aircraft along its route
- Refuel cam: close-up of an SR-72S hooked up to a KC-25, using the real 3D models
- Cinematic: automatically cut between real moments from the event log (the first delivery in Kiribati, the busiest second, a rescue, the last delivery)

**Interface details**
- A startup sequence: short boot text, an "elf clearance verified" check, then the globe fades in
- Classified-file style spec cards for each aircraft, with blacked-out lines that reveal on hover
- Numbers that count up smoothly to their true value
- A mini radar sweep in one corner showing the real aircraft near the selected one
- A "UV goggles" toggle that shows the hidden candy-cane stripes
- Optional sound: soft radar pings, a low background hum, and faint sleigh bells at each 10-million-home milestone, muted by default

**Keep it smooth and readable**
- Hold 60 frames per second with thousands of aircraft (use instanced meshes, limit trail lengths)
- A "reduce motion" setting that turns off flicker, the aurora animation, and automatic camera moves
- All text readable on a laptop and on a phone

## 4. Checks before you're done

- Run all the tests, including the new ones for time, totals, and feed-to-counter matching.
- Open the app in a browser and take screenshots of the aircraft viewer, each camera mode, the UV goggles view, and the feed during a busy moment.
- Compare each aircraft model's measured size with its value in `scenario.json` and list any that differ.
- Show me the screenshots and the comparison list.
