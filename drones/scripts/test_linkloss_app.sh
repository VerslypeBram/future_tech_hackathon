#!/usr/bin/env bash
# Host-side test of the linkloss_land failsafe logic (no hardware, no firmware build).
# Compiles the real app source against fake firmware headers and runs it.
# Needs gcc. Usage: bash drones/scripts/test_linkloss_app.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP="$ROOT/drones/firmware_apps/linkloss_land"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

gcc -std=c11 -Wall -Wextra -Werror -I"$APP/test/stubs" \
  -o "$OUT/test_linkloss_land" "$APP/test/test_linkloss_land.c"
"$OUT/test_linkloss_land"
