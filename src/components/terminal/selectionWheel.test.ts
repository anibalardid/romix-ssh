import { beforeEach, describe, expect, it, vi } from "vitest";
import { attachTerminalWheel } from "./selectionWheel";
import { openTestTerminal } from "./__fixtures__/xterm";
import { attachTerminalClipboard } from "./terminalClipboard";

const writeClipboard = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/utils/clipboard", () => ({ writeClipboard, readClipboard: async () => "" }));
const prefs = vi.hoisted(() => ({ copy: true, drag: true }));
vi.mock("@/stores/toggleSettingsStore", () => ({ getToggle: (id: string) =>
  id === "select-to-copy" ? prefs.copy : id === "drag-selects-text" ? prefs.drag : true,
}));

beforeEach(() => { writeClipboard.mockClear(); prefs.copy = true; prefs.drag = true; });

describe("selection wheel", () => {
  it("extends a real xterm drag across multiple screens without typing into the shell", async () => {
    const h = openTestTerminal();
    const { term, container, screen } = h;
    const input = vi.fn();
    term.onData(input);
    const dispose = attachTerminalWheel(term);
    const clip = attachTerminalClipboard(term, container);
    try {
      await new Promise<void>((resolve) => term.write(
        Array.from({ length: 120 }, (_, i) => `output ${i + 1}`).join("\r\n"), resolve,
      ));
      await h.write("");
      const initialTop = term.buffer.active.viewportY;
      const commandLine = term.buffer.active.getLine(term.buffer.active.baseY + term.buffer.active.cursorY)?.translateToString(true);
      screen.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, deltaY: -200, buttons: 0,
      }));
      expect(term.buffer.active.viewportY).toBe(initialTop - 20);
      expect(term.buffer.active.getLine(term.buffer.active.baseY + term.buffer.active.cursorY)?.translateToString(true)).toBe(commandLine);
      expect(input).not.toHaveBeenCalled();
      term.scrollToBottom();
      screen.dispatchEvent(new MouseEvent("mousedown", {
        bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1, clientX: 72, clientY: 185,
      }));
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, clientX: 0, clientY: 15 }));
      const before = term.getSelection();
      for (let i = 0; i < 3; i++) {
        screen.dispatchEvent(new WheelEvent("wheel", {
          bubbles: true, cancelable: true, deltaY: -200, buttons: 0, clientX: 0, clientY: 15,
        }));
      }
      expect(term.getSelection()).toContain("output 42");
      expect(term.getSelection()).toContain(before);
      expect(term.buffer.active.viewportY).toBe(initialTop - 60);
      expect(input).not.toHaveBeenCalled();
      const anchor = term.getSelectionPosition()?.end;
      screen.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, deltaY: 200, buttons: 0, clientX: 0, clientY: 15,
      }));
      expect(term.buffer.active.viewportY).toBe(initialTop - 40);
      expect(term.getSelectionPosition()?.end).toEqual(anchor);
      const selection = term.getSelection();
      expect(selection).toContain("output 62");
      expect(selection).not.toContain("output 42");
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      expect(term.getSelection()).toBe(selection);
      expect(writeClipboard).toHaveBeenCalledExactlyOnceWith(selection);
    } finally {
      clip.dispose();
      dispose();
      h.dispose();
    }
  });

  it("extends a drag downward through later output and keeps its starting anchor", async () => {
    const h = openTestTerminal();
    const input = vi.fn();
    h.term.onData(input);
    const dispose = attachTerminalWheel(h.term);
    const clip = attachTerminalClipboard(h.term, h.container);
    try {
      await h.write(Array.from({ length: 120 }, (_, i) => `output ${i + 1}`).join("\r\n"));
      h.term.scrollToTop();
      h.screen.dispatchEvent(new MouseEvent("mousedown", {
        bubbles: true, button: 0, buttons: 1, detail: 1, clientX: 0, clientY: 15,
      }));
      document.dispatchEvent(new MouseEvent("mousemove", {
        bubbles: true, buttons: 1, clientX: 72, clientY: 185,
      }));
      const anchor = h.term.getSelectionPosition()?.start;
      const wheel = (deltaY: number) => h.screen.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, deltaY, buttons: 0, clientX: 72, clientY: 185,
      }));
      for (let i = 0; i < 3; i++) wheel(200);
      expect(h.term.buffer.active.viewportY).toBe(60);
      expect(h.term.getSelection()).toContain("output 2");
      expect(h.term.getSelection()).toContain("output 79");
      expect(h.term.getSelectionPosition()?.start).toEqual(anchor);
      wheel(-200);
      expect(h.term.getSelectionPosition()?.start).toEqual(anchor);
      expect(h.term.getSelection()).not.toContain("output 79");
      const selection = h.term.getSelection();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      expect(h.term.getSelection()).toBe(selection);
      expect(writeClipboard).toHaveBeenCalledExactlyOnceWith(selection);
      expect(input).not.toHaveBeenCalled();
    } finally { clip.dispose(); dispose(); h.dispose(); }
  });

  it.each([false, true])("keeps a local drag over a mouse application when copy-on-select is %s", async (copy) => {
    prefs.copy = copy;
    const h = openTestTerminal();
    const input = vi.fn();
    h.term.onData(input);
    const dispose = attachTerminalWheel(h.term);
    const clip = attachTerminalClipboard(h.term, h.container);
    try {
      await h.write("\x1b[?1049h\x1b[?1000h\x1b[?1006h" + Array.from({ length: 20 }, (_, i) => `APP${i + 1}`).join("\r\n"));
      h.screen.dispatchEvent(new MouseEvent("mousedown", {
        bubbles: true, cancelable: true, button: 0, buttons: 1, detail: 1, clientX: 64, clientY: 185,
      }));
      document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, clientX: 0, clientY: 15 }));
      const selection = h.term.getSelection();
      expect(selection).not.toBe("");
      input.mockClear();
      h.screen.dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, deltaY: -200, buttons: 0, clientX: 0, clientY: 15,
      }));
      expect(h.term.getSelection()).toBe(selection);
      expect(input).not.toHaveBeenCalled();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      expect(h.term.getSelection()).toBe(selection);
      expect(writeClipboard).toHaveBeenCalledTimes(copy ? 1 : 0);
      writeClipboard.mockClear();
      clip.handleKeyEvent(new KeyboardEvent("keydown", { key: "C", ctrlKey: true, shiftKey: true }));
      expect(writeClipboard).toHaveBeenCalledExactlyOnceWith(selection);
    } finally { clip.dispose(); dispose(); h.dispose(); }
  });

  it("does not recall commands from an unverified wrapper alternate screen", async () => {
    const h = openTestTerminal();
    const { term, screen } = h;
    const input = vi.fn();
    term.onData(input);
    let ready = false;
    const dispose = attachTerminalWheel(term, () => ready);
    const wheel = () => screen.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, deltaY: -30, buttons: 0, clientX: 20, clientY: 20,
    }));
    try {
      await new Promise<void>((resolve) => term.write("\x1b[?1049hPROMPT draft", resolve));
      wheel();
      expect(input).not.toHaveBeenCalled();
      // A synchronized full-screen application still receives cursor keys.
      ready = true;
      wheel();
      expect(input).toHaveBeenCalledExactlyOnceWith("\x1b[A".repeat(3));
      input.mockClear();
      await new Promise<void>((resolve) => term.write("\x1b[?1002h\x1b[?1006h", resolve));
      wheel();
      expect(input.mock.calls.flat().join("")).toMatch(/\x1b\[<64;/);
    } finally {
      dispose(); h.dispose();
    }
  });

  it("scrolls locally and updates the native drag without sending wheel events onwards", () => {
    const element = document.createElement("div");
    const screen = document.createElement("div");
    screen.className = "xterm-screen";
    Object.defineProperty(screen, "clientHeight", { value: 200 });
    element.append(screen);
    document.body.append(element);
    let viewportY = 20;
    const term = {
      element,
      rows: 20,
      buffer: { active: { type: "normal", get viewportY() { return viewportY; } } },
      modes: { mouseTrackingMode: "none" },
      scrollLines: vi.fn((rows: number) => { viewportY += rows; }),
    };
    const movement = vi.fn();
    document.addEventListener("mousemove", movement);
    const downstream = vi.fn();
    screen.addEventListener("wheel", downstream);
    const dispose = attachTerminalWheel(term as never);

    screen.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, buttons: 1 }));
    screen.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -30, clientX: 50, clientY: 60, buttons: 0 }));
    expect(term.scrollLines).toHaveBeenCalledWith(-3);
    expect(movement).toHaveBeenCalledOnce();
    expect(downstream).not.toHaveBeenCalled();

    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    screen.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -30 }));
    expect(downstream).not.toHaveBeenCalled();
    expect(term.scrollLines).toHaveBeenCalledTimes(2);
    dispose();
    document.removeEventListener("mousemove", movement);
    element.remove();
  });

  it("leaves wheel reports to mouse-tracking apps in the normal buffer", () => {
    const element = document.createElement("div");
    const screen = document.createElement("div");
    screen.className = "xterm-screen";
    Object.defineProperty(screen, "clientHeight", { value: 200 });
    element.append(screen);
    document.body.append(element);
    const scrollLines = vi.fn();
    const term = {
      element, rows: 20, buffer: { active: { type: "normal", viewportY: 0 } },
      modes: { mouseTrackingMode: "drag" }, scrollLines,
    };
    const downstream = vi.fn();
    screen.addEventListener("wheel", downstream);
    const dispose = attachTerminalWheel(term as never);
    screen.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    screen.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -30 }));
    expect(scrollLines).not.toHaveBeenCalled();
    expect(downstream).toHaveBeenCalledOnce();
    dispose();
    element.remove();
  });

  it("does not intercept alternate-screen applications", () => {
    const element = document.createElement("div");
    const screen = document.createElement("div");
    screen.className = "xterm-screen";
    element.append(screen);
    document.body.append(element);
    const scrollLines = vi.fn();
    const term = { element, rows: 20, buffer: { active: { type: "alternate" } }, modes: { mouseTrackingMode: "drag" }, scrollLines };
    const downstream = vi.fn();
    screen.addEventListener("wheel", downstream);
    const dispose = attachTerminalWheel(term as never);
    screen.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    screen.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -30 }));
    expect(scrollLines).not.toHaveBeenCalled();
    expect(downstream).toHaveBeenCalledOnce();
    dispose();
    element.remove();
  });
});
