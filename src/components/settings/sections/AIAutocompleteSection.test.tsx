import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AIProviderConfig, AIModelOption, OpenAIAccounts } from "@/services/aiAutocomplete";

const h = vi.hoisted(() => ({
  getSecret: vi.fn(async () => null as string | null),
  storeSecret: vi.fn(async () => {}),
  deleteSecret: vi.fn(async () => {}),
  discover: vi.fn(async () => [{ id: "test-model", label: "Test model" }]),
  signOut: vi.fn(async () => ({ revoked: true })),
  signIn: vi.fn(async (_signal?: AbortSignal, _options?: { clientId?: string; newAccount?: boolean }) => ({ subject: "test", client_id: "test-client", scopes: ["chatgpt.tokens.use.direct"], expires_at: 1 })),
  accounts: vi.fn(async (): Promise<OpenAIAccounts> => ({ active_client_id: "client-a", accounts: [
    { client_id: "client-a", subject: "account-a", email: "same@example.invalid", has_session: true },
    { client_id: "client-b", subject: "account-b", email: "same@example.invalid", has_session: true },
  ] })),
  selectAccount: vi.fn(async (_id: string): Promise<OpenAIAccounts> => ({ active_client_id: "client-b", accounts: [
    { client_id: "client-a", subject: "account-a", email: "same@example.invalid", has_session: true },
    { client_id: "client-b", subject: "account-b", email: "same@example.invalid", has_session: true },
  ] })),
  profile: vi.fn(async () => ({ subject: "account-a", email: "same@example.invalid", client_id: "client-a", scopes: ["chatgpt.tokens.use.direct"], expires_at: 1 })),
  setAccount: vi.fn(),
  setModel: vi.fn(),
  setAuthMethod: vi.fn(),
  config: { provider: "openai", authMethod: "api-key", baseUrl: "https://api.openai.com/v1", model: "saved-model" } as AIProviderConfig,
}));
vi.mock("@/services/vault", () => ({ getSecret: h.getSecret, storeSecret: h.storeSecret, deleteSecret: h.deleteSecret }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: { account?: string; number?: number }) => key === "settings.aiAutocomplete.oauthAccountLabel" ? `${values?.account} · Connection ${values?.number}` : key }) }));
vi.mock("@iconify/react", () => ({ Icon: () => null }));
vi.mock("@/components/shared/FormSelect", () => ({
  FormSelect: ({ value, options, ariaLabel, onChange, disabled }: { value: string; options: { value: string; label: string }[]; ariaLabel?: string; onChange: (value: string) => void; disabled?: boolean }) => (
    <select aria-label={ariaLabel} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
  ),
}));
vi.mock("@/components/shared/Toggle", () => ({ Toggle: () => null }));
vi.mock("@/stores/toggleSettingsStore", () => ({ useToggle: () => [false, vi.fn()] }));
vi.mock("@/stores/aiAutocompleteStore", () => ({
  aiProviderOptions: () => [{ value: "openai", label: "OpenAI" }],
  useAIAutocompleteStore: () => ({ ...h.config, setProvider: vi.fn(), setAuthMethod: h.setAuthMethod, setBaseUrl: vi.fn(), resetBaseUrl: vi.fn(), setModel: h.setModel, setOAuthAccount: h.setAccount }),
}));
vi.mock("@/services/aiAutocomplete", async original => ({
  ...await original<typeof import("@/services/aiAutocomplete")>(), discoverAIModels: h.discover, deleteOpenAIOAuth: h.signOut, startOpenAIOAuth: h.signIn, getOpenAIAccounts: h.accounts, selectOpenAIAccount: h.selectAccount, getOpenAIOAuthProfile: h.profile,
}));
import AIAutocompleteSection from "./AIAutocompleteSection";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
beforeEach(() => {
  vi.clearAllMocks();
  h.config = { provider: "openai", authMethod: "api-key", baseUrl: "https://api.openai.com/v1", model: "saved-model", oauthAccountId: "client-a" };
  h.setAccount.mockImplementation((id, options?: { restore?: boolean }) => {
    if (h.config.oauthAccountId === id || (options?.restore && h.config.oauthAccountId)) return;
    h.config = { ...h.config, oauthAccountId: id, model: options?.restore ? h.config.model : "" };
  });
  h.setModel.mockImplementation(model => { h.config = { ...h.config, model }; });
});
afterEach(cleanup);

