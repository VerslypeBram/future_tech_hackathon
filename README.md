# Ignis: autonomous drone network for firefighters

MCT Future Technologies Hackathon 2026.

A swarm of Crazyflie drones docked on wall consoles in a building. In peace time they map the building. When the fire alarm goes off they fly out, find fire, smoke and trapped people, and guide those people to a safe exit with their LED. A 3D viewer shows the real (simulated) world; the firefighters' tablet app only shows what the drones actually found.

The drones are simulated, but they run the same high-level flight API as a real Crazyflie 2.1 (`takeoff`, `go_to`, `land`), and the routing, detection and failsafes are real code.

## Architecture

```mermaid
flowchart LR
    subgraph PY["/drones (Python)"]
        SW["Simulated swarm<br/>flight core + decks"]
        BR["Bridge<br/>1 WebSocket per drone"]
        SW --- BR
    end

    subgraph NET["/backend (.NET, ASP.NET Core + SignalR)"]
        SIM["Simulation tick 10 Hz<br/>building, fire, persons,<br/>A* routing, detection, failsafes"]
    end

    subgraph VIEW["/viewer (React + three.js)"]
        V3D["3D view of the real world"]
    end

    subgraph APP["/app (Flutter tablet)"]
        TAB["Floor plan, alerts,<br/>priority list, Land all"]
    end

    SH[("/shared<br/>map.json + JSON Schemas")]

    BR -- "telemetry 20 Hz<br/>ws://host:5000/drones" --> SIM
    SIM -- "drone_cmd + heartbeat" --> BR
    SIM -- "Map, State 10 Hz, Alert<br/>SignalR /hub" --> V3D
    SIM -- "Map, State, Alert" --> TAB
    TAB -- "Command" --> SIM
    V3D -- "Command" --> SIM
    SH -.-> PY
    SH -.-> NET
    SH -.-> VIEW
```

| Folder | What | Stack |
|---|---|---|
| [`/drones`](drones) | Simulated Crazyflie swarm (all drones in one process) + WebSocket bridge to the backend | Python 3.11+, NumPy, websockets |
| [`/backend`](backend/README.md) | Single source of truth: building, fire/smoke, persons, A* routing, detection, phases, failsafes | .NET 11, ASP.NET Core, SignalR |
| [`/viewer`](viewer/README.md) | 3D view of the whole world (for the audience) | React, Vite, React Three Fiber, drei, Zustand, Leva |
| [`/app`](app/README.md) | Tablet app for the fire brigade: only what the drones discovered | Flutter, Riverpod, signalr_netcore |
| [`/shared`](shared/README.md) | Message contract (JSON Schema), samples and the floor plan of Howest The Penta | JSON |

## What is real and what is simulated

| Real (code that would run the same with real drones) | Simulated |
|---|---|
| Drone control through the Crazyflie high-level commander API (`takeoff`, `go_to`, `land`) | The building, fire, smoke and persons (`shared/map.json` is the ground truth) |
| A* routing with cost for heat and smoke, live recalculation | Drone dynamics (simple rigid-body model) |
| Detection by raycast on the grid, priority list | Sensors: Multi-ranger, Flow deck, LED deck readings |
| Failsafes: geofence, auto-land after 2 s without heartbeat, `Land all`, `cut_link` | Heat, gas and sound (a Crazyflie has no such sensors; in reality these come from building sensors) |
| Message contract between all layers | Battery drain |

