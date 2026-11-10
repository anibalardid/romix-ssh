import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { useTerminal } from "@/hooks/useTerminal";
import { useSessionStore } from "@/stores/sessionStore";
import type { SshMuxMode } from "@/services/ssh";
import type { TerminalSession } from "@/types";

const state = vi.hoisted(() => ({ mode: null as ((mode: SshMuxMode) => void) | null, terminals: [] as any[] }));

vi.mock("@xterm/xterm", async () => {
  const { FakeTerminal } = await import("@/hooks/__fixtures__/fakeXterm");
  return { Terminal: class extends FakeTerminal {
    input = vi.fn();
    writes: string[] = [];
    parsed: (() => void)[] = [];
    constructor() { super(); state.terminals.push(this); }
    write(text = "", parsed?: () => void) { this.writes.push(text); if (parsed) this.parsed.push(parsed); }
  } };
});
vi.mock("@/components/terminal/terminalQueries", () => ({ suppressTerminalQueries: () => ({ dispose() {} }) }));
vi.mock("@xterm/addon-fit", async () => ({ FitAddon: (await import("@/hooks/__fixtures__/fakeXterm")).FakeFitAddon }));
vi.mock("@xterm/addon-webgl", async () => ({ WebglAddon: (await import("@/hooks/__fixtures__/fakeXterm")).FakeWebglAddon }));
vi.mock("@xterm/addon-web-links", async () => ({ WebLinksAddon: (await import("@/hooks/__fixtures__/fakeXterm")).FakeWebLinksAddon }));
vi.mock("@xterm/addon-search", async () => ({ SearchAddon: (await import("@/hooks/__fixtures__/fakeXterm")).FakeSearchAddon }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/services/ssh", () => ({
  sshSendInput: vi.fn(), sshResize: vi.fn(),
  onSshOutput: vi.fn(async () => () => {}), onSshClosed: vi.fn(async () => () => {}), onSshCwd: vi.fn(async () => () => {}),
  onSshMuxMode: vi.fn(async (_id, callback) => { state.mode = callback; return () => {}; }), sshSetTerminalColors: vi.fn(async () => {}), sshSetOutputPaused: vi.fn(async () => {}),
}));
vi.mock("@/services/local", () => ({
  localSendInput: vi.fn(), localResize: vi.fn(), localReady: vi.fn(async () => {}),
  onLocalOutput: vi.fn(async () => () => {}), onLocalClosed: vi.fn(async () => () => {}),
}));
vi.mock("@/services/serial", () => ({
  serialWrite: vi.fn(), onSerialOutput: vi.fn(async () => () => {}), onSerialClosed: vi.fn(async () => () => {}),
}));

vi.mock("@/components/terminal/terminalClipboard", () => ({
  attachTerminalClipboard: () => ({ handleKeyEvent: () => null, dispose() {} }),
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

function Harness() {
  const { attach } = useTerminal({ sessionId: "mux-lifecycle", sessionType: "ssh" });
  return <div ref={attach} />;
}

describe("authoritative tmux state", () => {
  it("gates alternate-screen arrows until the restored output is parsed, reports failure, and resets on reconnect", () => {
    const session = { id: "mux-lifecycle", type: "ssh", persist: true, status: "connecting" } as TerminalSession;
    useSessionStore.setState({ sessions: [session] });
    const view = render(<Harness />);
    const term = state.terminals[0];
    term.buffer.active.type = "alternate";
    const screen = document.createElement("div");
    screen.className = "xterm-screen";
    Object.defineProperty(screen, "clientHeight", { value: 240 });
    term.element.append(screen);
    const wheel = () => screen.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, deltaY: -30,
    }));
    const parsed = () => { for (const callback of term.parsed.splice(0)) callback(); };
    useSessionStore.setState({ sessions: [{ ...session, status: "connected" }] });
    wheel();
    expect(term.input).not.toHaveBeenCalled();
    state.mode!({ control: true, ready: false, tmux: "", error: null });
    parsed();
    wheel();
    expect(term.input).not.toHaveBeenCalled();
    state.mode!({ control: true, ready: true, tmux: "3.6a", error: null });
    wheel();
    expect(term.input).not.toHaveBeenCalled();
    parsed();
    wheel();
    expect(term.input).toHaveBeenCalledExactlyOnceWith("\x1b[A".repeat(3), true);
    term.input.mockClear();
    state.mode!({ control: true, ready: false, tmux: "", error: "Restore failed" });
    expect(term.writes.join("")).toContain("Restore failed");
    parsed();
    wheel();
    expect(term.input).not.toHaveBeenCalled();
    state.mode!({ control: true, ready: true, tmux: "3.6a", error: null });
    useSessionStore.setState({ sessions: [{ ...session, status: "connecting" }] });
    parsed(); // A callback left over from the old transport must not unlock the new one.
    useSessionStore.setState({ sessions: [{ ...session, status: "connected" }] });
    wheel();
    expect(term.input).not.toHaveBeenCalled();
    state.mode!({ control: false, ready: true, tmux: "", error: null });
    parsed();
    wheel();
    expect(term.input).toHaveBeenCalledOnce();
    view.unmount();
    useSessionStore.setState({ sessions: [] });
  });
});
