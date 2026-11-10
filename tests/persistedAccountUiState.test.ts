import { test, expect } from "vitest";
import { clearPersistedAccountUiState } from "../src/stores/persistedAccountUiState.ts";

class MemoryStorage {
  private values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

test("clears persisted vault and team state when resetting an account", () => {
  const storage = new MemoryStorage();
  storage.setItem("romix-vaults", JSON.stringify({ state: { vaults: [{ id: "vault", teamId: "team" }] } }));
  storage.setItem("romix-teams", JSON.stringify({ state: { teams: [{ id: "team" }] } }));
  storage.setItem("romix-theme", "keep");

  clearPersistedAccountUiState(storage);

  expect(storage.getItem("romix-vaults")).toBe(null);
  expect(storage.getItem("romix-teams")).toBe(null);
  expect(storage.getItem("romix-theme")).toBe("keep");
});
