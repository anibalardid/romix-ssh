<div align="center">
  <img src="src-tauri/icons/128x128.png" alt="RoMix logo" width="96" />
  <h1>RoMix</h1>

  <p><strong>Your servers, your tools, your data.</strong><br />
  An open-source, local-first SSH client and alternative to Termius.</p>

  <p>
    <img src="https://img.shields.io/badge/macOS-000000" alt="macOS" />
    <img src="https://img.shields.io/badge/Windows-0078D6" alt="Windows" />
    <img src="https://img.shields.io/badge/Linux-FCC624" alt="Linux" />
    <img src="https://img.shields.io/badge/Android-3DDC84" alt="Android" />
    <img src="https://img.shields.io/badge/iOS-000000" alt="iOS" />
    <img src="https://img.shields.io/badge/built_with-Rust-dea584?logo=rust" alt="Rust" />
    <img src="https://img.shields.io/badge/UI-Tauri-24c8db?logo=tauri" alt="Tauri" />
    <img src="https://img.shields.io/badge/security-E2EE-green" alt="End-to-end encrypted" />
    <a href="https://github.com/anibalardid/romix-ssh/blob/main/LICENSE"><img src="https://img.shields.io/github/license/anibalardid/romix-ssh?label=license" alt="AGPL-3.0" /></a>
  </p>

  <p>
    <strong>macOS</strong> · <strong>Windows</strong> · <strong>Linux</strong> · <strong>Android</strong> · <strong>iOS</strong>
  </p>

  <img width="800" alt="RoMix home screen" src=".github/media/home.png" />
</div>

---

RoMix brings SSH terminals, file transfers, serial connections, and server
management into one open-source app. It is built for people who want the
convenience of a modern SSH client while keeping their connections, keys, and
settings on their own devices.

Connect without creating an account. Use AI Autocomplete to turn a request into
SSH command suggestions, add encrypted sync when you need it, and bring existing
connections over from Termius or MobaXterm. RoMix is built with Rust and Tauri
and includes a WebGL-accelerated terminal.

## ✨ Features

- **AI Autocomplete** — Describe what you want to do in an SSH session and get
  command suggestions tailored to the remote shell, operating system, and
  architecture. Choose OpenAI, Claude, Grok, Ollama, or a custom
  OpenAI-compatible provider. Review suggestions before pasting: RoMix does
  not execute them automatically. See [`docs/ai-autocomplete.md`](docs/ai-autocomplete.md).
