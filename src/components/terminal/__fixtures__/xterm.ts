import { Terminal } from "@xterm/xterm";
import { vi } from "vitest";

/** jsdom geometry only; keep xterm's parser, viewport, mouse and clipboard real. */
export function openTestTerminal(options: NonNullable<ConstructorParameters<typeof Terminal>[0]> = {}) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {},
    addListener() {}, removeListener() {},
  }));
  const term = new Terminal({ rows: 20, cols: 80, scrollback: 50_000, allowProposedApi: true, ...options });
  const container = document.createElement("div");
  document.body.append(container);
  term.open(container);
  const screen = term.element!.querySelector<HTMLElement>(".xterm-screen")!;
  const core = (term as any)._core;
  core._charSizeService.width = 8;
  core._charSizeService.height = 10;
  Object.assign(core._renderService.dimensions.css.cell, { width: 8, height: 10 });
  Object.assign(core._renderService.dimensions.css.canvas, { width: term.cols * 8, height: term.rows * 10 });
  Object.defineProperty(screen, "clientHeight", { value: term.rows * 10 });
  screen.style.padding = "0px";
  screen.getBoundingClientRect = () => new DOMRect(0, 0, term.cols * 8, term.rows * 10);
  return {
    term, container, screen,
    write: (text: string | Uint8Array) => new Promise<void>((resolve) => term.write(text, () => { core._viewport._sync(); resolve(); })),
    dispose() { term.dispose(); container.remove(); vi.unstubAllGlobals(); },
  };
}
