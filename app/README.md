# Drone Ops – tablet app

Flutter app (Android tablet + web) for the operator. Riverpod for state,
`signalr_netcore` for the backend hub, a bundled three.js page for 3D.
Look and feel: [`DESIGN_SYSTEM.md`](DESIGN_SYSTEM.md) (tokens in `lib/ui/theme/`).

The home screen has two faces (design system §7): a **Standby** dashboard
(header, stat strip, building) and a full-bleed **Emergency** view (critical
bar with elapsed time, building, floating KPI chips), switched on `state.phase`.

## Run

```powershell
cd app
flutter pub get
flutter run -d chrome          # web
flutter run                    # connected Android tablet / emulator
flutter test
```

The app starts in **mock mode** (local data, no backend needed). Open ⚙ to
switch it off and enter the backend host, e.g. `192.168.1.20:5000` →
`http://192.168.1.20:5000/hub`. On the Android emulator the PC is `10.0.2.2:5000`.
The action bar at the bottom drives the scenario: one step button that follows the
phase (**Mappen starten** → **Kaart goedkeuren**) and **Alarm starten** (hold 1 s), each
only enabled in the phase the backend accepts it. ⛶ on the map shows it full screen.

Layout: on a tablet (≥ 900 px wide) the map has a side panel with tabs **Drones**,
**Overzicht** (KPI cards) and **Log** (all alerts, with an unread count). On a phone or
in portrait a tab bar at the bottom switches between **Kaart**, **Drones**, **Overzicht**
and **Log**. Critical alerts appear as a banner at the top and stay until **Bevestigen**.
In mock mode the ⏩ button in the header skips the mapping flight.

### Jury and safety controls

| Control | Where | Command |
|---------|-------|---------|
| **Brand stichten** (flame toggle) | map toolbar, from *Klaar voor noodgeval* on | `ignite` with the tapped cell (2D and 3D); red ripple as confirmation; stays on until switched off. Only floor, door and exit cells count (same rule as the backend) |
| **Alles landen** (hold 1 s) | action bar while drones fly (replaces *Alarm starten*), emergency bar, fullscreen map | `land_all`: every drone lands where it is |
| **Verbinding verbreken** | `⋯` menu on a drone card (asks to confirm) | `cut_link` with the drone id |
| **Reset** (hidden) | long-press on the phase banner / alarm bar, then confirm | `reset`; also clears the local log |
| **Fullscreen** | ⛶ in the map toolbar | Android immersive mode, browser fullscreen on web. In the emergency view the bars stay, so the safety controls remain reachable |

In the emergency view the bottom bar has **Drones** (floating drone cards, so *Verbinding
verbreken* is reachable during an alarm) and **Alles landen**.

## 3D view (three.js)

The 3D view is a plain web page in `assets/viewer/` shown in a WebView
(Android) or an iframe (web). It ships inside the app: no server or internet
needed to load it. It has no network code of its own: Flutter forwards the
data it receives (mock or backend), and the page builds everything on the fly:

- `points` → the scan point cloud from the drones' distance sensors
- `state` → drones at their real `x, y, z`, discovered fire/smoke, persons, routes
- `map` → room names, exits, docks (and the grid for "Kaart")

View modes (segmented control in the app):

| Mode | Source | What |
|---|---|---|
| **Model** | scan points only | Building reconstructed from the point cloud (`viewer_src/reconstruction.js`): floor/ceiling heights from a height histogram, walls from a 10 cm occupancy grid with a noise filter, floor from the down-sensor points grown up to 1.5 m and stopped by walls. Walls are drawn as a section at 1.2 m, like a floor plan, so every room stays visible. Works the same on real Crazyflie ranger data. |
| **Scan** | scan points | The raw cloud, walls shaded by height; ceiling points hidden. |
| **Kaart** | backend grid | `map.cells` for the cells in `state.knownCells`. |

