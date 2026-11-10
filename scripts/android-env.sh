#!/usr/bin/env bash
# Loads the Android toolchain for the current shell (sourced, not executed).
# Respects ANDROID_HOME, ANDROID_AVD_HOME and JAVA_HOME when set.
# Usage: source scripts/android-env.sh
#
# Uses Java 21 (Zulu) for Android builds only, leaving the system Java alone.

if [ -z "${ANDROID_HOME:-}" ]; then
  if [ -n "${ANDROID_SDK_ROOT:-}" ]; then
    ANDROID_HOME="$ANDROID_SDK_ROOT"
  elif [ -d "$HOME/android-sdk" ]; then
    ANDROID_HOME="$HOME/android-sdk"
  elif [ "$(uname -s)" = Darwin ]; then
    ANDROID_HOME="$HOME/Library/Android/sdk"
  else
    ANDROID_HOME="$HOME/Android/Sdk"
  fi
fi
export ANDROID_HOME
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export ANDROID_USER_HOME="${ANDROID_USER_HOME:-$HOME/.android}"
if [ -z "${ANDROID_AVD_HOME:-}" ] && [ ! -d "$ANDROID_USER_HOME/avd" ] && [ -d "$HOME/android-avd" ]; then
  export ANDROID_AVD_HOME="$HOME/android-avd"
fi

# Java 21 only for Android builds.
if [ -z "${JAVA_HOME:-}" ] && [ -x "/usr/libexec/java_home" ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
fi
[ -z "${JAVA_HOME:-}" ] || export JAVA_HOME

export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"

if [ ! -x "$ANDROID_HOME/platform-tools/adb" ]; then
  echo "Android SDK not found at $ANDROID_HOME" >&2
  echo "Set ANDROID_HOME to your Android SDK directory." >&2
  return 1 2>/dev/null || exit 1
fi

