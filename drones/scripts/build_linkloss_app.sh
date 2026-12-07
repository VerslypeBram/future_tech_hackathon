#!/usr/bin/env bash
# Build the linkloss_land firmware app for the Crazyflie 2.1 Brushless.
# Run on Linux or WSL2. Needs: git, make, python3, gcc-arm-none-eabi (arm-none-eabi-gcc).
# Usage: bash drones/scripts/build_linkloss_app.sh
# Output: drones/firmware_apps/linkloss_land/build/cf21bl.bin
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP="$ROOT/drones/firmware_apps/linkloss_land"

if ! command -v arm-none-eabi-gcc >/dev/null; then
  echo "arm-none-eabi-gcc not found. Install: sudo apt install gcc-arm-none-eabi" >&2
  exit 1
fi

git -C "$ROOT" submodule update --init firmware
git -C "$ROOT/firmware" submodule update --init --recursive

# The firmware Makefiles break on spaces in paths. If the repo path has one,
# build in a copy under ~/.cache (the result is copied back).
BUILD_ROOT="$ROOT"
if [[ "$ROOT" == *" "* ]]; then
  BUILD_ROOT="$HOME/.cache/ignis-fw-build"
  echo "Path has spaces, building in $BUILD_ROOT"
  mkdir -p "$BUILD_ROOT/drones/firmware_apps"
  rsync -a --delete --exclude build/ --exclude .git "$ROOT/firmware/" "$BUILD_ROOT/firmware/"
  # version_gen.py runs `git rev-parse HEAD`, so the copy needs a (dummy) repo.
  if [[ ! -d "$BUILD_ROOT/firmware/.git" ]]; then
    git -C "$BUILD_ROOT/firmware" init -q
    git -C "$BUILD_ROOT/firmware" -c user.name=build -c user.email=build@localhost       commit -q --allow-empty -m "build copy of $(git -C "$ROOT/firmware" rev-parse HEAD)"
  fi
  rsync -a --delete --exclude build/ "$APP/" "$BUILD_ROOT/drones/firmware_apps/linkloss_land/"
fi

cd "$BUILD_ROOT/drones/firmware_apps/linkloss_land"
make cf21bl_defconfig
make -j"$(nproc)"

if [[ "$BUILD_ROOT" != "$ROOT" ]]; then
  mkdir -p "$APP/build"
  cp build/cf21bl.bin build/cf21bl.elf "$APP/build/"
fi
echo "Built: $APP/build/cf21bl.bin"