describe("AI Settings credential boundary and request lifecycle", () => {
  test.each(["openai", "ollama-cloud", "claude", "grok", "custom"] as const)("entering %s Settings stays vault-silent", provider => {
    h.config = { ...h.config, provider };
    render(<AIAutocompleteSection />);
    expect(h.getSecret).not.toHaveBeenCalled();
    expect(h.discover).not.toHaveBeenCalled();
  });

  test("entering OAuth Settings also stays vault-silent", () => {
    h.config = { ...h.config, authMethod: "oauth" };
    render(<AIAutocompleteSection />);
    expect(h.getSecret).not.toHaveBeenCalled();
    expect(h.discover).not.toHaveBeenCalled();
  });

  test("keeps the saved model visible before explicit discovery", () => {
    render(<AIAutocompleteSection />);
    expect(screen.getByRole("option", { name: "saved-model" })).toBeTruthy();
  });

  test("opening Settings restores the existing ChatGPT account without erasing its model", async () => {
    h.config = { ...h.config, authMethod: "oauth", oauthAccountId: "" };
    render(<AIAutocompleteSection />);
    await waitFor(() => expect(h.setAccount).toHaveBeenCalledWith("client-a", { restore: true }));
    expect(h.config.model).toBe("saved-model");
    expect(screen.getByRole("option", { name: "saved-model" })).toBeTruthy();
    expect(h.getSecret).not.toHaveBeenCalled();
    expect(h.discover).not.toHaveBeenCalled();
  });

  test("discards model discovery after the endpoint changes", async () => {
    const pending = deferred<AIModelOption[]>();
    h.getSecret.mockResolvedValueOnce("saved-test-key");
    h.discover.mockReturnValueOnce(pending.promise);
    const view = render(<AIAutocompleteSection />);
    fireEvent.click(screen.getByText("settings.aiAutocomplete.refresh"));
    await waitFor(() => expect(h.discover).toHaveBeenCalledOnce());
    h.config = { ...h.config, baseUrl: "https://another.example/v1", model: "" };
    view.rerender(<AIAutocompleteSection />);
    await act(async () => pending.resolve([{ id: "old-endpoint-model", label: "Old endpoint model" }]));
    expect(h.setModel).not.toHaveBeenCalled();
    expect(screen.queryByText("old-endpoint-model")).toBeNull();
  });

  test("does not launch discovery after an unmounted Save completes", async () => {
    const pending = deferred<void>();
    h.storeSecret.mockReturnValueOnce(pending.promise);
    const view = render(<AIAutocompleteSection />);
    fireEvent.change(screen.getByPlaceholderText("settings.aiAutocomplete.apiKeyPlaceholder"), { target: { value: "test-key" } });
    fireEvent.click(screen.getByText("common.action.save"));
    expect(h.storeSecret).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => pending.resolve());
    expect(h.discover).not.toHaveBeenCalled();
  });

  test("does not change a new provider's auth when old sign-out completes", async () => {
    const pending = deferred<{ revoked: boolean }>();
    h.config = { ...h.config, authMethod: "oauth" };
    h.getSecret.mockResolvedValue(JSON.stringify({ email: "test@example.invalid", subject: "test", client_id: "test-client", scopes: ["chatgpt.tokens.use.direct"], expires_at: 1, ext_agent_host_id: "urn:uuid:test", token_type: "Bearer", id_token: "synthetic-id", access_token: "synthetic-access" }));
    h.signOut.mockReturnValueOnce(pending.promise);
    const view = render(<AIAutocompleteSection />);
    // Public account metadata loads without touching credentials.
    await screen.findByRole("combobox", { name: "settings.aiAutocomplete.oauthAccount" });
    const auth = vi.spyOn(await import("@/services/aiAutocomplete"), "getAIAuthCredential").mockResolvedValueOnce("test-token");
    fireEvent.click(screen.getByText("settings.aiAutocomplete.refresh"));
    fireEvent.click(await screen.findByText("settings.aiAutocomplete.oauthSignOut"));
    expect(h.signOut).toHaveBeenCalledOnce();
    h.setModel.mockClear();
    h.config = { provider: "custom", authMethod: "api-key", baseUrl: "https://custom.example/v1", model: "custom-current" };
    view.rerender(<AIAutocompleteSection />);
    await act(async () => pending.resolve({ revoked: true }));
    expect(h.setModel).not.toHaveBeenCalled();
    expect(h.setAuthMethod).not.toHaveBeenCalled();
    auth.mockRestore();
  });

  test("cancels an in-progress browser sign-in when Settings unmounts", async () => {
    const pending = deferred<Awaited<ReturnType<typeof h.signIn>>>();
    h.config = { ...h.config, authMethod: "oauth" };
    h.signIn.mockReturnValueOnce(pending.promise);
    const view = render(<AIAutocompleteSection />);
    await screen.findByRole("combobox", { name: "settings.aiAutocomplete.oauthAccount" });
    fireEvent.click(screen.getByText("settings.aiAutocomplete.oauthSignIn"));
    await waitFor(() => expect(h.signIn).toHaveBeenCalledOnce());
    const signal = h.signIn.mock.calls[0][0];
    expect(signal).toBeInstanceOf(AbortSignal);
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve({ subject: "test", client_id: "test-client", scopes: ["chatgpt.tokens.use.direct"], expires_at: 1 }));
    expect(h.setAuthMethod).not.toHaveBeenCalled();
  });

  test("shows an unconfirmed remote revocation after clearing the local session", async () => {
    h.config = { ...h.config, authMethod: "oauth" };
    h.signOut.mockResolvedValueOnce({ revoked: false });
    render(<AIAutocompleteSection />);
    await screen.findByRole("combobox", { name: "settings.aiAutocomplete.oauthAccount" });
    fireEvent.click(screen.getByText("settings.aiAutocomplete.oauthSignOut"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("settings.aiAutocomplete.oauthRevocationUnconfirmed"));
    expect(h.setModel).toHaveBeenCalledWith("");
  });

  test("distinguishes registrations with the same email without opening the vault", async () => {
    h.config = { ...h.config, authMethod: "oauth" };
    render(<AIAutocompleteSection />);
    expect(await screen.findByRole("option", { name: "same@example.invalid · Connection 1" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "same@example.invalid · Connection 2" })).toBeTruthy();
    expect(h.getSecret).not.toHaveBeenCalled();
    expect(h.discover).not.toHaveBeenCalled();
  });

  test("switching accounts clears the model and stays vault-silent", async () => {
    h.config = { ...h.config, authMethod: "oauth" };
    render(<AIAutocompleteSection />);
    const picker = await screen.findByRole("combobox", { name: "settings.aiAutocomplete.oauthAccount" });
    fireEvent.change(picker, { target: { value: "client-b" } });
    await waitFor(() => expect(h.setAccount).toHaveBeenCalledWith("client-b"));
    expect(h.config.model).toBe("");
    expect(h.getSecret).not.toHaveBeenCalled();
    expect(h.discover).not.toHaveBeenCalled();
  });

  test("Add account uses a new registration and preserves the current one on failure", async () => {
    h.config = { ...h.config, authMethod: "oauth" };
    h.signIn.mockRejectedValueOnce(new Error("Synthetic sign-in cancelled"));
    render(<AIAutocompleteSection />);
    await screen.findByRole("combobox", { name: "settings.aiAutocomplete.oauthAccount" });
    fireEvent.click(screen.getByText("settings.aiAutocomplete.oauthAddAccount"));
    await waitFor(() => expect(h.signIn).toHaveBeenCalledWith(expect.any(AbortSignal), { clientId: "client-a", newAccount: true }));
    await screen.findByRole("alert");
    expect(h.config.oauthAccountId).toBe("client-a");
    expect(h.config.model).toBe("saved-model");
  });

  test("keeps discovered models when an explicit Refresh binds a legacy account", async () => {
    h.config = { ...h.config, authMethod: "oauth", oauthAccountId: "" };
    h.accounts.mockResolvedValueOnce({ accounts: [], active_client_id: null });
    const auth = vi.spyOn(await import("@/services/aiAutocomplete"), "getAIAuthCredential").mockResolvedValueOnce("test-token");
    render(<AIAutocompleteSection />);
    await waitFor(() => expect((screen.getByText("settings.aiAutocomplete.refresh") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText("settings.aiAutocomplete.refresh"));
    await waitFor(() => expect(h.setAccount).toHaveBeenCalledWith("client-a"));
    expect(await screen.findByRole("option", { name: "Test model" })).toBeTruthy();
    expect(h.config.model).toBe("test-model");
    auth.mockRestore();
  });

  test("discards a model list returned after switching ChatGPT accounts", async () => {
    h.config = { ...h.config, authMethod: "oauth" };
    const pending = deferred<AIModelOption[]>();
    h.discover.mockReturnValueOnce(pending.promise);
    const auth = vi.spyOn(await import("@/services/aiAutocomplete"), "getAIAuthCredential").mockResolvedValueOnce("test-token");
    render(<AIAutocompleteSection />);
    const picker = await screen.findByRole("combobox", { name: "settings.aiAutocomplete.oauthAccount" });
    fireEvent.click(screen.getByText("settings.aiAutocomplete.refresh"));
    await waitFor(() => expect(h.discover).toHaveBeenCalledOnce());
    fireEvent.change(picker, { target: { value: "client-b" } });
    await waitFor(() => expect(h.setAccount).toHaveBeenCalledWith("client-b"));
    await act(async () => pending.resolve([{ id: "old-account-model", label: "Old account model" }]));
    expect(screen.queryByText("Old account model")).toBeNull();
    expect(h.setModel).not.toHaveBeenCalledWith("old-account-model");
    auth.mockRestore();
  });

});
