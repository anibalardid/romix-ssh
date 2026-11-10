#!/usr/bin/env bash
# Builds the Android ARM64 release APK natively, using the external-volume SDK
# (see android-env.sh).
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

# shellcheck disable=SC1091
source "$REPO/scripts/android-env.sh"

echo "==> Building Android ARM64 release APK..."
pnpm tauri android build --target aarch64 --apk
