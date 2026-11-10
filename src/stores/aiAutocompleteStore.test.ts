import { expect, it, vi } from "vitest";
import { useAIAutocompleteStore } from "./aiAutocompleteStore";
import { useToggleSettingsStore } from "./toggleSettingsStore";
const credentials = vi.hoisted(() => ({ getSecret: vi.fn() }));
vi.mock("@/services/vault", () => ({ getSecret: credentials.getSecret, storeSecret: vi.fn(), deleteSecret: vi.fn() }));

it("restores a legacy account binding without clearing its model", () => {
  useAIAutocompleteStore.setState({ provider: "openai", authMethod: "oauth", oauthAccountId: "", model: "saved-model" });
  useAIAutocompleteStore.getState().setOAuthAccount("existing-client", { restore: true });
  expect(useAIAutocompleteStore.getState().model).toBe("saved-model");
  // A late restore must not replace a newer explicit account choice.
  useAIAutocompleteStore.getState().setOAuthAccount("other-client");
  useAIAutocompleteStore.getState().setModel("other-model");
  useAIAutocompleteStore.getState().setOAuthAccount("existing-client", { restore: true });
  expect(useAIAutocompleteStore.getState()).toMatchObject({ oauthAccountId: "other-client", model: "other-model" });
});

it("keeps a model only while its ChatGPT registration remains selected", () => {
  const store = useAIAutocompleteStore.getState();
  store.setProvider("openai");
  store.setAuthMethod("oauth");
  store.setOAuthAccount("synthetic-client-a");
  store.setModel("synthetic-account-model");

  store.setOAuthAccount("synthetic-client-a");
  expect(useAIAutocompleteStore.getState().model).toBe("synthetic-account-model");
  store.setOAuthAccount("synthetic-client-b");
  expect(useAIAutocompleteStore.getState().model).toBe("");
  expect(JSON.parse(localStorage.getItem("romix-ai-autocomplete")!).state).toEqual({
    provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1",
    model: "", oauthAccountId: "synthetic-client-b",
  });
});

it("validates persisted configuration without restoring unknown fields or actions", async () => {
  localStorage.setItem("romix-ai-autocomplete", JSON.stringify({ state: {
    provider: "unknown-provider", authMethod: "oauth", baseUrl: "https://invalid.example",
    model: "wrong-provider-model", oauthAccountId: 42, setModel: "invalid-action", access_token: "synthetic-private-value",
  }, version: 0 }));
  await useAIAutocompleteStore.persist.rehydrate();
  expect(useAIAutocompleteStore.getState()).toMatchObject({
    provider: "openai", authMethod: "api-key", baseUrl: "https://api.openai.com/v1", model: "", oauthAccountId: "",
  });
  expect(typeof useAIAutocompleteStore.getState().setModel).toBe("function");
  expect(useAIAutocompleteStore.getState()).not.toHaveProperty("access_token");
});

it("loads startup settings and reloads changes from other windows without accessing credentials", async () => {
  const { startAIConfigurationSync } = await import("./aiAutocompleteStore");
  const saved = { provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", model: "gpt-5.6-luna", oauthAccountId: "saved-client" };
  const persist = (state: object) => localStorage.setItem("romix-ai-autocomplete", JSON.stringify({ state, version: 0 }));
  persist(saved);
  const stop = startAIConfigurationSync();
  try {
    await vi.waitFor(() => expect(useAIAutocompleteStore.getState()).toMatchObject(saved));
    persist({ ...saved, model: "updated-model" });
    window.dispatchEvent(new StorageEvent("storage", { key: "romix-ai-autocomplete", storageArea: localStorage }));
    await vi.waitFor(() => expect(useAIAutocompleteStore.getState().model).toBe("updated-model"));
    localStorage.setItem("romix-toggle-settings", JSON.stringify({ state: { values: { "ai-autocomplete": false } }, version: 0 }));
    window.dispatchEvent(new StorageEvent("storage", { key: "romix-toggle-settings", storageArea: localStorage }));
    await vi.waitFor(() => expect(useToggleSettingsStore.getState().values["ai-autocomplete"]).toBe(false));
    persist({ ...saved, model: "focused-model" });
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(useAIAutocompleteStore.getState().model).toBe("focused-model"));
    expect(credentials.getSecret).not.toHaveBeenCalled();
  } finally { stop(); }
  persist({ ...saved, model: "after-cleanup" });
  window.dispatchEvent(new Event("focus"));
  expect(useAIAutocompleteStore.getState().model).toBe("focused-model");
});
