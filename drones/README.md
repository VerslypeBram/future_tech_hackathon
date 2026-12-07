# drones

Python drone layer. `drones/sim` is the simulated flight core, `drones/bridge.py` links it to the backend.

## Real firmware bindings (`cffirmware`)

The sim can run real Crazyflie firmware code (planner, controllers) through the official Bitcraze Python bindings.
The firmware is a submodule in `/firmware`, pinned to release tag `2026.08`, built with `cf21bl_defconfig`.
A built wheel is specific to OS and Python version, so it is not committed: build it with the script (about 1 minute).

### Linux

```bash
sudo apt install build-essential swig python3-venv git
pip install numpy pytest
git submodule update --init --recursive
bash drones/scripts/build_bindings.sh
pip install --force-reinstall drones/vendor/cffirmware-*.whl
pytest drones/tests/test_bindings.py
```

### Windows (via WSL2)

The firmware build needs Linux, so run the build inside WSL2 (Ubuntu) and run the demo laptop's sim from WSL2 too.

```powershell
wsl --install -d Ubuntu     # once, then reboot
wsl                          # opens Ubuntu in the repo: cd /mnt/c/Users/<you>/.../future_tech_hackathon
```

Then run the Linux commands above inside that shell.
Native Windows Python cannot import the wheel (it is a Linux build).

### Fallback

If the build fails on the day, the sim keeps working without it: `tests/test_bindings.py` is skipped when `cffirmware` is not installed.

## Fault simulation (#39)

The backend (or the jury) switches a fault on with `drone_cmd inject_fault`: `{"type": "drone_cmd", "id": "cf1", "cmd": "inject_fault", "args": {"fault": "motor"}}`. The fault shows up in `telemetry.faults`.

| `fault` | What happens | `telemetry.faults` |
|---|---|---|
| `motor` | Motor M2 gives no thrust. Above 0.5 m the drone tries a controlled emergency landing (and tumbles down anyway), lower it just crashes. It can't take off again | `motor_m2` |
| `battery_empty` | Battery 0%: motors stop, the drone falls | `battery` |
| `battery_drain` | Battery drains 10x faster. Below 5% the drone lands by itself, as always | `battery` |
| `ranger` | Multi-ranger `front` reads `null` (in code also other directions or `stuck`: `drone.fail_ranger(["left"], mode="stuck")`) | `ranger_front` |
| `flow` | `flowZ` is `null`, the reported height drifts (max 0.6 m) and the drone lands by itself, slowly | `flow` |
| `temp_sensor` | Only reported, nothing flies differently | `temp_sensor` |

**Smoke** is no fault: `bridge.set_smoke(state["hazards"])` marks smoke cells, and inside cells with intensity >= 0.5 the ranger gets noise and the Flow deck gets noise and dropouts (`flowZ: null` now and then). Nothing in the protocol sends hazards to the drone layer yet, so for now this only works when something calls `set_smoke`.

Test without hardware:

```powershell
python -m unittest drones.tests.test_faults
python -m drones.tools.mock_backend --inject cf1:flow@6 --inject cf2:motor@8 --inject cf3:ranger@4
python -m drones --host localhost --count 3   # second terminal
```

## Link-loss failsafe as firmware app (`linkloss_land`)

`drones/firmware_apps/linkloss_land/` is an on-board Crazyflie app (C, built against the `/firmware` submodule with `cf21bl_defconfig`). It is the same failsafe as `bridge.py`, but running as real firmware: no heartbeat for 2 s while flying -> `crtpCommanderHighLevelLand`.

| Param / log | Meaning |
|---|---|
| `linkloss.hb` (param, uint8) | Write any value at >= 2 Hz as heartbeat |
| `linkloss.enable` (param, uint8) | 0 switches the failsafe off (bench tests only), default 1 |
| `linkloss.state` (log) | 0 waiting for first heartbeat, 1 armed, 2 landing |
| `linkloss.age_ms` (log) | Time since the last heartbeat |

The app does nothing until the first heartbeat arrives, and only acts when the drone is flying. A new heartbeat after a landing re-arms it.

### Build

Needs Linux or WSL2 with `sudo apt install gcc-arm-none-eabi build-essential python3 rsync`.

```bash
bash drones/scripts/build_linkloss_app.sh                  # Crazyflie 2.1 Brushless -> build/cf21bl.bin
PLATFORM=cf2 bash drones/scripts/build_linkloss_app.sh     # standard Crazyflie 2.1  -> build/cf2.bin
```

