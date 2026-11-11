import { describe, expect, test, vi } from "vitest";
import { clearExternalDragHover, hitTestOsDropTarget, setExternalDragHover, startInternalDragGesture, subscribeSemantic } from "./internalDrag";

const platform = vi.hoisted(() => ({ mac: true }));
vi.mock("@/utils/platform", () => ({ isMacShortcutPlatform: () => platform.mac }));

test("repeated Finder movement over a folder only notifies when the target changes", () => {
  const listener = vi.fn();
  const unsubscribe = subscribeSemantic(listener);
  try {
    for (let i = 0; i < 100; i++) setExternalDragHover("right", "/tmp");
    expect(listener).toHaveBeenCalledTimes(1);
    setExternalDragHover("right", "/other");
    expect(listener).toHaveBeenCalledTimes(2);
    clearExternalDragHover();
    expect(listener).toHaveBeenCalledTimes(3);
  } finally {
    unsubscribe();
    clearExternalDragHover();
  }
});

test("Finder coordinates on a Retina display hit the remote pane", () => {
  const local = document.createElement("div");
  const remote = document.createElement("div");
  local.dataset.dropSide = "left";
  remote.dataset.dropSide = "right";
  const originalDpr = window.devicePixelRatio;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
  const originalHit = document.elementFromPoint;
  document.elementFromPoint = vi.fn((x) => x >= 500 ? remote : local);
  try {
    expect(hitTestOsDropTarget(800, 200).side).toBe("right");
  } finally {
    document.elementFromPoint = originalHit;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: originalDpr });
  }
});

test("Windows physical coordinates are scaled before hit-testing", () => {
  const originalDpr = window.devicePixelRatio;
  const originalHit = document.elementFromPoint;
  platform.mac = false;
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
  document.elementFromPoint = vi.fn(() => null);
  try {
    hitTestOsDropTarget(800, 200);
    expect(document.elementFromPoint).toHaveBeenCalledWith(400, 100);
  } finally {
    platform.mac = true;
    document.elementFromPoint = originalHit;
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: originalDpr });
  }
});

const selectStartPrevented = () => {
  const ev = new Event("selectstart", { cancelable: true });
  document.body.dispatchEvent(ev);
  return ev.defaultPrevented;
};

const start = () =>
  startInternalDragGesture({ side: "left", files: [], startX: 0, startY: 0, onDrop: () => {} });

describe("startInternalDragGesture text selection", () => {
  test("blocks text selection for the whole gesture", () => {
    start();
    expect(selectStartPrevented()).toBe(true);
    window.dispatchEvent(new Event("pointerup"));
    expect(selectStartPrevented()).toBe(false);
  });

  test("Escape releases the selection block", () => {
    start();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(selectStartPrevented()).toBe(false);
  });
});
