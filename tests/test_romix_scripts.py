import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("romix_menu", ROOT / "scripts/romix.py")
menu = importlib.util.module_from_spec(spec)
spec.loader.exec_module(menu)


class LocalScriptTests(unittest.TestCase):
    def test_clean_paths_are_repo_local_and_keep_source_projects(self):
        root = Path(menu.repo_root()).resolve()
        paths = [Path(path).resolve() for path in menu.local_build_paths()]
        self.assertTrue(paths)
        for path in paths:
            self.assertTrue(path == root or root in path.parents)
        self.assertNotIn((root / "src-tauri/gen/android").resolve(), paths)
        self.assertNotIn((root / "node_modules").resolve(), paths)
        self.assertNotIn((root / "src-tauri/gen/apple").resolve(), paths)

    def test_clean_builds_removes_only_existing_allowlisted_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifact = root / "target"
            artifact.mkdir()
            (artifact / "stale.bin").write_text("stale")
            source = root / "src-tauri/gen/android"
            source.mkdir(parents=True)
            (source / "MainActivity.kt").write_text("source")
            with patch.object(menu, "repo_root", return_value=str(root)), patch.object(
                menu, "local_build_paths", return_value=[str(artifact)]
            ):
                runner = menu.Runner(dry_run=False, assume_yes=True)
                menu.clean_local_builds(runner)
            self.assertFalse(artifact.exists())
            self.assertTrue(source.exists())
            self.assertTrue((source / "MainActivity.kt").exists())

    def test_menu_actions_are_local_and_desktop_builds_create_bundles(self):
        self.assertEqual({action for _, action in menu.MENU}, set(menu.ACTIONS) - {
            "prerequisites", "environment", "reset-data",
        })
        self.assertNotIn("ios-publish", menu.ACTIONS)
        for system, action in (("macos", menu.build_macos), ("linux", menu.build_linux),
                               ("windows", menu.build_windows)):
            with self.subTest(system=system), patch.object(menu, "detect_os", return_value=system), \
                 patch.object(menu, "require_tools", return_value=True):
                runner = unittest.mock.Mock()
                action(runner)
                command = runner.run.call_args.args[0]
                self.assertIn("--bundles", command)
                self.assertNotIn("--no-bundle", command)

    def test_current_desktop_bundle_targets_match_the_platform(self):
        for system, targets in (("macos", "dmg"), ("linux", "appimage,deb,rpm"),
                                ("windows", "nsis,msi")):
            with self.subTest(system=system), patch.object(menu, "detect_os", return_value=system):
                self.assertEqual(menu.desktop_bundle_targets(), targets)

    def test_windows_android_actions_use_tauri_without_a_shell_script(self):
        with patch.object(menu, "detect_os", return_value="windows"), \
             patch.object(menu, "require_tools", return_value=True):
            runner = unittest.mock.Mock()
            menu.run_android_emulator(runner, "My_AVD")
            self.assertEqual(runner.run.call_args.args[0], ["pnpm", "tauri", "android", "dev", "My_AVD"])
            menu.build_android_apk(runner)
            self.assertEqual(runner.run.call_args.args[0],
                             ["pnpm", "tauri", "android", "build", "--target", "aarch64", "--apk"])

    def test_android_reuses_named_running_avd_without_starting_another(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sdk = root / "sdk"
            (sdk / "emulator").mkdir(parents=True)
            (sdk / "platform-tools").mkdir()
            tools = {
                sdk / "emulator/emulator": '#!/bin/sh\n[ "$1" = -list-avds ] && { echo My_AVD; exit; }\nexit 9\n',
                sdk / "platform-tools/adb": '''#!/bin/sh
if [ "$1" = devices ]; then printf 'List of devices attached\\nemulator-5554\\tdevice\\n';
elif [ "$3" = emu ]; then printf 'My_AVD\\nOK\\n';
elif [ "$3" = shell ]; then printf '1\\n'; fi
''',
                root / "pnpm": '#!/bin/sh\nprintf "%s\\n" "$ANDROID_SERIAL" > "$RESULT_FILE"\n',
            }
            for path, script in tools.items():
                path.write_text(script)
                path.chmod(0o755)
            result = root / "result"
            env = {**os.environ, "ANDROID_HOME": str(sdk), "JAVA_HOME": str(root),
                   "ANDROID_AVD_HOME": str(root), "PATH": f"{root}{os.pathsep}{os.environ['PATH']}",
                   "RESULT_FILE": str(result)}
            env.pop("ROMIX_ANDROID_EMULATOR_PORT", None)
            completed = subprocess.run(["bash", str(ROOT / "scripts/android-run-emulator.sh"), "My_AVD"],
                                       env=env, capture_output=True, text=True, timeout=10)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual(result.read_text().strip(), "emulator-5554")

    def test_android_does_not_reuse_a_port_occupied_by_another_avd(self):
        with tempfile.TemporaryDirectory() as tmp:
            sdk = Path(tmp) / "sdk"
            (sdk / "emulator").mkdir(parents=True)
            (sdk / "platform-tools").mkdir()
            emulator = sdk / "emulator/emulator"
            emulator.write_text('#!/bin/sh\necho Wanted_AVD\n')
            emulator.chmod(0o755)
            adb = sdk / "platform-tools/adb"
            adb.write_text('''#!/bin/sh
if [ "$1" = devices ]; then printf 'List of devices attached\\nemulator-5560\\tdevice\\n';
elif [ "$3" = emu ]; then printf 'Other_AVD\\nOK\\n'; fi
''')
            adb.chmod(0o755)
            env = {**os.environ, "ANDROID_HOME": str(sdk), "JAVA_HOME": tmp,
                   "ANDROID_AVD_HOME": tmp, "ROMIX_ANDROID_EMULATOR_PORT": "5560"}
            completed = subprocess.run(["bash", str(ROOT / "scripts/android-run-emulator.sh"), "Wanted_AVD"],
                                       env=env, capture_output=True, text=True, timeout=10)
            self.assertNotEqual(completed.returncode, 0)
            self.assertIn("already used by AVD 'Other_AVD'", completed.stderr)

    def test_android_phone_finds_the_legacy_avd_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sdk = root / "sdk"
            (sdk / "emulator").mkdir(parents=True)
            (sdk / "platform-tools").mkdir()
            (root / ".android/avd").mkdir(parents=True)
            (root / "android-avd").mkdir()
            emulator = sdk / "emulator/emulator"
            emulator.write_text('#!/bin/sh\n[ "$ANDROID_AVD_HOME" = "$HOME/android-avd" ] && echo pixel_phone || echo Other_AVD\n')
            emulator.chmod(0o755)
            adb = sdk / "platform-tools/adb"
            adb.write_text('''#!/bin/sh
if [ "$1" = devices ]; then printf 'List of devices attached\\nemulator-5554\\tdevice\\n';
elif [ "$3" = emu ]; then printf 'pixel_phone\\nOK\\n';
elif [ "$3" = shell ]; then printf '1\\n'; fi
''')
            adb.chmod(0o755)
            pnpm = root / "pnpm"
            pnpm.write_text('#!/bin/sh\nprintf "%s\\n" "$ANDROID_AVD_HOME" > "$RESULT_FILE"\n')
            pnpm.chmod(0o755)
            env = {**os.environ, "HOME": tmp, "ANDROID_HOME": str(sdk), "JAVA_HOME": tmp,
                   "ANDROID_USER_HOME": str(root / ".android"), "PATH": f"{tmp}{os.pathsep}{os.environ['PATH']}",
                   "RESULT_FILE": str(root / "result")}
            for key in ("ANDROID_AVD_HOME", "ROMIX_ANDROID_PHONE_AVD", "ROMIX_ANDROID_EMULATOR_PORT"):
                env.pop(key, None)
            completed = subprocess.run(["bash", str(ROOT / "scripts/android-run-emulator.sh"), "phone"],
                                       env=env, capture_output=True, text=True, timeout=10)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            self.assertEqual((root / "result").read_text().strip(), str(root / "android-avd"))

    def test_ios_list_excludes_non_ios_simulators(self):
        with tempfile.TemporaryDirectory() as tmp:
            xcrun = Path(tmp) / "xcrun"
            xcrun.write_text('''#!/bin/sh
printf '%s' '{"devices":{"com.apple.CoreSimulator.SimRuntime.iOS-17-0":[{"udid":"one","name":"iPhone","state":"Shutdown","isAvailable":true}],"com.apple.CoreSimulator.SimRuntime.watchOS-10-0":[{"udid":"two","name":"Watch","state":"Shutdown","isAvailable":true}]}}'
''')
            xcrun.chmod(0o755)
            env = {**os.environ, "PATH": f"{tmp}{os.pathsep}{os.environ['PATH']}"}
            result = subprocess.run(["bash", str(ROOT / "scripts/ios-emulator.sh"), "--list"],
                                    env=env, capture_output=True, text=True, timeout=10)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("iPhone", result.stdout)
            self.assertNotIn("Watch", result.stdout)


if __name__ == "__main__":
    unittest.main()