Never flash `cf21bl.bin` on a standard 2.1 or `cf2.bin` on a Brushless.

The app is built on the firmware **release tag 2026.08** (`FIRMWARE_REF`, default `2026.08`), not on the commit the `/firmware` submodule points at (`2026.08-107-g2231bbfe`, 107 development commits later). Our first flights ran a build of that dev commit, and with it drone 02's Flow deck camera read all zeros. The script exports the tag with `git archive` into `~/.cache/ignis-fw-build` (this also avoids the spaces in the repo path, which the firmware Makefiles cannot handle) and writes the used ref to `build/<platform>.firmware-ref`. `FIRMWARE_REF=HEAD` builds on the submodule commit.

### Test without hardware

The failsafe logic is tested on the PC: the real `linkloss_land.c` is compiled against fake firmware headers and driven with a fake clock. Needs only `gcc`.

```bash
bash drones/scripts/test_linkloss_app.sh   # 20 checks
```

It covers: no landing before the first heartbeat, no landing at exactly 2000 ms, one land command per link loss, re-arming after a new heartbeat, `linkloss.enable = 0`, no landing on the ground, and 32-bit tick wraparound. It does not prove that the firmware runs on the chip.

One behaviour to know: if the link is already lost and the drone is then flown by something else (e.g. cfclient), it lands immediately.

### Flash and test on hardware

Verified on a standard Crazyflie 2.1 with the dev-commit build: the app boots, the heartbeat param works and the ground test passes. The landing in flight is **not verified yet**, and the 2026.08 build has not been on a drone yet.

- Find the radio address in cfclient (Connect > Configure 2.x). Team drone 02 is `radio://0/84/2M/E7E7E7E702`. Do not press *Write* there.
- Flash with the radio bootloader: `cfloader flash drones/firmware_apps/linkloss_land/build/cf2.bin stm32-fw -w <uri>`.
- **Do not flash over USB DFU.** Bitcraze documents DFU as a recovery mode. Our attempt left a Brushless drone that no longer booted (solid blue M2, `Descriptor Request Failed` on USB). Use the radio bootloader.
- On Windows, `cflib` 0.1.34 needs the **libusb-win32** driver (Zadig) for the Crazyradio and for the Crazyflie USB device, not WinUSB.

Run the steps in this order and only go on after a PASS:

```bash
python drones/tools/linkloss_test.py --uri <uri>                # 1. ground: motors never spin
python drones/tools/linkloss_test.py --uri <uri> --handheld     # 2. no motors: does the Flow deck track this floor?
python drones/tools/linkloss_test.py --uri <uri> --preflight    # 3. all flight checks, no takeoff
python drones/tools/linkloss_test.py --uri <uri> --hover-only   # 4. hover 0.3 m, land by script
python drones/tools/linkloss_test.py --uri <uri> --fly          # 5. stop heartbeat, the app must land
```

Safety rules in the script (`drones/tools/flight_safety.py`, tested by `python -m unittest drones.tests.test_flight_safety`):

- **No takeoff** when the battery is below 3.6 V (resting; short 0.3 m test flights only), USB is plugged in, there is no Flow deck, or the height is outside 0.2-0.5 m.
- The Kalman estimator is reset before takeoff and must settle within 10 s at (0, 0). The first hover test skipped this and flew into a wall.
- **Emergency stop** (motors off, the drone drops from 0.3 m) when it drifts more than `--max-drift` (0.15 m) from the takeoff point, tilts more than 20 deg, climbs 0.25 m above the target, the Kalman x/y variance goes above 0.01 m^2 (the Flow deck lost the floor), telemetry is older than 0.5 s, or you press Ctrl+C. Power-cycle the drone afterwards.
- `--handheld`: hold the drone ~30 cm over the test floor, and move it sideways. `squal` must be well above 0 and x/y must follow your hand. If x/y does not follow, do not fly on that floor.
- Fly over a floor with texture (the Flow deck cannot see plain glossy floors), at least 1.5 m from walls, nobody within 2 m.
- Drone 02 has no Multiranger, so it does not see walls. The drift check uses the drone's own position estimate: it catches drift the estimator sees, and the variance check catches a lost Flow deck. A slow slide the estimator does not notice is not caught, so keep the distance to walls.
- `--hover-only` fails when the app went to LANDING at any moment during the hover, not only at the end.
