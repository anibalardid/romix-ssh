# RoMix Android Dev Workflow

Build the Android app from source on your own machine and run it on a phone or emulator.

## TL;DR

```
# build (server or laptop) — produces a debug-signed APK
source scripts/android-env.sh && pnpm tauri android build --apk --debug

# install + launch on a USB phone (laptop)
scripts/android-deploy.sh <apk-path>

# drive it from Claude Code (laptop), MCP in android mode
PLATFORM=android  → launch_app / capture_screenshot / click_element / type_text / ...
```

## 1. Build the APK

Build natively with the Android SDK:

```
source scripts/android-env.sh
pnpm tauri android build --apk --debug
```

`android-env.sh` uses your configured SDK/AVDs and checks common default paths. Output is a
**debug** APK under `src-tauri/gen/android/app/build/outputs/apk/`, signed with the local
Android debug keystore. Builds signed with a different key require uninstalling the old app first.

To build only the ARM64 APK without an emulator, set `ANDROID_HOME`, `NDK_HOME`
and `JAVA_HOME` for the installed SDK, NDK and Java 21, then run:

```sh
pnpm tauri android build --target aarch64 --apk --debug  # debug APK
pnpm tauri android build --target aarch64 --apk          # optimized APK
```

The repository's `.env.example` shows the toolchain variables; copy it to
`.env`, edit the paths, and load it with `set -a; source .env; set +a` if you
prefer a local configuration file. It is not loaded automatically.

On a machine configured with `scripts/android-env.sh`,
`scripts/android-build-apk.sh` runs the ARM64 release build.

The optimized APK is unsigned unless you configure your own signing key. A
debug APK uses your local Android debug key. Keep signing keys and passwords out
of Git. Build outputs remain ignored by Git.

To choose an Android emulator, use `python3 scripts/romix.py` or run:

```sh
scripts/android-run-emulator.sh --list
scripts/android-run-emulator.sh phone       # AVD pixel_phone
scripts/android-run-emulator.sh tablet      # AVD pixel_tablet
scripts/android-run-emulator.sh MY_AVD_NAME # any installed AVD
```

The `phone` and `tablet` shortcuts can be changed with
`ROMIX_ANDROID_PHONE_AVD` and `ROMIX_ANDROID_TABLET_AVD`. An already-running
matching AVD is reused; a port used by a different emulator is not disturbed.
Set `ANDROID_AVD_HOME` if your AVDs are in a non-default directory. The emulator
command builds and runs RoMix on the chosen AVD.

After local Android or desktop builds, reclaim repository-local build output with:

```bash
python3 scripts/romix.py --clean
```

The cleanup is allowlisted: it removes generated Gradle/Tauri/Rust outputs and
local test/frontend caches, but does not remove the tracked Android project,
source files, signing keys, app data, `node_modules`, or global package caches.

## 2. Reach the phone from WSL

WSL2 cannot see a USB phone natively. Pick one:

1. **(recommended) Windows-hosted adb server.** Install Android platform-tools on Windows, plug the
   phone into Windows, and on Windows run:
   ```
   adb -a -P 5037 nodaemon server
   ```
   Then in WSL:
   ```
   export ADB_SERVER_SOCKET=tcp:<windows-host-ip>:5037
   adb devices        # should list the phone
   ```
   `<windows-host-ip>` is usually the WSL gateway (`ip route show | awk '/default/{print $3}'`) or
   the Windows LAN IP. Every `adb` call — scripts *and* the MCP — then proxies to the phone with no
   code change.
2. **usbipd-win.** `usbipd attach --wsl --busid <id>` to pass the USB device into WSL; native Linux
   `adb` then sees it directly. Re-attach on each replug.

Prereqs on the phone: Developer Options → USB debugging ON (authorize the RSA prompt).

## 3. Install + launch

```
scripts/android-deploy.sh <apk-path>
# = adb install -r <apk> ; adb shell am start -n com.romix.app/.MainActivity
```
Then confirm the WebView exposes its CDP socket:
```
adb shell grep -a webview_devtools_remote /proc/net/unix     # -> @webview_devtools_remote_<pid>
```
(Only present because this is a `--debug` build; Tauri enables WebView debugging there.)

## 4. On the phone

Native dialogs (permission prompts, the system file picker) are outside the WebView. Drive them with
`adb shell input tap/keyevent` if you need to. Click-automation is not part of this repo.

## 5. Feature-compatibility triage (DO THIS FIRST on device)

A successful cross-compile only proves the code links for the Android ABI — **not** that features
work at runtime. The Android app sandbox (SELinux, no arbitrary process spawn, no raw devices, scoped
storage) breaks several host-integration features. Walk this list once the app is on the phone:

| Feature | Expectation on Android | Action |
|---|---|---|
| OS keychain / secret storage | Android Keystore backend is wired through JNI | Verify vault creation, unlock and restart on device. |
| Local terminal (PTY/shell) | ❌ Sandbox blocks `/dev/ptmx` + shell spawn | Redesign or disable on Android. |
| Serial console | ❌ No `/dev/tty*`; needs USB-host API | Native rewrite or disable. |
| Local Docker | ⚠️ No local daemon | Allow remote (TCP/SSH) only. |
| Process list / metrics | ⚠️ `/proc` restricted to own process | Expect mostly non-functional. |
| SSH / SFTP / port-forward / Proxmox / remote Docker | ✅ Network clients | Expect to work; verify. |

Use the MCP to launch each feature, screenshot, and record what throws. File one issue per gap.

## Notes / gotchas
- `src-tauri/gen/android` (the Gradle project) is tracked; local signing keys and generated build files are not.
- `machine-uid` is excluded from mobile builds (no Android backend); the machine fingerprint comes from
  `Settings.Secure.ANDROID_ID` via JNI (`src-tauri/src/commands/vault.rs`).
- Install size only matters for the one-time `adb install` over USB; runtime footprint is normal. A
  `--release` build (or a dev `strip="debuginfo"` profile) shrinks the `.so` dramatically if needed.
