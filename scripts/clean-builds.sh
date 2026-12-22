#!/usr/bin/env bash
# Clean stale Rust build artifacts from `target/` and Python bytecode caches.
#
# Usage:
#   scripts/clean-builds.sh              # remove stale/old artifacts (safe default)
#   scripts/clean-builds.sh --dry-run    # print what WOULD be removed, change nothing
#   scripts/clean-builds.sh --all        # full `cargo clean` (wipes the entire target/)
#
# Default mode removes only OLD / redundant artifacts:
#   * Stale mobile cross-compile targets: aarch64-linux-android,
#     aarch64-apple-ios, aarch64-apple-ios-sim (reproducible rebuilds).
#   * The old host cross-compile tree `target/aarch64-apple-darwin/` — a duplicate
#     of the host build (host artifacts live in target/{debug,release}), and it
#     holds the stale RoMix 1.0.0 dmg.
#   * `incremental/` compile caches under every target profile.
#   * Stray create-dmg temp files (rw.*.dmg) left behind by interrupted bundles.
#   * Python `__pycache__` directories.
#
# It deliberately KEEPS:
#   * target/release — current RoMix release host binary
#   * target/debug   — current host debug binary (only its incremental cache is
#     removed)
#   * node_modules / dist — frontend outputs, separate from Rust targets
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

TARGET_DIR="target"

DRY_RUN=0
FULL=0
for arg in "$@"; do
  case "$arg" in
    --dry-run|-n) DRY_RUN=1 ;;
    --all|-a)     FULL=1 ;;
    -h|--help)    sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg (try --help)" >&2; exit 2 ;;
  esac
done

# Print the path we are about to remove (with its size) and, unless --dry-run,
# actually remove it.
remove_path() {
  local p="$1"
  if [[ -e "$p" || -L "$p" ]]; then
    local size
    size="$(du -sh "$p" 2>/dev/null | cut -f1)"
    if (( DRY_RUN )); then
      echo "  (dry-run) rm -rf $p   [$size]"
    else
      echo "  rm -rf $p   [$size]"
      rm -rf "$p"
    fi
  fi
}

initial_size="$(du -sh "$TARGET_DIR" 2>/dev/null | cut -f1)"

if (( FULL )); then
  echo "==> full clean (cargo clean)"
  if (( DRY_RUN )); then
    echo "  (dry-run) would run: cargo clean   [$initial_size]"
  else
    cargo clean
  fi
else
  echo "==> stale mobile cross-compile targets"
  for triple in aarch64-linux-android aarch64-apple-ios aarch64-apple-ios-sim; do
    remove_path "$TARGET_DIR/$triple"
  done

  echo "==> old host cross-compile tree (duplicate of target/release, holds 1.0.0 dmg)"
  remove_path "$TARGET_DIR/aarch64-apple-darwin"

  echo "==> incremental compile caches"
  while IFS= read -r -d '' d; do
    remove_path "$d"
  done < <(find "$TARGET_DIR" -type d -name incremental -print0 2>/dev/null || true)

  echo "==> stray create-dmg temp files"
  while IFS= read -r -d '' f; do
    remove_path "$f"
  done < <(find "$TARGET_DIR" -name 'rw.*.dmg' -print0 2>/dev/null || true)
fi

echo "==> Python bytecode caches"
while IFS= read -r -d '' d; do
  remove_path "$d"
done < <(find . -type d -name __pycache__ -not -path './node_modules/*' -print0 2>/dev/null || true)

echo ""
if (( DRY_RUN )); then
  echo "Dry-run complete: nothing was changed."
else
  remaining_size="$(du -sh "$TARGET_DIR" 2>/dev/null | cut -f1 || echo "0")"
  echo "Done. target/ went from ${initial_size:-?} to ${remaining_size:-0}."
fi
