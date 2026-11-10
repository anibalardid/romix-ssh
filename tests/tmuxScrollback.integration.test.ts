// Set by the ignored Rust SSH/tmux harness. These are synthetic pane bytes,
// produced by the production bootstrap and parsed by both vt100 and xterm.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { openTestTerminal } from "@/components/terminal/__fixtures__/xterm";
import { attachTerminalWheel } from "@/components/terminal/selectionWheel";
import { attachTerminalClipboard } from "@/components/terminal/terminalClipboard";

const clipboard = vi.hoisted(() => ({ text: "", write: vi.fn(async (_text: string) => {}), read: vi.fn(async () => "") }));
vi.mock("@/utils/clipboard", () => ({ writeClipboard: clipboard.write, readClipboard: clipboard.read }));
vi.mock("@/utils/platform", () => ({ getPlatformSync: () => "macos" }));
const settings = vi.hoisted(() => ({ copy: true, drag: true }));
vi.mock("@/stores/toggleSettingsStore", () => ({ getToggle: (id: string) =>
  id === "select-to-copy" ? settings.copy : id === "drag-selects-text" ? settings.drag : true,
}));

const transcriptDir = process.env.ROMIX_TMUX_TRANSCRIPTS;
const transcripts = transcriptDir ? readdirSync(transcriptDir).filter((file) => file.includes("-shell-")) : [];

const cases = [
  { copy: false, drag: false }, { copy: false, drag: true },
  { copy: true, drag: false }, { copy: true, drag: true },
].flatMap(prefs => (transcripts.length ? transcripts : [""]).map(file => ({ ...prefs, file })));

it.skipIf(!transcriptDir).each(cases)("SSH selection with settings %j", async (prefs) => {
  settings.copy = prefs.copy;
  settings.drag = prefs.drag;
  expect(transcripts).toHaveLength(18); // six hosts × initial, reconnect, application exit
  const file = prefs.file;
  const h = openTestTerminal({ rows: 24 });
  const input = vi.fn();
  h.term.onData(input);
  const dispose = attachTerminalWheel(h.term);
  const clip = attachTerminalClipboard(h.term, h.container);
  clipboard.write.mockClear();
  clipboard.read.mockClear();
  clipboard.write.mockImplementation(async (text) => { clipboard.text = text; });
  clipboard.read.mockImplementation(async () => clipboard.text);
  try {
    const bytes = JSON.parse(readFileSync(join(transcriptDir!, file), "utf8")) as number[];
    await h.write(new Uint8Array(bytes));
    expect(h.term.buffer.active.type, file).toBe("normal");
    expect(h.term.modes.mouseTrackingMode, file).toBe("none");
    const buffer = h.term.buffer.active;
    const draft = () => buffer.getLine(buffer.baseY + buffer.cursorY)?.translateToString(true);
    expect(draft(), file).toBe("PROMPT draft");
    const initialTop = buffer.viewportY;
    for (let i = 0; i < 3; i++) h.screen.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, deltaY: -240, buttons: 0,
    }));
    expect(buffer.viewportY, file).toBe(initialTop - 72);
    expect(draft(), file).toBe("PROMPT draft");
    expect(input, file).not.toHaveBeenCalled();
    h.term.scrollToBottom();
    h.screen.dispatchEvent(new MouseEvent("mousedown", {
      bubbles: true, button: 0, buttons: 1, detail: 1, clientX: 64, clientY: 225,
    }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, clientX: 0, clientY: 15 }));
    for (let i = 0; i < 3; i++) h.screen.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, deltaY: -240, buttons: 0, clientX: 0, clientY: 15,
    }));
    const extended = h.term.getSelection();
    const anchor = h.term.getSelectionPosition()?.end;
    h.screen.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, deltaY: 240, buttons: 0, clientX: 0, clientY: 15,
    }));
    const selection = h.term.getSelection();
    expect(selection.length, file).toBeLessThan(extended.length);
    expect(selection.split("\n").length, file).toBeGreaterThan(h.term.rows);
    expect(h.term.getSelectionPosition()?.end, file).toEqual(anchor);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    expect(h.term.getSelection(), file).toBe(selection);
    expect(clipboard.write, file).toHaveBeenCalledTimes(prefs.copy ? 1 : 0);
    if (prefs.copy) expect(clipboard.write, file).toHaveBeenLastCalledWith(selection);
    expect(input, file).not.toHaveBeenCalled();
    // Each keyboard gesture goes through keydown/keypress/keyup, but only
    // one application clipboard operation and one paste reach the terminal.
    clipboard.write.mockClear();
    const shortcut = (key: string) => {
      for (const type of ["keydown", "keypress", "keyup"]) {
        const event = new KeyboardEvent(type, { key, metaKey: true, cancelable: true });
        expect(clip.handleKeyEvent(event), file).toBe(false);
        expect(event.defaultPrevented, file).toBe(true);
      }
    };
    shortcut("c");
    expect(clipboard.write, file).toHaveBeenCalledExactlyOnceWith(selection);
    shortcut("v");
    await vi.waitFor(() => expect(input, file).toHaveBeenCalledExactlyOnceWith(selection.replace(/\r?\n/g, "\r")));
    expect(clipboard.read, file).toHaveBeenCalledOnce();
    input.mockClear();
    clipboard.read.mockClear();
    clipboard.text = "single line";
    shortcut("v");
    await vi.waitFor(() => expect(input, file).toHaveBeenCalledExactlyOnceWith("single line"));
    expect(clipboard.read, file).toHaveBeenCalledOnce();
  } finally { clip.dispose(); dispose(); h.dispose(); }
});
