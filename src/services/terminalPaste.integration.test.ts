import { describe, expect, it, vi } from "vitest";
import { openTestTerminal } from "@/components/terminal/__fixtures__/xterm";

const h = vi.hoisted(() => ({ api: null as null | { paste(text: string): void; bracketedPasteEnabled(): boolean } }));
vi.mock("@/hooks/useTerminal", () => ({ getTerminalApi: () => h.api }));
import { pasteToSession } from "./terminalPaste";

describe("suggestion paste without command submission", () => {
  it.each(["unsupported", "preference-disabled"])("refuses a multiline suggestion when safe paste is %s", async mode => {
    const terminal = openTestTerminal({ ignoreBracketedPasteMode: mode === "preference-disabled" });
    const input = vi.fn();
    terminal.term.onData(input);
    h.api = {
      paste: text => terminal.term.paste(text),
      bracketedPasteEnabled: () => terminal.term.modes.bracketedPasteMode && !terminal.term.options.ignoreBracketedPasteMode,
    };
    try {
      if (mode === "preference-disabled") await terminal.write("\x1b[?2004h");
      await expect(pasteToSession("synthetic-session", "echo first\necho second", { requireBracketedPaste: true })).rejects.toThrow(/multiline/i);
      expect(input).not.toHaveBeenCalled();
    } finally { terminal.dispose(); h.api = null; }
  });

  it("wraps supported multiline paste exactly once without appending Enter", async () => {
    const terminal = openTestTerminal();
    const input = vi.fn();
    terminal.term.onData(input);
    h.api = {
      paste: text => terminal.term.paste(text),
      bracketedPasteEnabled: () => terminal.term.modes.bracketedPasteMode && !terminal.term.options.ignoreBracketedPasteMode,
    };
    try {
      await terminal.write("\x1b[?2004h");
      expect(await pasteToSession("synthetic-session", "echo first\necho second", { requireBracketedPaste: true })).toBe(true);
      expect(input).toHaveBeenCalledExactlyOnceWith("\x1b[200~echo first\recho second\x1b[201~");
    } finally { terminal.dispose(); h.api = null; }
  });
});
