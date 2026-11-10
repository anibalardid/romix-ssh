import { test, expect } from "vitest";
import { useShortcutStore, matchShortcut, getDefaultShortcut } from "./shortcutStore";

function keyEvent(key: string, ctrl = true): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, ctrlKey: ctrl });
}

test("copy, cut and paste ship as rebindable shortcuts", () => {
  for (const id of ["copy", "cut", "paste"]) {
    const def = getDefaultShortcut(id);
    expect(def, `${id} must exist in DEFAULTS`).toBeDefined();
    expect(def!.labelKey).toBeTruthy();
    expect(def!.descriptionKey).toBeTruthy();
  }
});

test("defaults match Ctrl+C / Ctrl+X / Ctrl+V", () => {
  useShortcutStore.getState().resetAll();
  expect(matchShortcut("copy", keyEvent("c"))).toBe(true);
  expect(matchShortcut("cut", keyEvent("x"))).toBe(true);
  expect(matchShortcut("paste", keyEvent("v"))).toBe(true);
  expect(matchShortcut("paste", keyEvent("v", false))).toBe(false);
});

test("new-tab opens from both Cmd/Ctrl+T and Alt+T", () => {
  useShortcutStore.getState().resetAll();
  expect(matchShortcut("new-tab", new KeyboardEvent("keydown", { key: "t", ctrlKey: true }))).toBe(true);
  expect(matchShortcut("new-tab", new KeyboardEvent("keydown", { key: "t", metaKey: true }))).toBe(true);
  expect(matchShortcut("new-tab", new KeyboardEvent("keydown", { key: "t", altKey: true }))).toBe(true);
  expect(matchShortcut("new-tab", new KeyboardEvent("keydown", { key: "t" }))).toBe(false);
});

test("split defaults use Alt on non-macOS and reject Ctrl", () => {
  useShortcutStore.getState().resetAll();
  expect(matchShortcut("split-vertical", new KeyboardEvent("keydown", { key: "d", altKey: true }))).toBe(true);
  expect(matchShortcut("split-horizontal", new KeyboardEvent("keydown", { key: "d", altKey: true, shiftKey: true }))).toBe(true);
  expect(matchShortcut("split-vertical", new KeyboardEvent("keydown", { key: "d", ctrlKey: true }))).toBe(false);
  expect(matchShortcut("split-horizontal", new KeyboardEvent("keydown", { key: "d", ctrlKey: true, shiftKey: true }))).toBe(false);
});

test("a persisted v5 state gains the new shortcuts on migration", () => {
  const migrated = useShortcutStore.persist.getOptions().migrate!(
    { shortcuts: [{ id: "omni", key: "k", ctrl: true, shift: false, alt: false, defaultKey: "k", labelKey: "x", descriptionKey: "y" }] },
    5,
  ) as { shortcuts: Array<{ id: string }> };
  const ids = migrated.shortcuts.map((s) => s.id);
  expect(ids).toContain("copy");
  expect(ids).toContain("cut");
  expect(ids).toContain("paste");
  expect(ids).toContain("omni");
});

test("a persisted v7 state gains panel-notes on migration", () => {
  const migrated = useShortcutStore.persist.getOptions().migrate!(
    { shortcuts: [{ id: "omni", key: "k", ctrl: true, shift: false, alt: false, defaultKey: "k", labelKey: "x", descriptionKey: "y" }] },
    7,
  ) as { shortcuts: Array<{ id: string }> };
  expect(migrated.shortcuts.map((s) => s.id)).toContain("panel-notes");
});

test("a persisted v10 state migrates the old split defaults to Alt bindings", () => {
  const migrated = useShortcutStore.persist.getOptions().migrate!(
    {
      shortcuts: [
        { id: "split-vertical", key: "d", ctrl: true, shift: false, alt: false },
        { id: "split-horizontal", key: "d", ctrl: true, shift: true, alt: false },
      ],
    },
    10,
  ) as { shortcuts: Array<{ id: string; ctrl: boolean; shift: boolean; alt: boolean }> };
  expect(migrated.shortcuts.find((s) => s.id === "split-vertical")).toMatchObject({ ctrl: false, alt: true, shift: false });
  expect(migrated.shortcuts.find((s) => s.id === "split-horizontal")).toMatchObject({ ctrl: false, alt: true, shift: true });
});
