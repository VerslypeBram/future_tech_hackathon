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
