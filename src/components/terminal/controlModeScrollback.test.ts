import { describe, expect, it } from "vitest";
import { Terminal } from "@xterm/xterm";

/**
 * The control-mode sync rebuilds the pane as a normal screen plus history, so
 * the terminal behaves like one without a multiplexer: the wheel moves through
 * the scrollback and a selection can span it. This guards that contract with
 * the real xterm parser (the Rust harness checks the bytes, not this parser).
 */
describe("control-mode history is a normal scrollback", () => {
  it("scrolls and selects across the captured history", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: () => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent: () => false,
      }),
    });

    const term = new Terminal({ scrollback: 50_000, allowProposedApi: true });
    const container = document.createElement("div");
    document.body.appendChild(container);
    term.open(container);
    const history = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\r\n");

    await new Promise<void>((resolve) => {
      // Same shape as ControlSession's SYNC_RESET + history + visible screen.
      term.write(`\x1b[?1049l\x1b[3J${history}\r\nPROMPT `, resolve);
    });

    expect(term.buffer.active.type).toBe("normal");
    expect(term.buffer.active.length).toBeGreaterThan(300);
    // History sits above the viewport, i.e. the wheel has somewhere to scroll.
    expect(term.buffer.active.baseY).toBeGreaterThan(0);

    term.selectLines(10, 20);
    expect(term.getSelection()).toContain("line 11");

    term.dispose();
    container.remove();
  });
});
