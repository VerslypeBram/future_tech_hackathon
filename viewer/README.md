# Viewer

3D simulation view (React + Vite + TypeScript + React Three Fiber + drei, Zustand, Leva).

```bash
npm install
npm run dev -- --host
```

- `http://localhost:5173/?mock=1` runs on a local mock: it loads the Penta ground floor (`/shared/map.json`, the same file the backend serves), plans a room tour for each of 3 drones (`src/net/planner.ts`), sends state at 10 Hz, starts a fire in the largest classroom after 15 s, and sends smoke into the atrium after that. One scripted scenario runs through every drone mode: cf1 maps, scans the fire and escorts the trapped person to an exit, cf2 guides firefighters and lands on the floor with a low battery, cf3 inspects the glass facade, and the others fly back to their docks. `cut_link` makes a drone LOST, `land_all` lands everything, and the scenario restarts by itself when it is done.
- Without `mock`, it connects to the SignalR hub at `http://<page host>:5000/hub`. Override that with `?hub=<url>` or `VITE_HUB_URL` (see `.env.example`). Live, only scanned cells (`state.knownCells`) are drawn; the `enkel gescand` toggle in the panel switches that off.

## Layout

- `src/types.ts`: shared contract types and the world to three.js mapping (`(x, y, z)` becomes `(x, z, -y)`).
- `src/store.ts`: `useSimStore` with `map`, `state`, `alerts` and the connection status.
- `src/net/connection.ts`: SignalR client (`Map`, `State`, `Alert` in, `Command` out) or the mock, plus `sendCommand()`.
- `src/net/mock.ts`: mock backend.
- `src/net/planner.ts`: grid path planning used by the mock (works on any map).
- `src/building.ts`: all Penta floors (`/shared/map.json` for the ground floor, `/shared/floors/` for the others), stacked 3.6 m apart. The `verdieping` picker in the panel shows them all or one at a time, and the live map replaces its own floor.
- `src/scene/geometry.ts`: turns the grid into smooth shapes for drawing only: the building outline (rounded), room outlines, and interior walls as thin straight segments (thinned wall cells, straightened).
- `src/scene/Building.tsx`: floor slab, curved glass facade with white bands, thin interior walls (one `InstancedMesh`), stairs as steps (optional `stairs` in the map), exits, room labels.
- `src/scene/Drones.tsx`: one `Drone` per id in the state.
- `src/scene/drones/`:
  - `CrazyflieModel.tsx`: Crazyflie 2.1 Brushless from primitives at real size (100 mm diagonal, prop guards, Color LED deck underneath), scaled up by the `Drones › schaal` slider (default 4×, 1 = true size).
  - `Drone.tsx`: pose, prop spin and blur, bank and hover bob, LED glow, escort spotlight + light cone, floor markers per mode, mode label.
  - `interp.ts`: snapshot interpolation. Drones are drawn 120 ms in the past and blended between the two states around that moment (times from `state.tick`), extrapolate at most 200 ms, and snap on jumps over 3 m.
  - `modes.ts`: color and Dutch label per mode.
  - `Docks.tsx`, `dockFrame.ts`: wall consoles at `map.docks`, hung on the nearest wall. A ring light is green while a drone charges, amber while one launches or comes in. A drone near a dock slides onto the pad, since a dock point can be a bit away from the wall.
- `src/scene/Hazards.tsx`: fire/smoke markers and persons.
- `src/ui/Hud.tsx`: connection, phase, coverage, drones, alerts.
