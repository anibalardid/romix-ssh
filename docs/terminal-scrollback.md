# Terminal scrollback and selection

In an SSH shell, scroll the wheel or trackpad normally to read earlier output.
No mouse button is required, and scrolling does not recall shell commands or
change the text being typed at the prompt.

To select across several screens, hold the left mouse button and scroll upward
or downward. The selection keeps its original anchor and remains selected after
release. Copy with Cmd+C on macOS or Ctrl+Shift+C on Linux/Windows. When Select
to Copy is enabled, releasing the button also copies the selection. Cmd+V on
macOS and Ctrl+V/Ctrl+Shift+V paste through the application clipboard, including
multiline text and the terminal's bracketed-paste preference. Ctrl+C keeps its
existing behavior: copy a selection, or interrupt when nothing is selected.

AI suggestion paste adds one check to this shared paste path: a multiline
suggestion requires bracketed paste to be active and permitted. Otherwise the
suggestion sends no terminal input; use its Copy action to move it into an
editor. Ordinary clipboard, snippets, and notes retain their existing paste
preferences. AI responses containing terminal controls or hidden formatting are
rejected before being shown, so the command preview matches what is pasted.

Persistent sessions still use tmux on the host. With tmux 3.0 or later,
RoMix uses control mode to restore the pane's history and normal screen into
xterm on initial attachment and reconnection, then streams pane output directly.
A shell therefore has local scrollback rather than tmux's outer alternate
screen. Applications such as vim and less retain their own alternate screen;
mouse-aware applications receive their native mouse reports.

The backend reports successful restoration, raw transport fallback, and
restoration errors separately. An unsuccessful restore displays a terminal error
with a reconnect instruction. A persistent terminal cannot translate wheel
movement into cursor keys until its transport is ready and xterm has parsed the
restored screen. Reconnection clears the previous transport's readiness. tmux 2.x
uses the legacy attachment and tmux's copy mode instead.

`selectionWheel.ts` owns wheel routing for local history, drag selection, and
alternate-screen applications. It tracks mouse press and release separately
because macOS wheel events can report `buttons: 0` during a drag. The clipboard
handler owns clipboard shortcuts and copy-on-select; handled keyboard events
cancel the native clipboard action to avoid duplicate operations.

A counter such as `[12/345]` drawn at the top right is tmux's copy-mode position,
not a RoMix line-number overlay. RoMix creates a temporary tmux configuration on
its private `-L romix` server, including `mouse on`; the absence of
`~/.tmux.conf` does not mean that this server uses the same options as a manual
`tmux` launch in iTerm2. Control mode keeps the wrapper's copy-mode screen and
mouse handling out of the local shell terminal.

Select to Copy controls whether releasing a local selection writes the
clipboard. Drag Selects Text permits a local selection when an application owns
the mouse. Both can remain enabled; neither setting changes a shell's normal
scrollback. During a local selection in a full-screen application, the wheel
must preserve the selection rather than synthesize cursor keys. Scrolling
without a local drag still reaches that application as usual.

Changing the attachment path requires reconnecting. An existing persistent
session is reused, including its history; no server upgrade or user tmux
configuration change is required for tmux 3.0a or 3.2a.

To verify on macOS:

1. Run `python3 scripts/romix.py` and choose option 2 (desktop dev).
2. Connect to localhost and a remote test host with persistent sessions enabled.
3. Run `ls -lah` four times on each host, producing several screens of output.
4. Type a draft command without submitting it. Scroll upward without holding a
   mouse button. The viewport must move and the draft must remain unchanged.
5. Hold the left button to select from the latest output, scroll upward through
   several screens, then scroll downward again. Check that the selection keeps
   its original anchor and follows the moving endpoint.
6. Release, press Cmd+C, and paste into an editor. Check the complete selected
   text, including earlier output. Repeat with Select to Copy enabled and off.
7. Paste single-line and multiline text back into an editor in the SSH terminal
   with Cmd+V. Each paste must appear once, with its line breaks intact.
8. Reconnect to the existing persistent session and repeat. Also repeat after
   leaving vim or less, and check wheel/mouse behavior while inside those apps.

Focused automated checks:

```sh
node node_modules/vitest/vitest.mjs run src/components/terminal/selectionWheel.test.ts src/components/terminal/controlModeScrollback.test.ts src/components/terminal/terminalClipboard.test.ts src/components/terminal/terminalWheelCore.test.ts src/hooks/useTerminal.muxMode.test.tsx
cargo test -p romix --lib ssh::
node node_modules/typescript/bin/tsc --noEmit
git diff --check
```

With Docker running, exercise real SSH PTY/exec requests, the production
bootstrap, tmux `-CC` negotiation, and persistent attachment across the six
Linux fixtures (including tmux 3.0a and 3.2a). No control-mode marker is injected. Export only synthetic pane
output and feed those exact bytes to xterm's parser for the wheel regression:

```sh
export ROMIX_TMUX_TRANSCRIPTS="$(mktemp -d)"
cargo test -p romix --lib ssh::control_mode::docker_harness -- --ignored --test-threads=1
node node_modules/vitest/vitest.mjs run tests/tmuxScrollback.integration.test.ts
```

Run the Docker tests in series. The integration check covers initial history,
reconnection, and leaving an alternate-screen application on every fixture,
with all four combinations of Select to Copy and Drag Selects Text. The
frontend interaction tests use xterm's actual parser, viewport, drag selection,
and paste behavior with layout measurements supplied for jsdom. These checks
complement the required native macOS workflow; they do not replace it.

The query fixture checks one device-attributes reply on every version. tmux
3.0a already lacks OSC 11 color-query replies in ordinary attachments; that
capability is unchanged. The newer fixtures also verify the themed background
reply, without duplicate answers from xterm.