- **SSH terminal** — A WebGL-accelerated xterm.js terminal over [russh](https://github.com/Eugeny/russh),
  with scrollback, native mouse selection, and full shell integration.
- **SFTP browser** — Dual-pane file management with drag & drop, host ↔ host and
  host ↔ local transfers, and tar-accelerated directory copy.
- **Serial console** — Connect to serial devices (`/dev/tty*`), release the port
  without closing the tab, and auto-reconnect across disconnects.
- **FTP / WebDAV** — Connect to FTP, FTPS, and WebDAV endpoints alongside SSH/SFTP.
- **Port forwarding & SOCKS proxy** — Local, remote, and dynamic (SOCKS5) tunnels
  that survive host reconnects.
- **Persistent sessions & workspace restore** — Sessions survive disconnects via
  tmux/screen on the host, and your whole workspace (tabs, splits, running
  processes, scrollback) is restored across app restarts.
- **Team vaults** — Encrypted shared vaults for teams: X25519 member-key
  wrap/unwrap, shared and collaborative terminals, live presence, and control
  handoff, with per-member roles and permissions.
- **MCP server** — 50+ tools to drive RoMix from Claude Code, Cursor, VS Code,
  and other MCP clients: hosts, keys, identities, sessions, commands, files,
  vaults, folders, the audit log, and your installed plugins. Off by default
  (one toggle in Settings → Integrations) and never leaves your machine.
- **Plugin API** — Extend RoMix with your own plugins. The bundled
  System Metrics, SSH Config Sync, and Process Manager plugins are built on the
  same API, each with gated, consent-based permissions.
- **Themes & theme creator** — A full visual theme editor for window colors and
  the complete terminal palette, plus built-in themes.
- **Command palette** — A keyboard-driven palette to jump to any host, session,
  or snippet in one keystroke.
- **Shell aliases** — Save commands as aliases and scope them to specific hosts.
- **Local terminal** — Bash, Zsh, Fish, PowerShell, WSL, Git Bash, CMD, and more.
- **Import & export** — Bring your existing setup over from Termius or MobaXterm,
  and export your data as open JSON at any time. No vendor lock-in.

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src=".github/media/aliases.png" alt="Shell aliases scoped to selected hosts" /><br/><sub><b>Aliases</b> — save commands for selected hosts</sub></td>
    <td width="50%"><img src=".github/media/ai-autocomplete.png" alt="AI autocomplete provider settings" /><br/><sub><b>AI autocomplete</b> — configure command suggestions for SSH</sub></td>
  </tr>
</table>

## 🔒 Security & encryption

RoMix is **local-first**. Host passwords, identity passwords, private keys,
key passphrases, and AI API keys are stored in the encrypted application vault.
Sync encrypts vault data on your device before sending it to a storage backend.

- **Vault** — Credentials are stored in an encrypted application vault
  (`secrets.enc`) rather than in the OS keychain or browser storage. See
  [`docs/credential-storage.md`](docs/credential-storage.md) for the full rules.
- **Key derivation** — Keys are derived client-side with **Argon2id** and
  **HKDF-SHA256**. Your password and encryption key never leave your device.
- **Encryption** — Data is sealed with **XChaCha20-Poly1305** (authenticated
  encryption).
- **Sync** — Encrypted backups and team vaults sync as ciphertext. Team vault
  keys are wrapped per member with **X25519**, so adding or removing a member
  never exposes the vault key.
- **No account required** — Run fully offline with a local vault (optionally
  protected by a master password). Sync and team features are opt-in.

See the credential-storage documentation for details and limitations.

## 🛠️ Build from source

RoMix is distributed as source code. Clone this repository and build it on the
computer where you want to use it. No prebuilt installers are provided.

Prerequisites: [Node.js](https://nodejs.org/) 24+, [pnpm](https://pnpm.io/),
and [Rust](https://rustup.rs/) (stable), plus the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform.

```bash
git clone https://github.com/anibalardid/romix-ssh.git
cd romix-ssh
pnpm i
pnpm tauri dev
```

To compile a desktop executable without creating an installer:

```bash
pnpm tauri build --no-bundle
```

The `Build desktop app` and `Build macOS executable` actions in
`scripts/romix.py` create local platform bundles. On macOS, they produce a DMG
with `RoMix.app` inside it; these files stay local and are not published.

The executable is written under `target/release/`. Build on the target desktop
platform. For Android, see the [Android development guide](docs/android-dev.md);
for iOS, build on your Mac using the repository's iOS scripts. Optional Android
SDK, NDK and Java path examples are in [`.env.example`](.env.example).
To update RoMix, pull the latest source and build it again; automatic binary
updates are disabled.

For an interactive menu of local build, device and emulator commands, run:

```bash
python3 scripts/romix.py
```

Use `python3 scripts/romix.py --dry-run` to inspect commands. Android phone and
tablet shortcuts expect AVDs named `pixel_phone` and `pixel_tablet`; the menu can
also list installed AVDs and run one by name. iOS simulator and physical device
commands require Xcode on macOS; select your own signing team in Xcode for a
physical iPhone or iPad. On Windows, Android actions use the Tauri CLI directly;
install Android Studio and configure its SDK first.

To reclaim disk space after local builds or tests, run
`python3 scripts/romix.py --clean`. It removes only known repository-local
artifacts and caches (Rust/Tauri targets, Android/Gradle outputs, frontend
builds, and test caches); it keeps source files, app data, signing keys,
`node_modules`, and global package caches.

See [`docs/`](docs/) for subsystem-specific guidance (credential storage,
terminal scrollback, AI autocomplete, Android development).

## 🧰 Tech stack

| Layer       | Tech                                                    |
|-------------|---------------------------------------------------------|
| Frontend    | React 19, TypeScript, Tailwind CSS                     |
| Desktop     | Rust, Tauri 2                                           |
| Terminal    | xterm.js (WebGL accelerated)                            |
| SSH/SFTP    | russh                                                   |
| Security    | Argon2id, HKDF-SHA256, XChaCha20-Poly1305, X25519       |

## 📄 License & attribution

RoMix is licensed under the [GNU Affero General Public License v3.0](LICENSE).

RoMix is a fork of Voltius, © Killian Pavy and contributors, also released under
AGPL-3.0. See [`NOTICE.md`](NOTICE.md) for the full attribution and third-party notices.

## 🤝 Contributing

Contributions, bug reports, and feature requests are welcome. Open an issue or
pull request on [GitHub](https://github.com/anibalardid/romix-ssh). Before
diving in, read [`AGENTS.md`](AGENTS.md) for the project's agent-facing
conventions and the relevant doc in [`docs/`](docs/) for the subsystem you are
changing.
