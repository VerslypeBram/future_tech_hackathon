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
In mock mode the flask menu drives the scenario (start fire, map again, approve, land all, reset).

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

1. Building already mapped before the emergency (`READY_FOR_EMERGENCY`, full
   map + point cloud), drones docked.
2. After 8 s a fire starts in the lab → `ALARM`, drones patrol; fire and smoke
   spread; fire and persons only appear once a drone has seen them.
3. "Opnieuw mappen" replays the mapping run live → `MAPPING_COMPLETE` →
   "Kaart goedkeuren" → `READY_FOR_EMERGENCY`.

## Structure

| Path | What |
|---|---|
| `lib/models/models.dart` | `map` / `state` / `alert` / `command` / `ScanBatch` |
| `lib/data/signalr_source.dart` | SignalR hub client, auto-reconnect |
| `lib/data/mock_world.dart` | Mock scenario + simulated ranger points |
| `lib/state/providers.dart` | Settings (host, mock) saved on device, data source, streams |
| `lib/ui/home_screen.dart` | Standby / Emergency layouts |
| `lib/ui/theme/`, `lib/ui/widgets/` | Design tokens, theme, shared components |
| `lib/ui/viewer3d/` | 3D view host (WebView / iframe) and data bridge |
| `lib/ui/floorplan_painter.dart` | 2D fallback (`CustomPainter`) |
| `viewer_src/` | three.js page source + point-cloud reconstruction |
