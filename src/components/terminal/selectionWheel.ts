import type { Terminal } from "@xterm/xterm";
import { wheelToRows } from "./terminalWheelCore";
import { keyToBytes } from "@/services/terminalKeyCore";

/** Own wheel routing once: local shell history, native drag, or application input. */
export function attachTerminalWheel(term: Terminal, allowAlternateScroll: () => boolean = () => true): () => void {
  const element = term.element;
  if (!element) return () => {};
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  let dragging = false;
  let carry = 0;
  let bufferType = term.buffer.active.type;

  const down = (event: MouseEvent) => {
    if (event.button === 0 && (event.target as Element).closest(".xterm-screen")) {
      dragging = true;
      carry = 0;
    }
  };
  const up = (event: MouseEvent) => { if (event.button === 0) dragging = false; };
  const blur = () => { dragging = false; };
  const wheel = (event: WheelEvent) => {
    // macOS can report buttons: 0 during a drag; use the press/release state.
    if (term.modes.mouseTrackingMode !== "none") return;
    const active = term.buffer.active;
    if (active.type !== bufferType) {
      carry = 0;
      bufferType = active.type;
    }
    const screen = element.querySelector<HTMLElement>(".xterm-screen");
    if (!screen || !term.rows) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // A local selection may have temporarily parked an application's mouse
    // protocol. Arrow input here clears that selection and moves the app's
    // cursor. Alternate buffers have no local history to extend into.
    if (dragging && active.type === "alternate") return;
    // A persistent wrapper awaiting/failed synchronization is not evidence of
    // an application screen. In particular it must never recall shell history.
    if (active.type === "alternate" && !allowAlternateScroll()) return;
    const result = wheelToRows({
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      cellHeight: screen.clientHeight / term.rows,
      viewportRows: term.rows,
      carry,
      maxRows: term.rows,
    });
    carry = result.carry;
    if (!result.rows) return;
    if (active.type === "alternate") {
      term.input(keyToBytes(result.rows < 0 ? "Up" : "Down", {
        ctrl: false, alt: false, shift: false,
        appCursor: term.modes.applicationCursorKeysMode,
      }).repeat(Math.abs(result.rows)), true);
      return;
    }
    const previous = term.buffer.active.viewportY;
    term.scrollLines(result.rows);
    if (!dragging || term.buffer.active.viewportY === previous) return;
    doc.dispatchEvent(new MouseEvent("mousemove", {
      bubbles: true, buttons: 1, clientX: event.clientX, clientY: event.clientY,
      ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, metaKey: event.metaKey,
    }));
  };
  element.addEventListener("mousedown", down, true);
  doc.addEventListener("mouseup", up, true);
  win?.addEventListener("blur", blur);
  element.addEventListener("wheel", wheel, { capture: true, passive: false });
  return () => {
    element.removeEventListener("mousedown", down, true);
    doc.removeEventListener("mouseup", up, true);
    win?.removeEventListener("blur", blur);
    element.removeEventListener("wheel", wheel, true);
  };
}