The flight core has two implementations with the same API: `python` (a Python port of the Crazyflie PID/high-level commander, the default) and `firmware` (the real Crazyflie firmware through the `cffirmware` bindings, only when they are installed, see issue #2).

## Run it

All commands are **PowerShell** on Windows, from the repo root, unless noted.

### Requirements

| Component | Needs |
|---|---|
| Backend | [.NET SDK](https://dotnet.microsoft.com/download) (`dotnet --version`). The csproj targets .NET 11. With an older SDK, `run-all.ps1` runs a copy of the backend (`.run-backend/`, git-ignored) retargeted to your SDK |
| Drones | Python 3.11+ and `pip install -r drones/requirements.txt` |
| Viewer | Node.js 20+ and `npm install` in `viewer/` |
| App | Flutter SDK (optional for the demo, the viewer runs without it) |
| `--core firmware` only | WSL2 (Ubuntu) with the `cffirmware` bindings (issue #2) |

### Everything at once

```powershell
.\scripts\run-all.ps1            # backend + 5 drones + viewer, each in its own window
.\scripts\run-all.ps1 -Mock      # backend with its built-in mock drone, no Python needed
.\scripts\run-all.ps1 -Count 3   # 3 drones
```

If PowerShell refuses to run the script: `powershell -ExecutionPolicy Bypass -File .\scripts\run-all.ps1`.

Then open http://localhost:5173. Close a window (or press Ctrl+C in it) to stop that part.

### One by one

```powershell
# 1. Backend (http://0.0.0.0:5000, SignalR hub /hub, drones on /drones)
cd backend
dotnet run                 # waits for the Python drones
dotnet run -- --mock       # or: one built-in fake drone, no Python needed

# 2. Drones (second window, repo root)
pip install -r drones/requirements.txt
python -m drones --host localhost              # one drone per dock in map.json
python -m drones --host localhost --count 3

# 3. Viewer (third window)
cd viewer
npm install
npm run dev -- --host      # http://localhost:5173

# 4. Tablet app (optional)
cd app
flutter pub get
flutter run -d chrome      # or `flutter run` with a tablet connected
```

### Ports and mock flags

| Port | What |
|---|---|
| 5000 | Backend: REST `GET /api/building`, SignalR `/hub`, drone WebSocket `/drones` |
| 5173 | Viewer (Vite dev server) |

| Flag | Effect |
|---|---|
| `dotnet run -- --mock` | Backend flies one fake drone itself, no Python needed |
| `http://localhost:5173/?mock=1` | Viewer runs on its own local mock, no backend needed |
| `?hub=http://<ip>:5000/hub` | Viewer connects to a backend on another machine |
| App: ⚙ → mock off, host `<ip>:5000` | App starts in mock mode; switch it off to use the backend |
| `python -m drones.tools.mock_backend` | Fake `/drones` backend to test the drone layer without .NET |
| `python -m drones --core python` | Force the Python flight core (default `auto` picks firmware when installed) |

### Tests

```powershell
python -m unittest discover -s drones/tests -t .      # drone layer
python shared/tools/validate.py                       # contract (needs: pip install jsonschema)
cd backend; dotnet test tests                         # backend
```

## Demo network (fallback)

When the venue Wi-Fi blocks devices from seeing each other, run everything on one laptop and let the tablet join the laptop's hotspot:

1. Windows Settings → Network & internet → **Mobile hotspot** → On. Note the name and password.
2. Connect the tablet to that hotspot. The laptop is then usually `192.168.137.1` (check with `ipconfig`, adapter "Local Area Connection*").
3. Open the firewall for the backend and the viewer, once, in an **admin** PowerShell:

   ```powershell
   .\scripts\open-firewall.ps1
   ```

4. In the app: ⚙ → mock off → host `192.168.137.1:5000`. Viewer on another device: `http://192.168.137.1:5173`.

No hotspot possible? Everything still runs on the laptop alone (viewer + app in Chrome via `flutter run -d chrome`), and the viewer has `?mock=1` as last resort.

## Safety

Every flight has a failsafe: a drone lands by itself after 2 s without heartbeat from the backend, `Land all` lands the whole swarm, and the geofence rejects targets outside the flight zone. If we ever fly a real Crazyflie: max 1.5 m, only in the flight zone, kill switch ready.

## Team

Built in one day by four students of MCT (Howest). Repo layout and team rules: [`AGENTS.md`](AGENTS.md).
