#!/usr/bin/env python3
"""RoMix developer menu.

A single executable helper to inspect the toolchain, install Rust/Cargo in an
OS-aware way, and build or run RoMix for the current or a target platform.

Safety model: every command that mutates the machine is printed first and must
be confirmed. Pass --dry-run to only print the commands, or --yes to skip the
per-command confirmation (the command is still printed).
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import textwrap
import time

BANNER = r"""
ROMIX SSH
"""

WINDOWS = os.name == "nt"


def color(code: str, text: str) -> str:
    if WINDOWS or not sys.stdout.isatty():
        return text
    return f"\033[{code}m{text}\033[0m"


def bold(text: str) -> str:
    return color("1", text)


def dim(text: str) -> str:
    return color("2", text)


def ok(text: str) -> str:
    return color("32", text)


def warn(text: str) -> str:
    return color("33", text)


def err(text: str) -> str:
    return color("31", text)


def detect_os() -> str:
    system = platform.system().lower()
    if system == "darwin":
        return "macos"
    if system == "linux":
        return "linux"
    if system == "windows":
        return "windows"
    return system


def detect_arch() -> str:
    machine = platform.machine().lower()
    if machine in ("arm64", "aarch64"):
        return "arm64"
    if machine in ("x86_64", "amd64"):
        return "x86_64"
    return machine


def which(*names: str) -> str | None:
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    return None


class Runner:
    """Prints every command; confirms and/or dry-runs mutating ones."""

    def __init__(self, dry_run: bool, assume_yes: bool) -> None:
        self.dry_run = dry_run
        self.assume_yes = assume_yes

    def show(self, command: str) -> None:
        print(f"  {dim('$')} {command}")

    def confirm(self, prompt: str, *, default_yes: bool = False) -> bool:
        if self.assume_yes:
            return True
        hint = f"[{bold('Y')}/n]" if default_yes else "[y/N]"
        try:
            answer = input(f"  {prompt} {hint}: ").strip().lower()
        except EOFError:
            return False
        if not answer:
            return default_yes
        return answer in ("y", "yes", "s", "si", "sí")

    def run(
        self,
        args: list[str],
        *,
        cwd: str | None = None,
        confirm: bool = True,
        check: bool = True,
    ) -> int:
        printable = " ".join(self.quote(a) for a in args)
        self.show(printable)
        if self.dry_run:
            print(f"  {warn('[dry-run]')} not executed")
            return 0
        if confirm and not self.confirm("Run this command?", default_yes=True):
            print(f"  {warn('skipped')} — type y to run it")
            return 0
        try:
            completed = subprocess.run(args, cwd=cwd)
        except FileNotFoundError as exc:
            print(f"  {err('command not found:')} {exc.filename}")
            if check:
                raise SystemExit(1) from exc
            return 127
        if check and completed.returncode != 0:
            print(f"  {err('command failed with exit code')} {completed.returncode}")
            raise SystemExit(completed.returncode)
        return completed.returncode

    def shell(self, command: str, *, confirm: bool = True, check: bool = True) -> int:
        self.show(command)
        if self.dry_run:
            print(f"  {warn('[dry-run]')} not executed")
            return 0
        if confirm and not self.confirm("Run this command?", default_yes=True):
            print(f"  {warn('skipped')} — type y to run it")
            return 0
        shell = "cmd" if WINDOWS else "/bin/sh"
        flag = "/c" if WINDOWS else "-c"
        completed = subprocess.run([shell, flag, command])
        if check and completed.returncode != 0:
            print(f"  {err('command failed with exit code')} {completed.returncode}")
            raise SystemExit(completed.returncode)
        return completed.returncode

    @staticmethod
    def quote(arg: str) -> str:
        if not arg or any(ch in arg for ch in " \t\"'\\|&;<>()$`"):
            return "'" + arg.replace("'", "'\\''") + "'"
        return arg


def environment_report() -> None:
    rows = [
        ("OS", f"{detect_os()} ({platform.release()})"),
        ("Arch", detect_arch()),
        ("Python", platform.python_version()),
        ("node", which("node") or warn("missing")),
        ("pnpm", which("pnpm") or warn("missing")),
        ("cargo", which("cargo") or warn("missing")),
        ("rustc", which("rustc") or warn("missing")),
        ("git", which("git") or warn("missing")),
    ]
    print(bold("\nEnvironment"))
    for label, value in rows:
        print(f"  {label:<8} {value}")
    print()


def repo_root() -> str:
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def require_tools(runner: Runner, tools: list[tuple[str, str]]) -> bool:
    missing = [(label, hint) for label, hint in tools if not which(label)]
    if not missing:
        return True
    print(warn("Missing required tools:"))
    for label, hint in missing:
        print(f"  - {label}: {hint}")
    print(f"\nUse the {bold('Prerequisites')} menu to install them, then try again.\n")
    return False


def ensure_node(runner: Runner) -> None:
    if not require_tools(runner, [("node", "https://nodejs.org"), ("pnpm", "corepack enable")]):
        return
    runner.run(["pnpm", "install"], cwd=repo_root())


# ── Rust / Cargo ─────────────────────────────────────────────────────────────


def install_cargo(runner: Runner) -> None:
    print(bold("\nInstall Rust / Cargo"))
    print("  The installation method depends on your operating system.\n")
    os_name = detect_os()

    if os_name == "macos":
        options = [
            ("rustup (official, recommended)", "rustup"),
            ("Homebrew (brew install rust)", "brew"),
        ]
    elif os_name == "linux":
        options = [
            ("rustup (official, recommended)", "rustup"),
        ]
    elif os_name == "windows":
        options = [
            ("winget (Rustlang.Rustup)", "winget"),
            ("rustup-init.exe (official downloader)", "rustup-init"),
        ]
    else:
        print(err(f"Unsupported operating system: {os_name}"))
        return

    for index, (label, _key) in enumerate(options, start=1):
        print(f"  {index}. {label}")
    print("  b. Back")

    choice = input(f"\n  Choice: {bold('1')}> ").strip() or "1"
    if choice.lower() == "b":
        return
    try:
        method = options[int(choice) - 1][1]
    except (ValueError, IndexError):
        print(err("Invalid choice."))
        return

    if method == "rustup":
        # The official installer is the portable, OS-independent path.
        if os_name == "windows":
            runner.shell(
                "winget install --id Rustlang.Rustup -e",
                confirm=True,
            )
        else:
            runner.shell(
                "curl --proto '=https' --tlsv1.2 -sSf "
                "https://sh.rustup.rs | sh -s -- -y",
                confirm=True,
            )
            print(
                dim(
                    "  After it finishes, open a new shell or run "
                    "`source \"$HOME/.cargo/env\"`."
                )
            )
    elif method == "brew":
        if not which("brew"):
            print(err("Homebrew is not installed: https://brew.sh"))
            return
        runner.run(["brew", "install", "rust"], confirm=True)
    elif method == "winget":
        runner.run(["winget", "install", "--id", "Rustlang.Rustup", "-e"], confirm=True)
    elif method == "rustup-init":
        print(
            dim(
                "  Download https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/"
                "rustup-init.exe and run it."
            )
        )


def install_node(runner: Runner) -> None:
    print(bold("\nInstall Node.js / pnpm"))
    os_name = detect_os()
    if os_name == "macos":
        if which("brew"):
            runner.run(["brew", "install", "node"], confirm=True)
        else:
            print(err("Install Homebrew first: https://brew.sh"), )
            return
    elif os_name == "linux":
        print("  Examples:")
        print("    Debian/Ubuntu: sudo apt install -y nodejs npm")
        print("    Fedora:        sudo dnf install -y nodejs")
        if runner.confirm("Run the Debian/Ubuntu command?"):
            runner.shell("sudo apt install -y nodejs npm")
        else:
            return
    elif os_name == "windows":
        runner.run(["winget", "install", "OpenJS.NodeJS.LTS", "-e"], confirm=True)
    else:
        print(err(f"Unsupported operating system: {os_name}"))
        return
    runner.run(["corepack", "enable"], confirm=True, check=False)
    runner.run(["corepack", "prepare", "pnpm@11.5.2", "--activate"], confirm=True, check=False)


# ── Build / run ──────────────────────────────────────────────────────────────


def tauri(options: list[str]) -> list[str]:
    return ["pnpm", "tauri", *options]


# Local builds do not generate updater artifacts.
LOCAL_BUILD_CONFIG = '{"bundle":{"createUpdaterArtifacts":false}}'


def build_args(*options: str) -> list[str]:
    """`tauri build` options for a local desktop build (no updater signing)."""
    return ["build", *options, "--config", LOCAL_BUILD_CONFIG]


def desktop_bundle_targets() -> str:
    """Return bundle formats supported by the current desktop OS."""
    return {
        "macos": "dmg",
        "windows": "nsis,msi",
        "linux": "appimage,deb,rpm",
    }.get(detect_os(), "")


def run_dev(runner: Runner) -> None:
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    print(
        dim(
            "  `pnpm tauri dev` runs the Vite dev server and the Rust app together. "
            "The first run compiles Rust and can take several minutes."
        )
    )
    runner.run(tauri(["dev"]), cwd=repo_root(), confirm=True)


def build_current(runner: Runner) -> None:
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    targets = desktop_bundle_targets()
    if not targets:
        print(warn(f"  Desktop bundles are not configured for {detect_os()}."))
        return
    print(dim(f"  Building local desktop bundle(s): {targets}."))
    runner.run(tauri(build_args("--bundles", targets)), cwd=repo_root(), confirm=True)


def build_macos(runner: Runner) -> None:
    if detect_os() != "macos":
        print(warn("  macOS bundles must be built on macOS."))
        return
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    print(dim("  Building a local DMG containing the RoMix.app bundle."))
    runner.run(tauri(build_args("--bundles", "dmg")), cwd=repo_root(), confirm=True)


def build_linux(runner: Runner) -> None:
    if detect_os() != "linux":
        print(warn("  Linux bundles must be built on Linux (or a container)."))
        return
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    print(dim("  Building local Linux bundles: AppImage, deb, and rpm."))
    runner.run(tauri(build_args("--bundles", "appimage,deb,rpm")), cwd=repo_root(), confirm=True)


def build_windows(runner: Runner) -> None:
    if detect_os() != "windows":
        print(warn("  Windows installers must be built on Windows."))
        return
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    print(dim("  Building local Windows bundles: NSIS and MSI."))
    runner.run(tauri(build_args("--bundles", "nsis,msi")), cwd=repo_root(), confirm=True)


def run_android_emulator(runner: Runner, device: str) -> None:
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    if detect_os() == "windows":
        name = {"phone": os.environ.get("ROMIX_ANDROID_PHONE_AVD", "pixel_phone"),
                "tablet": os.environ.get("ROMIX_ANDROID_TABLET_AVD", "pixel_tablet")}.get(device, device)
        runner.run(tauri(["android", "dev", name]), cwd=repo_root(), confirm=True)
        return
    script = os.path.join(repo_root(), "scripts", "android-run-emulator.sh")
    print(dim(f"  Boots the Android {device} emulator and runs RoMix on it."))
    runner.run([script, device], cwd=repo_root(), confirm=True)


def build_android_apk(runner: Runner) -> None:
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    print(dim("  Builds an Android ARM64 APK using the configured SDK."))
    if detect_os() == "windows":
        runner.run(tauri(["android", "build", "--target", "aarch64", "--apk"]),
                   cwd=repo_root(), confirm=True)
    else:
        script = os.path.join(repo_root(), "scripts", "android-build-apk.sh")
        runner.run([script], cwd=repo_root(), confirm=True)


def run_android_custom(runner: Runner) -> None:
    name = input("  Android AVD name (see emulator list): ").strip()
    if name:
        run_android_emulator(runner, name)


def list_android_emulators(runner: Runner) -> None:
    if detect_os() == "windows":
        sdk = os.environ.get("ANDROID_HOME") or os.path.join(os.environ.get("LOCALAPPDATA", ""), "Android", "Sdk")
        candidate = os.path.join(sdk, "emulator", "emulator.exe")
        executable = candidate if os.path.isfile(candidate) else which("emulator")
        if not executable:
            print(warn("  Android emulator not found. Set ANDROID_HOME or add it to PATH."))
            return
        runner.run([executable, "-list-avds"], cwd=repo_root(), confirm=False)
        return
    script = os.path.join(repo_root(), "scripts", "android-run-emulator.sh")
    runner.run([script, "--list"], cwd=repo_root(), confirm=False)


def run_ios_simulator(runner: Runner, device_name: str) -> None:
    if detect_os() != "macos":
        print(warn("  iOS simulator builds only run on macOS with Xcode."))
        return
    if not which("xcrun"):
        print(warn("  Missing xcrun — install Xcode first."))
        return
    script = os.path.join(repo_root(), "scripts", "ios-emulator.sh")
    print(dim("  Builds RoMix for the iOS simulator and boots the device."))
    runner.run([script, device_name], cwd=repo_root(), confirm=True)


def run_ios_custom(runner: Runner) -> None:
    name = input("  iOS simulator name (see simulator list): ").strip()
    if name:
        run_ios_simulator(runner, name)


def list_ios_simulators(runner: Runner) -> None:
    if detect_os() != "macos" or not which("xcrun"):
        print(warn("  Listing iOS simulators requires macOS and Xcode."))
        return
    script = os.path.join(repo_root(), "scripts", "ios-emulator.sh")
    runner.run([script, "--list"], cwd=repo_root(), confirm=False)


def _connected_iphone() -> str | None:
    """Name of the first physical (non-simulator) iPhone or iPad, or None."""
    try:
        out = subprocess.run(
            ["xcrun", "xctrace", "list", "devices"],
            capture_output=True, text=True, timeout=15,
        ).stdout
    except Exception:
        return None
    for line in out.splitlines():
        s = line.strip()
        if ("iPhone" in s or "iPad" in s) and "Simulator" not in s and "My Mac" not in s:
            # e.g. "iPhone Example (27.0) (00008150-...)" -> "iPhone Example"
            return s.split(" (")[0]
    return None


def run_ios_device(runner: Runner) -> None:
    if detect_os() != "macos":
        print(warn("  iOS device builds only run on macOS with Xcode."))
        return
    if not which("xcrun"):
        print(warn("  Missing xcrun — install Xcode first."))
        return
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return

    device = _connected_iphone()
    if not device:
        print(warn("  No connected iPhone or iPad detected. Connect or pair it with Xcode, then unlock it."))
        return

    xcodeproj = os.path.join(repo_root(), "src-tauri", "gen", "apple", "romix.xcodeproj")
    if not os.path.isdir(xcodeproj):
        print(warn("  iOS project missing. Restore src-tauri/gen/apple from the repository."))
        return

    print(bold(f"\nBuilding and running on {device}"))
    print("  Cable is not required. Wi-Fi pairing with Xcode is enough.")
    print("  1. Unlock the iPhone and leave it on the same Wi-Fi. Tap \"Trust\" if asked.")
    print("  2. In Xcode, select your own signing team for the iOS target.")
    print("  3. First launch only: on the device, Settings → General → VPN & Device Management →")
    print("     trust your developer certificate. Developer Mode must be on.")
    print(dim("  Requires iOS 15+. A free Apple ID (Personal Team) is enough to sideload."))
    print()

    # tauri-cli 2.11.x deletes its temporary ExportOptions.plist before
    # `ios run` exports the archive (tauri-apps/tauri#14593). The script keeps
    # tauri alive through archive-only, then exports from a stable plist and uses
    # devicectl to install and launch the app.
    script = os.path.join(repo_root(), "scripts", "ios-run-device.sh")
    runner.run([script, device], cwd=repo_root(), confirm=True)


def _require_ios(runner: Runner) -> bool:
    if detect_os() != "macos":
        print(warn("  iOS builds only run on macOS with Xcode."))
        return False
    if not which("xcrun"):
        print(warn("  Missing xcrun — install Xcode first."))
        return False
    return require_tools(runner, [("pnpm", "Prerequisites menu")])


def ios_open_xcode(runner: Runner) -> None:
    if not _require_ios(runner):
        return
    xcodeproj = os.path.join(repo_root(), "src-tauri", "gen", "apple", "romix.xcodeproj")
    if not os.path.isdir(xcodeproj):
        print(warn("  iOS project missing. Restore src-tauri/gen/apple from the repository."))
        return
    with open(os.path.join(repo_root(), "src-tauri", "tauri.conf.json"), encoding="utf-8") as fh:
        store = json.load(fh)
    version = store.get("version", "")
    build = store.get("bundle", {}).get("iOS", {}).get("bundleVersion", "")
    print(bold("\nOpen Xcode"))
    print("  Product → Archive compiles Rust itself. This terminal does not have to stay open.")
    print("  Quit any Xcode you already had open, then archive from the window this opens.")
    print(dim(f"  Version {version}, build {build}."))
    runner.run(["mkdir", "-p", os.path.join(repo_root(), "src-tauri", "gen", "apple", "assets")],
               cwd=repo_root(), confirm=False)
    runner.run(["open", xcodeproj], cwd=repo_root(), confirm=True)


def ios_build_check(runner: Runner) -> None:
    if not _require_ios(runner):
        return
    script = os.path.join(repo_root(), "scripts", "ios-build-check.sh")
    print(dim("  Verifies frontend + device Rust + simulator bundle (no device needed)."))
    runner.run([script], cwd=repo_root(), confirm=True)


def frontend_checks(runner: Runner) -> None:
    if not require_tools(runner, [("pnpm", "Prerequisites menu")]):
        return
    print(bold("\nFrontend checks"))
    runner.run(["pnpm", "exec", "tsc", "--noEmit"], cwd=repo_root(), confirm=True)
    runner.run(["pnpm", "test"], cwd=repo_root(), confirm=True)
    runner.run(["pnpm", "build"], cwd=repo_root(), confirm=True)


# ── Local build cleanup ──────────────────────────────────────────────────────


def local_build_paths() -> list[str]:
    """Allowlisted repo-local outputs created by builds, tests, and tooling.

    This deliberately does not include source directories, generated Android
    project source, user app data, signing keys, or global package caches.
    """
    root = repo_root()
    relative_paths = [
        "target",
        "src-tauri/target",
        "src-tauri/gen/android/.gradle",
        "src-tauri/gen/android/build",
        "src-tauri/gen/android/buildSrc/.gradle",
        "src-tauri/gen/android/buildSrc/build",
        "src-tauri/gen/android/app/build",
        "src-tauri/gen/android/app/.cxx",
        "src-tauri/gen/android/app/.externalNativeBuild",
        "src-tauri/gen/apple/build",
        "src-tauri/gen/apple/DerivedData",
        "src-tauri/gen/apple/.build",
        "node_modules/.cache",
        "node_modules/.vite",
        ".vite",
        ".turbo",
        ".cache",
        "coverage",
        ".pytest_cache",
        "dist",
        "dist-plugin-types",
    ]
    return [os.path.join(root, relative) for relative in relative_paths]


def clean_local_builds(runner: Runner) -> None:
    print(bold("\nClean local build artifacts and caches"))
    print("  This removes only allowlisted, repo-local outputs from builds and tests.")
    print("  It keeps source files, Android/iOS project files, app data, signing keys,")
    print("  node_modules, and global pnpm/Cargo/Gradle caches.\n")

    existing = [path for path in local_build_paths() if os.path.lexists(path)]
    if not existing:
        print(dim("  Nothing to clean — no known local artifacts found.\n"))
        return

    for path in existing:
        kind = "symlink" if os.path.islink(path) else "directory" if os.path.isdir(path) else "file"
        print(f"  {kind:<9} {os.path.relpath(path, repo_root())}")

    if runner.dry_run:
        print(f"\n  {warn('[dry-run]')} nothing removed")
        return
    if not runner.confirm("Remove these local build artifacts and caches?", default_yes=False):
        print(f"  {dim('skipped')}")
        return

    removed = 0
    for path in existing:
        try:
            if os.path.islink(path) or os.path.isfile(path):
                os.unlink(path)
            else:
                shutil.rmtree(path)
            removed += 1
            print(f"  {ok('removed')} {os.path.relpath(path, repo_root())}")
        except OSError as exc:
            print(f"  {err('failed')} {os.path.relpath(path, repo_root())}: {exc}")
    print(dim(f"\n  Cleaned {removed} path(s). The next build will regenerate what it needs.\n"))


# ── App data ─────────────────────────────────────────────────────────────────


def app_data_paths() -> list[str]:
    """Every on-disk location RoMix writes to, per OS.

    Config (connections, keys, local_keys.json) and the encrypted secrets store
    live in the user's home; the webview keeps localStorage/IndexedDB (vault
    selection, UI prefs) in a separate per-app directory.
    """
    home = os.path.expanduser("~")
    os_name = detect_os()

    if os_name == "macos":
        return [
            os.path.join(home, "Library/Application Support/romix"),
            os.path.join(home, "Library/Application Support/com.romix.app"),
            os.path.join(home, "Library/WebKit/romix"),
            os.path.join(home, "Library/WebKit/com.romix.app"),
            os.path.join(home, "Library/Caches/romix"),
            os.path.join(home, "Library/Caches/com.romix.app"),
        ]
    if os_name == "linux":
        return [
            os.path.join(home, ".config/romix"),
            os.path.join(home, ".local/share/romix"),
            os.path.join(home, ".local/share/com.romix.app"),
            os.path.join(home, ".cache/romix"),
            os.path.join(home, ".cache/com.romix.app"),
        ]
    if os_name == "windows":
        roots = [os.environ.get("APPDATA", ""), os.environ.get("LOCALAPPDATA", "")]
        return [
            os.path.join(root, name)
            for root in roots
            if root
            for name in ("romix", "com.romix.app")
        ]
    return []


def reset_app_data(runner: Runner) -> None:
    print(bold("\nReset app data (fresh install)"))
    existing = [p for p in app_data_paths() if os.path.exists(p)]
    if not existing:
        print(dim("  Nothing to reset — no RoMix data found.\n"))
        return

    print("  This backs up and clears the app's local data, so the next launch")
    print("  behaves like a first run (no account, no hosts, no keys).")
    print(warn("  Quit RoMix before continuing.\n"))
    for path in existing:
        print(f"  {path}")

    if runner.dry_run:
        print(f"\n  {warn('[dry-run]')} nothing moved; a real run renames each path")
        print(dim("  to <name>.backup-<timestamp>."))
        return
    if not runner.confirm("Back up and clear this data?"):
        print(f"  {dim('skipped')}")
        return

    stamp = time.strftime("%Y%m%d-%H%M%S")
    for path in existing:
        backup = f"{path}.backup-{stamp}"
        try:
            shutil.move(path, backup)
            print(f"  moved  {path}\n      →  {backup}")
        except OSError as exc:
            print(f"  {err('failed')} {path}: {exc}")
    print(dim("\n  Done. Launch the app again to start from scratch.\n"))


# ── Menu ─────────────────────────────────────────────────────────────────────


MENU = [
    ("Build desktop app (current OS)", "build-current"),
    ("Run desktop app in dev mode", "run-dev"),
    ("Build macOS executable", "build-macos"),
    ("Build Linux executable", "build-linux"),
    ("Build Windows executable", "build-windows"),
    ("Run Android phone emulator", "android-phone"),
    ("Run Android tablet emulator", "android-tablet"),
    ("List Android emulators", "android-list"),
    ("Run another Android emulator by name", "android-custom"),
    ("Build Android release APK", "android-apk"),
    ("Run iPhone simulator", "ios-sim-iphone"),
    ("Run iPad simulator", "ios-sim-ipad"),
    ("List iOS simulators", "ios-sim-list"),
    ("Run another iOS simulator by name", "ios-sim-custom"),
    ("Run on paired iPhone or iPad (USB or Wi-Fi)", "ios-device"),
    ("Open Xcode for iOS archive", "ios-open-xcode"),
    ("iOS build check", "ios-build-check"),
    ("Frontend checks (tsc, tests, build)", "frontend-checks"),
    ("Clean local build artifacts and caches", "clean-builds"),
]


def prerequisites_menu(runner: Runner) -> None:
    while True:
        print(bold("\nPrerequisites"))
        print("  1. Install Rust / Cargo (OS-aware)")
        print("  2. Install Node.js / pnpm (OS-aware)")
        print("  3. Show environment report")
        print("  b. Back")
        choice = input(f"\n  Choice: {bold('3')}> ").strip().lower() or "3"
        if choice == "b":
            return
        if choice == "1":
            install_cargo(runner)
        elif choice == "2":
            install_node(runner)
        elif choice == "3":
            environment_report()
        else:
            print(err("Invalid choice."))


# Action ids are resolved in the child process, so editing an action (or a
# helper it calls) is picked up on the next menu selection without restarting
# the menu. The parent only carries the ids and labels.
ACTIONS = {
    "build-current": build_current,
    "run-dev": run_dev,
    "build-macos": build_macos,
    "build-linux": build_linux,
    "build-windows": build_windows,
    "android-phone": lambda r: run_android_emulator(r, "phone"),
    "android-tablet": lambda r: run_android_emulator(r, "tablet"),
    "android-list": list_android_emulators,
    "android-custom": run_android_custom,
    "android-apk": build_android_apk,
    "ios-sim-iphone": lambda r: run_ios_simulator(r, "iPhone 17 Pro"),
    "ios-sim-ipad": lambda r: run_ios_simulator(r, "iPad Pro 11-inch (M5)"),
    "ios-sim-list": list_ios_simulators,
    "ios-sim-custom": run_ios_custom,
    "ios-device": run_ios_device,
    "ios-open-xcode": ios_open_xcode,
    "ios-build-check": ios_build_check,
    "frontend-checks": frontend_checks,
    "clean-builds": clean_local_builds,
    "prerequisites": prerequisites_menu,
    "environment": lambda _r: environment_report(),
    "reset-data": reset_app_data,
}


def run_action(action_id: str, runner: Runner) -> int:
    """Run one menu action in a fresh interpreter.

    The menu process parsed this file at launch. A child process re-reads it,
    so code edits take effect on the next selection instead of requiring the
    user to quit and relaunch the menu.
    """
    command = [sys.executable, os.path.abspath(__file__), "--run", action_id]
    if runner.dry_run:
        command.append("--dry-run")
    if runner.assume_yes:
        command.append("--yes")
    try:
        return subprocess.call(command, cwd=repo_root())
    except OSError as exc:
        print(err(f"Could not start the action: {exc}"))
        return 1


def main_menu(runner: Runner) -> None:
    while True:
        print(bold("\nRoMix"))
        for index, (label, _action) in enumerate(MENU, start=1):
            print(f"  {index}. {label}")
        print("  p. Prerequisites (install Rust/Cargo, Node/pnpm)")
        print("  e. Environment report")
        print("  r. Reset app data (fresh install)")
        print("  q. Quit")

        flags = []
        if runner.dry_run:
            flags.append("dry-run")
        if runner.assume_yes:
            flags.append("auto-confirm")
        suffix = f"  {dim('[' + ', '.join(flags) + ']')}" if flags else ""

        choice = input(f"\n  Choice: {bold('q')}>{suffix} ").strip().lower() or "q"
        if choice in ("q", "quit", "exit"):
            print(dim("\nBye.\n"))
            return
        if choice == "p":
            run_action("prerequisites", runner)
            continue
        if choice == "e":
            run_action("environment", runner)
            continue
        if choice == "r":
            run_action("reset-data", runner)
            input(dim("\n  Press Enter to continue..."))
            continue
        try:
            _label, action_id = MENU[int(choice) - 1]
        except (ValueError, IndexError):
            print(err("Invalid choice."))
            continue
        code = run_action(action_id, runner)
        if code == 130:
            print(dim("\n  Interrupted."))
        elif code != 0:
            print(warn("\nCommand failed. Returning to the menu."))
        input(dim("\n  Press Enter to continue..."))


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="romix.py",
        description="RoMix build/run helper with an interactive menu.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=textwrap.dedent(
            """\
            Examples:
              ./scripts/romix.py                 # interactive menu
              ./scripts/romix.py --dry-run       # print commands only
              ./scripts/romix.py --yes           # do not confirm each command
              ./scripts/romix.py --no-menu       # just print the environment report
              ./scripts/romix.py --clean          # clean repo-local build outputs and caches
              ./scripts/romix.py --reset-data    # back up and clear app data, then exit
            """
        ),
    )
    parser.add_argument("--dry-run", action="store_true", help="print commands without executing")
    parser.add_argument("--yes", "-y", action="store_true", help="skip per-command confirmation")
    parser.add_argument("--no-menu", action="store_true", help="print the environment report and exit")
    parser.add_argument("--reset-data", action="store_true", help="back up and clear the app's local data, then exit")
    parser.add_argument("--clean", action="store_true", help="remove allowlisted repo-local build outputs and caches, then exit")
    parser.add_argument("--run", metavar="ACTION", help=argparse.SUPPRESS)
    return parser.parse_args(argv)


def main(argv: list[str]) -> int:
    args = parse_args(argv)
    runner = Runner(dry_run=args.dry_run, assume_yes=args.yes)

    if args.run:
        action = ACTIONS.get(args.run)
        if action is None:
            print(err(f"Unknown action: {args.run}"))
            return 2
        try:
            action(runner)
        except KeyboardInterrupt:
            print(dim("\n\nInterrupted."))
            return 130
        return 0

    print(bold(BANNER))

    if args.dry_run:
        print(warn("DRY-RUN: no command will actually run.\n"))

    if args.reset_data:
        reset_app_data(runner)
        return 0

    if args.clean:
        clean_local_builds(runner)
        return 0

    if args.no_menu:
        environment_report()
        return 0

    print(f"  repo   {repo_root()}")
    if not os.path.isfile(os.path.join(repo_root(), "package.json")):
        print(warn("  warning: package.json not found; run this from the repository."))

    try:
        main_menu(runner)
    except KeyboardInterrupt:
        print(dim("\n\nInterrupted."))
        return 130
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