Double-tap resets the camera. A tap on the floor is sent back as a cell
(`onCellTap`, for tap-to-ignite in #20). On web the page is an iframe; Flutter
widgets drawn over it use `PointerInterceptor` so they stay tappable.

Source: `viewer_src/main.js`. After changing it, rebuild the bundle
(three.js is bundled in, one classic script, because Android WebViews do not
load ES modules from local files):

```powershell
cd app/viewer_src
npm install
npm run build      # → assets/viewer/viewer.js
npm test           # reconstruction unit tests (node --test)
```

Fonts (Inter, Montserrat, SIL OFL) are bundled in `assets/fonts/`, so the app
looks the same offline; the 3D page uses the same Inter file for its labels.

## Scan point cloud (proposed contract addition)

Server → client `ScanPoints(batch)`:

```json
{ "reset": false, "points": [x0, y0, z0, x1, y1, z1] }
```

World meters (contract axes). On connect, and when mapping restarts, one batch
with `"reset": true` and the full cloud; after that only new points (≤ 10 Hz).
The backend builds them from each drone's `telemetry.ranger`
(front/back/left/right/up) + `flowZ` (down) and its pose. The mock produces
the same points (~100 points/s per drone at 20 Hz).

## Mock scenario

Not the real simulation (that is `/drones` + `/backend`); it plays the same
scenario in the contract format:

Phase rules are the same as the backend (`backend/Simulation/PhaseMachine.cs`);
a command in the wrong phase only gives the warning "Niet mogelijk in fase …".

1. Start: `PRE_MAPPING`, nothing known yet, drones docked.
2. "Mappen starten" runs the mapping flight live (map and point cloud grow)
   → `MAPPING_COMPLETE` → "Kaart goedkeuren" → `READY_FOR_EMERGENCY`.
   The flask menu's "Mappen overslaan" jumps there directly.
3. "Alarm starten" → a fire starts in the lab → `ALARM`, drones patrol; fire
   and smoke spread; fire and persons only appear once a drone has seen them.
4. A drone picks up each found person (most urgent first) and escorts them to
   the nearest exit (`ESCORTED` → `SAFE`, `routes` with kind `escort`); another
   drone leads the firefighters from an exit towards the fire (kind
   `firefighter`). Routes are re-planned around the spreading fire and, like
   the backend's `RouteManager`, announced with the warning "Route gewijzigd"
   (`targetId` = drone) only when they deviate more than 1.5 m. One scripted
   beat: when the first escort leaves, the fire breaks out across the east end
   of the corridor, so that route changes.

## Emergency UI

- **Person list** (priority, room, status, time trapped): phone tab "Personen",
  tablet/emergency: tap the "Vast" chip. Trapped persons by backend `priority`
  (1 = most urgent, 0 = unranked), then escorted, then safe. "Time trapped" is
  counted by the app from the moment the person is discovered (the contract
  has no timestamp). Tap a row → ring + label on the 2D map and a ring + beam in
  3D; tap again to clear. A "Persoon gevonden…" alert/toast works the same.
- **Alerts**: `critical` → red screen flash + sound (`assets/sounds/alert.wav`,
  generated tones; `audioplayers`; off in Instellingen → Meldingen) and a
  banner that stays until acknowledged. `info` / `warning` → toast (bottom right,
  max 3, 4 / 6 s). "Route gewijzigd" also draws that drone's route thicker for 3 s.
- **Routes**: escort blue (dashed, moving), firefighter orange (solid); both
  with an arrow head (also with reduced motion).

## Structure

| Path | What |
|---|---|
| `lib/models/models.dart` | `map` / `state` / `alert` / `command` / `ScanBatch` |
| `lib/data/signalr_source.dart` | SignalR hub client, auto-reconnect |
| `lib/data/mock_world.dart` | Mock scenario + simulated ranger points |
| `lib/ui/labels.dart` | Dutch labels, colors and icons for phases and drone modes |
| `lib/ui/widgets/drone_card.dart` | Drone card (mode, battery, link, sensors) |
| `lib/ui/widgets/action_bar.dart` | Standby action bar (map/approve step, hold-to-alarm) |
| `lib/state/alert_log.dart` | Alert log (Log tab) and open critical alerts |
| `lib/ui/widgets/alerts.dart` | Critical banner and event list |
| `lib/ui/widgets/overview.dart` | Overzicht tab: KPI cards |
| `lib/ui/widgets/person_list.dart` | Priority list of found persons |
| `lib/ui/widgets/effects.dart` | Critical flash and toasts |
| `lib/state/persons.dart` | Ranking, room lookup, time-trapped clocks |
| `lib/state/selection.dart` | Selected person (map highlight), route flash |
| `lib/state/alert_effects.dart` | Sound / flash / toast per new alert |
| `lib/state/providers.dart` | Settings (host, mock) saved on device, data source, streams |
| `lib/ui/home_screen.dart` | Standby / Emergency layouts |
| `lib/ui/theme/`, `lib/ui/widgets/` | Design tokens, theme, shared components |
| `lib/ui/viewer3d/` | 3D view host (WebView / iframe) and data bridge |
| `lib/ui/floorplan_painter.dart` | 2D fallback (`CustomPainter`) |
| `viewer_src/` | three.js page source + point-cloud reconstruction |
