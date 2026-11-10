import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OpenAIAccounts, OpenAIOAuthRecord } from "@/services/aiAutocomplete";

const h = vi.hoisted(() => ({
  secrets: new Map<string, string>(), getSecret: vi.fn(), invoke: vi.fn(), http: vi.fn(),
  accounts: { accounts: [], active_client_id: null } as OpenAIAccounts,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@/services/http", () => ({ appFetch: h.http }));
vi.mock("@/services/vault", () => ({
  getSecret: async (key: string) => { h.getSecret(key); return h.secrets.get(key) ?? null; },
  storeSecret: async (key: string, value: string) => { h.secrets.set(key, value); },
  deleteSecret: async (key: string) => { h.secrets.delete(key); },
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@iconify/react", () => ({ Icon: () => null }));
vi.mock("@/hooks/useActiveHostConnection", () => ({ useActiveHostConnection: () => ({
  session: { id: "synthetic-session", type: "ssh", status: "connected" }, connection: {},
}) }));
vi.mock("@/services/ssh", () => ({ sshGetSystemInfo: async () => ({ shell: "bash", pretty_name: "Linux", arch: "x86_64" }) }));
vi.mock("@/stores/uiStore", () => ({ useUIStore: (selector: (state: object) => unknown) => selector({ openSettings: vi.fn() }) }));
vi.mock("@/utils/clipboard", () => ({ writeClipboard: vi.fn() }));
vi.mock("@/services/terminalPaste", () => ({ pasteToSession: vi.fn(), MultilinePasteUnsupportedError: class extends Error {} }));
import { AIAutocompletePanel } from "./AIAutocompletePanel";
import { useAIAutocompleteStore } from "@/stores/aiAutocompleteStore";
import { useAIAutocompleteHistoryStore } from "@/stores/aiAutocompleteHistoryStore";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("updates the configuration shown by every mounted SSH panel immediately", () => {
  vi.clearAllMocks();
  useAIAutocompleteStore.getState().setProvider("ollama-local");
  useAIAutocompleteStore.getState().setModel("local-model");
  render(<><AIAutocompletePanel /><AIAutocompletePanel /></>);
  expect(screen.getAllByText("Ollama Local")).toHaveLength(2);
  expect(screen.getAllByText("local-model")).toHaveLength(2);
  act(() => {
    useAIAutocompleteStore.getState().setProvider("grok");
    useAIAutocompleteStore.getState().setModel("updated-model");
  });
  expect(screen.getAllByText("Grok")).toHaveLength(2);
  expect(screen.getAllByText("updated-model")).toHaveLength(2);
  expect(screen.queryByText("local-model")).toBeNull();
  expect(h.getSecret).not.toHaveBeenCalled();
  expect(h.http).not.toHaveBeenCalled();
});

it.each(["legacy", "active", "explicit", "explicit-rejection", "explicit-stream-only"])("handles generation with persisted ChatGPT settings (%s)", async mode => {
  vi.clearAllMocks();
  h.secrets.clear();
  const explicit = mode.startsWith("explicit");
  const record: OpenAIOAuthRecord = {
    client_id: explicit ? "selected-client" : "existing-client", subject: "synthetic-subject",
    ext_agent_host_id: "urn:uuid:synthetic-host", scopes: ["chatgpt.tokens.use.direct"],
    id_token: "synthetic-id", access_token: "synthetic-access", token_type: "Bearer", expires_at: 1,
  };
  h.accounts = { accounts: [{ client_id: "existing-client", subject: record.subject, has_session: true }], active_client_id: "existing-client" };
  if (mode === "legacy") h.accounts = { accounts: [], active_client_id: null };
  if (explicit) h.accounts.accounts.push({ client_id: record.client_id, subject: record.subject, has_session: true });
  h.secrets.set(explicit ? `ai:oauth:openai:${record.client_id}` : "ai:oauth:openai", JSON.stringify(record));
  h.invoke.mockImplementation(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === "openai_oauth_accounts") return structuredClone(h.accounts);
    if (command === "openai_oauth_update_account") {
      const registration = args.registration as OpenAIAccounts["accounts"][number] | null;
      if (registration && !h.accounts.accounts.some(account => account.client_id === registration.client_id)) h.accounts.accounts.push(registration);
      if (args.activate) h.accounts.active_client_id = args.clientId as string;
      return structuredClone(h.accounts);
    }
    if (command === "openai_oauth_access_token") {
      const saved = JSON.parse(args.record as string);
      expect(saved.client_id).toBe(record.client_id);
      return { record: saved, access_token: saved.access_token };
    }
    throw new Error(`Unexpected command: ${command}`);
  });
  vi.stubGlobal("navigator", { locks: { request: (_name: string, _options: unknown, action: () => Promise<unknown>) => action() } });
  useAIAutocompleteStore.setState({ oauthAccountId: "" });
  localStorage.setItem("romix-ai-autocomplete", JSON.stringify({ version: 0, state: {
    provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", model: "saved-model",
    ...(explicit ? { oauthAccountId: record.client_id } : {}),
  } }));
  await useAIAutocompleteStore.persist.rehydrate();
  useAIAutocompleteHistoryStore.getState().clear();
  const commands = JSON.stringify({ commands: [{ description: "Synthetic result", command: "printf ready" }] });
  h.http.mockResolvedValueOnce(mode === "explicit-rejection"
    ? new Response(JSON.stringify({ detail: "This model is not enabled for the selected account." }), { status: 400, headers: { "x-request-id": "synthetic-request" } })
    : new Response(`${mode === "explicit-stream-only" ? `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", output_index: 0, content_index: 0, delta: commands })}\n\n` : ""}event: response.completed\ndata: ${JSON.stringify({
    type: "response.completed", response: { status: "completed", output: mode === "explicit-stream-only" ? [] : [{ type: "message", content: [{ type: "output_text", text: commands }] }] },
  })}\n\n`, { headers: { "content-type": "text/event-stream" } }));

  render(<AIAutocompletePanel />);
  expect(h.getSecret).not.toHaveBeenCalled();
  fireEvent.change(screen.getByPlaceholderText("terminal.aiAutocomplete.placeholder"), { target: { value: "print a message" } });
  fireEvent.click(screen.getByRole("button", { name: "terminal.aiAutocomplete.generate" }));
  if (mode === "explicit-rejection") {
    expect((await screen.findByRole("alert")).textContent).toMatch(/OpenAI.*saved-model.*This model is not enabled.*HTTP 400.*synthetic-request/s);
    expect((screen.getByRole("button", { name: "terminal.aiAutocomplete.generate" }) as HTMLButtonElement).disabled).toBe(false);
    expect(useAIAutocompleteHistoryStore.getState().entries).toHaveLength(0);
    return;
  }
  expect(await screen.findByText("Synthetic result")).toBeTruthy();
  expect(h.http).toHaveBeenCalledOnce();
  const [url, request] = h.http.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(request.headers.Authorization).toBe("Bearer synthetic-access");
  expect(JSON.parse(request.body).model).toBe("saved-model");
  expect(useAIAutocompleteStore.getState().model).toBe("saved-model");
  expect(useAIAutocompleteHistoryStore.getState().entries).toHaveLength(1);
});
