#!/usr/bin/env bash
# Boots an installed Android emulator and runs RoMix on it in dev mode.
#
#   scripts/android-run-emulator.sh phone    # pixel_phone on emulator-5556
#   scripts/android-run-emulator.sh tablet   # pixel_tablet on emulator-5558
#   scripts/android-run-emulator.sh --list
#   scripts/android-run-emulator.sh my_avd   # any installed AVD
#
# `tauri android dev` builds the frontend + Rust and deploys to the booted
# emulator. Set ROMIX_ANDROID_PHONE_AVD or ROMIX_ANDROID_TABLET_AVD to use
# different names for the shortcuts, and ROMIX_ANDROID_EMULATOR_PORT to select
# a port when launching an AVD by name.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

# Preserve an explicit AVD directory; otherwise allow the legacy local directory
# as a fallback when a requested phone/tablet is not in the default directory.
AVD_HOME_EXPLICIT="${ANDROID_AVD_HOME+x}"
# shellcheck disable=SC1091
source "$REPO/scripts/android-env.sh"

command -v emulator >/dev/null || { echo "Android emulator not found in ANDROID_HOME." >&2; exit 1; }
KIND="${1:-phone}"
if [ "$KIND" = "--list" ]; then
  emulator -list-avds
  exit 0
fi
case "$KIND" in
  phone)  AVD="${ROMIX_ANDROID_PHONE_AVD:-pixel_phone}"; PORT=5556 ;;
  tablet) AVD="${ROMIX_ANDROID_TABLET_AVD:-pixel_tablet}"; PORT=5558 ;;
  -*) echo "Usage: $0 [phone|tablet|AVD_NAME|--list]" >&2; exit 1 ;;
  *) AVD="$KIND"; PORT=5560 ;;
esac
PORT="${ROMIX_ANDROID_EMULATOR_PORT:-$PORT}"
case "$PORT" in *[!0-9]*|'') echo "Invalid emulator port: $PORT" >&2; exit 1 ;; esac
if ! emulator -list-avds | grep -Fqx -- "$AVD"; then
  if [ -z "$AVD_HOME_EXPLICIT" ] && [ -d "$HOME/android-avd" ] && \
     ANDROID_AVD_HOME="$HOME/android-avd" emulator -list-avds | grep -Fqx -- "$AVD"; then
    export ANDROID_AVD_HOME="$HOME/android-avd"
  else
    echo "AVD '$AVD' not found. Available AVDs:" >&2
    emulator -list-avds >&2
    exit 1
  fi
fi
SERIAL="emulator-$PORT"
EXISTING_SERIAL=""
while IFS= read -r CANDIDATE; do
  case "$CANDIDATE" in emulator-*) ;; *) continue ;; esac
  RUNNING_AVD="$(adb -s "$CANDIDATE" emu avd name 2>/dev/null | head -1 | tr -d '\r' || true)"
  if [ "$RUNNING_AVD" = "$AVD" ]; then
    EXISTING_SERIAL="$CANDIDATE"
    break
  fi
done < <(adb devices | awk 'NR > 1 && $2 == "device" {print $1}')

if [ -n "$EXISTING_SERIAL" ]; then
  SERIAL="$EXISTING_SERIAL"
  echo "==> $AVD ($SERIAL) already connected."
elif adb devices | awk 'NR > 1 {print $1}' | grep -Fxq "$SERIAL"; then
  RUNNING_AVD="$(adb -s "$SERIAL" emu avd name | head -1 | tr -d '\r')"
  echo "Port $PORT is already used by AVD '$RUNNING_AVD'; choose another port." >&2
  exit 1
else
  echo "==> Booting $AVD ($SERIAL)..."
  nohup emulator -avd "$AVD" -port "$PORT" -no-snapshot -no-boot-anim \
    -use-keycode-forwarding > "${TMPDIR:-/tmp}/romix-emulator-$PORT.log" 2>&1 &
fi
booted=""
for _ in $(seq 1 72); do
  booted="$(adb -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  [ "$booted" = "1" ] && break
  sleep 5
done
if [ "$booted" != "1" ]; then
  echo "Emulator $SERIAL did not finish booting; see ${TMPDIR:-/tmp}/romix-emulator-$PORT.log." >&2
  exit 1
fi
echo "==> $SERIAL booted."

# adb and cargo-mobile2 honor ANDROID_SERIAL to target a specific device when
# more than one emulator/device is connected.
export ANDROID_SERIAL="$SERIAL"

echo "==> Running RoMix on $AVD (tauri android dev)..."
pnpm tauri android dev
