#!/usr/bin/env bash
# Build the linkloss_land firmware app for the Crazyflie 2.1 Brushless (default)
# or the standard Crazyflie 2.1 (PLATFORM=cf2).
# Run on Linux or WSL2. Needs: git, make, python3, gcc-arm-none-eabi (arm-none-eabi-gcc).
# Usage:
#   bash drones/scripts/build_linkloss_app.sh                 # Brushless -> build/cf21bl.bin
#   PLATFORM=cf2 bash drones/scripts/build_linkloss_app.sh    # standard 2.1 -> build/cf2.bin
#   FIRMWARE_REF=HEAD bash ...                                 # build on the submodule commit instead
# The firmware sources come from release tag 2026.08 by default (FIRMWARE_REF), not
# from the submodule commit, which is 100+ dev commits later: with that dev build the
# Flow deck camera read all zeros on drone 02 and the drone could not hold position.
# Never flash the cf21bl binary on a standard 2.1, or the other way round.
set -euo pipefail

PLATFORM="${PLATFORM:-cf21bl}"
FIRMWARE_REF="${FIRMWARE_REF:-2026.08}"
if [[ "$PLATFORM" != "cf21bl" && "$PLATFORM" != "cf2" ]]; then
  echo "PLATFORM must be cf21bl (Brushless) or cf2 (standard 2.1), got: $PLATFORM" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP="$ROOT/drones/firmware_apps/linkloss_land"

if ! command -v arm-none-eabi-gcc >/dev/null; then
  echo "arm-none-eabi-gcc not found. Install: sudo apt install gcc-arm-none-eabi" >&2
  exit 1
fi

git -C "$ROOT" submodule update --init firmware
git -C "$ROOT/firmware" submodule update --init --recursive

# Always build in a copy under ~/.cache: the firmware Makefiles break on spaces in
# paths, and the copy holds the sources of FIRMWARE_REF without touching the submodule.
BUILD_ROOT="$HOME/.cache/ignis-fw-build"
FW_COMMIT="$(git -C "$ROOT/firmware" rev-parse "$FIRMWARE_REF^{commit}")"
echo "Building firmware $FIRMWARE_REF ($FW_COMMIT) in $BUILD_ROOT"
rm -rf "$BUILD_ROOT/firmware"
mkdir -p "$BUILD_ROOT/firmware" "$BUILD_ROOT/drones/firmware_apps"
git -C "$ROOT/firmware" archive "$FW_COMMIT" | tar -x -C "$BUILD_ROOT/firmware"
# git archive leaves the nested submodules (vendor/*) empty: take them from the checkout.
# Refuse when the ref pins other vendor versions than the checkout has.
if [[ "$(git -C "$ROOT/firmware" rev-parse "$FW_COMMIT:vendor")" != "$(git -C "$ROOT/firmware" rev-parse HEAD:vendor)" ]]; then
  echo "vendor/ submodules of $FIRMWARE_REF differ from the checkout; check out $FIRMWARE_REF in firmware/ first" >&2
  exit 1
fi
rsync -a --exclude .git "$ROOT/firmware/vendor/" "$BUILD_ROOT/firmware/vendor/"
# version_gen.py runs git, so the copy needs a (dummy) repo.
git -C "$BUILD_ROOT/firmware" init -q
git -C "$BUILD_ROOT/firmware" -c user.name=build -c user.email=build@localhost   commit -q --allow-empty -m "build copy of $FIRMWARE_REF $FW_COMMIT"
rsync -a --delete --exclude build/ "$APP/" "$BUILD_ROOT/drones/firmware_apps/linkloss_land/"

cd "$BUILD_ROOT/drones/firmware_apps/linkloss_land"
rm -rf build  # never mix objects of another platform
make "${PLATFORM}_defconfig"
make -j"$(nproc)"

mkdir -p "$APP/build"
cp "build/${PLATFORM}.bin" "build/${PLATFORM}.elf" "$APP/build/"
echo "$FIRMWARE_REF $FW_COMMIT" > "$APP/build/${PLATFORM}.firmware-ref"
echo "Built: $APP/build/${PLATFORM}.bin on firmware $FIRMWARE_REF"
