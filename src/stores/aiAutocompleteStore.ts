import { create } from "zustand";
import { persist } from "zustand/middleware";
import { AI_PROVIDERS, type AIAuthMethod, type AIProviderConfig, type AIProviderId, providerDefinition } from "@/services/aiAutocomplete";
import { useToggleSettingsStore } from "./toggleSettingsStore";

interface AIAutocompleteState extends AIProviderConfig {
  authMethod: AIAuthMethod;
  setProvider: (provider: AIProviderId) => void;
  setAuthMethod: (authMethod: AIAuthMethod) => void;
  setBaseUrl: (baseUrl: string) => void;
  resetBaseUrl: () => void;
  setModel: (model: string) => void;
  setOAuthAccount: (clientId: string, options?: { restore?: boolean }) => void;
}

const STORAGE_KEY = "romix-ai-autocomplete";

function restoredConfig(value: unknown): AIProviderConfig & { authMethod: AIAuthMethod; oauthAccountId: string } {
  const saved = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const knownProvider = AI_PROVIDERS.find(item => item.id === saved.provider);
  const provider = knownProvider ?? providerDefinition("openai");
  const authMethod = knownProvider && (saved.authMethod === provider.auth || (provider.supportsOAuth && saved.authMethod === "oauth"))
    ? saved.authMethod as AIAuthMethod : provider.auth;
  const compatible = !!knownProvider && (saved.authMethod == null || saved.authMethod === authMethod);
  return {
    provider: provider.id,
    authMethod,
    baseUrl: compatible && typeof saved.baseUrl === "string" ? saved.baseUrl.trim() : provider.defaultBaseUrl,
    model: compatible && typeof saved.model === "string" ? saved.model.trim() : "",
    oauthAccountId: typeof saved.oauthAccountId === "string" ? saved.oauthAccountId.trim() : "",
  };
}

export const useAIAutocompleteStore = create<AIAutocompleteState>()(
  persist(
    (set, get) => ({
      provider: "openai",
      authMethod: "api-key",
      baseUrl: providerDefinition("openai").defaultBaseUrl,
      model: "",
      oauthAccountId: "",
      setProvider: (provider) => set({ provider, authMethod: provider === "ollama-local" ? "none" : "api-key", baseUrl: providerDefinition(provider).defaultBaseUrl, model: "" }),
      setAuthMethod: (authMethod) => set((state) => ({
        authMethod,
        model: "",
        baseUrl: authMethod === "oauth" ? providerDefinition(state.provider).defaultBaseUrl : state.baseUrl,
      })),
      setBaseUrl: (baseUrl) => set({ baseUrl, model: "" }),
      resetBaseUrl: () => set({ baseUrl: providerDefinition(get().provider).defaultBaseUrl, model: "" }),
      setModel: (model) => set({ model }),
      setOAuthAccount: (oauthAccountId, options) => set(state => {
        if (state.oauthAccountId === oauthAccountId || (options?.restore && state.oauthAccountId)) return state;
        return { oauthAccountId, model: options?.restore ? state.model : "" };
      }),
    }),
    {
      name: STORAGE_KEY,
      merge: (saved, current) => ({ ...current, ...restoredConfig(saved) }),
      partialize: (state) => ({ provider: state.provider, authMethod: state.authMethod, baseUrl: state.baseUrl, model: state.model, oauthAccountId: state.oauthAccountId }),
    },
  ),
);

export function aiProviderOptions(): { value: AIProviderId; label: string }[] {
  return AI_PROVIDERS.map(({ id, label }) => ({ value: id, label }));
}

/** One shared store feeds all SSH panels. Other webviews reload public settings
 * from persistence; startup and focus never read the vault or discover models. */
export function startAIConfigurationSync(): () => void {
  const reload = () => {
    void useAIAutocompleteStore.persist.rehydrate();
    void useToggleSettingsStore.persist.rehydrate();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.storageArea && event.storageArea !== localStorage) return;
    if (event.key === STORAGE_KEY || event.key === null) void useAIAutocompleteStore.persist.rehydrate();
    if (event.key === "romix-toggle-settings" || event.key === null) void useToggleSettingsStore.persist.rehydrate();
  };
  reload();
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", reload);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", reload);
  };
}
