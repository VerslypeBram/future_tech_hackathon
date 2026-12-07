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
bash drones/scripts/build_linkloss_app.sh   # -> drones/firmware_apps/linkloss_land/build/cf21bl.bin
```

The firmware Makefiles cannot handle spaces in paths. If the repo path has one, the script builds in a copy under `~/.cache/ignis-fw-build` and copies the result back.

### Test without hardware

The failsafe logic is tested on the PC: the real `linkloss_land.c` is compiled against fake firmware headers and driven with a fake clock. Needs only `gcc`.

```bash
bash drones/scripts/test_linkloss_app.sh   # 20 checks
```

It covers: no landing before the first heartbeat, no landing at exactly 2000 ms, one land command per link loss, re-arming after a new heartbeat, `linkloss.enable = 0`, no landing on the ground, and 32-bit tick wraparound. It does not prove that the firmware runs on the chip.

One behaviour to know: if the link is already lost and the drone is then flown by something else (e.g. cfclient), it lands immediately.

### Flash and test on hardware (not verified yet)

The hardware test has not been completed, so the on-board behaviour is untested. This runs only on a real Crazyflie 2.1 Brushless or in full SITL such as CrazySim, not in our Python sim.

- Flash with the radio bootloader: `cfloader flash drones/firmware_apps/linkloss_land/build/cf21bl.bin stm32-fw -w radio://0/80/2M` (or press the power button next to M1 for 3 s until M2 and M3 blink blue, and leave out `-w`).
- **Do not flash over USB DFU.** Bitcraze documents DFU as a recovery mode. Our attempt left a drone that no longer booted (solid blue M2, `Descriptor Request Failed` on USB), and even a plain `cf21bl` build did not start. The cause is not found. Use the radio bootloader.
- Then `python drones/tools/linkloss_test.py` (ground, no motors), `--hover-only` (hover, failsafe not tested) and `--fly` (the real test). Fly at 0.3 m first, with a Flow deck, a clear area and a hand on the power button.
- On Windows, `cflib` 0.1.34 needs the **libusb-win32** driver for the Crazyradio (Zadig), not WinUSB.
