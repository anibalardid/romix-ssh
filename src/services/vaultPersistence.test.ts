import { test, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  invoke.mockReset();
});

test("recovers vault records from the pre-rename persist key", async () => {
  localStorage.setItem("voltius-vaults", JSON.stringify({
    state: {
      vaults: [{ id: "230cd688", name: "GJ", updatedAt: "2026-09-22T20:32:59.682Z" }],
      deletedVaults: {},
      selectedVaultIds: ["230cd688"],
    },
    version: 0,
  }));
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "vaults_read") return null;
    return undefined;
  });

  const { useVaultStore } = await import("@/stores/vaultStore");
  const { hydrateVaults } = await import("./vaultPersistence");
  await hydrateVaults();

  const state = useVaultStore.getState();
  expect(state.vaults.find((v) => v.id === "230cd688")?.name).toBe("GJ");
  expect(state.selectedVaultIds).toContain("230cd688");
  expect(invoke).toHaveBeenCalledWith("vaults_write", {
    section: expect.objectContaining({
      "230cd688": expect.objectContaining({ name: "GJ" }),
    }),
  });
});

test("the config-dir copy wins over a webview store that lost the records", async () => {
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "vaults_read") {
      return { v1: { name: "Ops", updatedAt: "2026-10-01T00:00:00.000Z" } };
    }
    return undefined;
  });

  const { useVaultStore } = await import("@/stores/vaultStore");
  const { hydrateVaults } = await import("./vaultPersistence");
  await hydrateVaults();

  expect(useVaultStore.getState().vaults.find((v) => v.id === "v1")?.name).toBe("Ops");
});

test("seeds the config-dir copy when no durable file exists yet", async () => {
  localStorage.setItem("romix-vaults", JSON.stringify({
    state: {
      vaults: [{ id: "v1", name: "Local", updatedAt: "2026-10-01T00:00:00.000Z" }],
      deletedVaults: {},
      selectedVaultIds: ["v1"],
    },
    version: 0,
  }));
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "vaults_read") return null;
    return undefined;
  });

  const { hydrateVaults } = await import("./vaultPersistence");
  await hydrateVaults();

  expect(invoke).toHaveBeenCalledWith("vaults_write", {
    section: expect.objectContaining({
      v1: expect.objectContaining({ name: "Local" }),
    }),
  });
});
