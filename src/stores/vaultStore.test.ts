import { test, expect, beforeEach } from "vitest";
import { useVaultStore } from "./vaultStore";

beforeEach(() => {
  useVaultStore.setState({
    vaults: [{ id: "personal", name: "Personal" }],
    deletedVaults: {},
    selectedVaultIds: ["personal"],
  });
});

test("renameVault renames an existing vault", () => {
  useVaultStore.setState({
    vaults: [
      { id: "personal", name: "Personal" },
      { id: "v1", name: "Old" },
    ],
    deletedVaults: {},
    selectedVaultIds: ["personal"],
  });

  useVaultStore.getState().renameVault("v1", "New");

  expect(useVaultStore.getState().vaults.find((v) => v.id === "v1")?.name).toBe("New");
});

test("renameVault adopts an id that has no vault record", () => {
  useVaultStore.getState().renameVault("orphan-1", "Recovered");

  const vault = useVaultStore.getState().vaults.find((v) => v.id === "orphan-1");
  expect(vault?.name).toBe("Recovered");
});
