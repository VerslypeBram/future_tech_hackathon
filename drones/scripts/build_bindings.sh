#!/usr/bin/env bash
# Build the cffirmware Python bindings (Crazyflie 2.1 Brushless config) and
# package them as a wheel in drones/vendor/.
# Run on Linux or WSL2. Needs: git, make, gcc, swig, python3 + pip + numpy.
# Usage: bash drones/scripts/build_bindings.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
FW="$ROOT/firmware"
OUT="$ROOT/drones/vendor"
PY="${PYTHON:-python3}"

git -C "$ROOT" submodule update --init --recursive firmware

cd "$FW"
make cf21bl_defconfig
make bindings_python PYTHON="$PY"

# The upstream `make python_wheel` target breaks on recent setuptools and
# hardcodes a cp38 filename, so package the built module ourselves.
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp "$FW"/build/cffirmware.py "$FW"/build/_cffirmware*.so "$STAGE"/
cat > "$STAGE/setup.py" <<'PYEOF'
from setuptools import setup, Distribution

class BinDist(Distribution):
    def has_ext_modules(self):
        return True  # force a platform-specific wheel tag

setup(
    name="cffirmware",
    version="2026.8",
    py_modules=["cffirmware"],
    packages=[""],
    package_dir={"": "."},
    package_data={"": ["_cffirmware*.so"]},
    distclass=BinDist,
)
PYEOF
mkdir -p "$OUT"
# A throwaway venv avoids distro-patched setuptools (Debian/Ubuntu) breaking bdist_wheel.
"$PY" -m venv "$STAGE/venv"
"$STAGE/venv/bin/pip" install -q setuptools wheel
(cd "$STAGE" && "$STAGE/venv/bin/python" setup.py -q bdist_wheel -d "$OUT")
echo "Wheel written to $OUT:"
ls "$OUT"/*.whl
echo "Install with: pip install --force-reinstall $OUT/cffirmware-*.whl"
