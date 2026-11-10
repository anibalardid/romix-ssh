import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "@/types";
import type { AIProviderConfig, AICommandSuggestion } from "@/services/aiAutocomplete";
import type { AIHistoryEntry } from "@/stores/aiAutocompleteHistoryStore";

const h = vi.hoisted(() => ({
  session: { id: "host-a", type: "ssh", status: "connected" } as TerminalSession,
  config: { provider: "ollama-local", authMethod: "none", baseUrl: "http://localhost:11434/api", model: "test-model" } as AIProviderConfig,
  generate: vi.fn(async (_config: AIProviderConfig, _credential: string | null, _prompt: string): Promise<AICommandSuggestion[]> => [{ description: "List services", command: "systemctl list-units" }]),
  credential: vi.fn(async (): Promise<string | null> => null),
  system: vi.fn(async (_id: string) => ({ pretty_name: "Ubuntu", version_id: "24.04", kernel: "Linux", arch: "x86_64", shell: "bash" })),
  paste: vi.fn(async (_id: string, _text: string) => true),
  MultilinePasteUnsupportedError: class extends Error {},
  history: vi.fn(), openSettings: vi.fn(),
  entries: [] as AIHistoryEntry[], clearHistory: vi.fn(), removeHistory: vi.fn(),
  copy: vi.fn(async (_text: string) => {}),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@iconify/react", () => ({ Icon: () => null }));
vi.mock("@/hooks/useActiveHostConnection", () => ({ useActiveHostConnection: () => ({ session: h.session, connection: { distro: "Linux" } }) }));
vi.mock("@/stores/uiStore", () => ({ useUIStore: (selector: (state: object) => unknown) => selector({ openSettings: h.openSettings }) }));
vi.mock("@/stores/aiAutocompleteStore", () => ({ useAIAutocompleteStore: () => h.config }));
vi.mock("@/stores/aiAutocompleteHistoryStore", () => ({
  useAIAutocompleteHistoryStore: (selector: (state: object) => unknown) => selector({ entries: h.entries, clear: h.clearHistory, remove: h.removeHistory, add: h.history }),
}));
vi.mock("@/services/vault", () => ({ getSecret: vi.fn(async () => null), storeSecret: vi.fn(), deleteSecret: vi.fn() }));
vi.mock("@/services/ssh", () => ({ sshGetSystemInfo: h.system }));
vi.mock("@/utils/clipboard", () => ({ writeClipboard: h.copy }));
vi.mock("@/services/terminalPaste", () => ({ pasteToSession: h.paste, MultilinePasteUnsupportedError: h.MultilinePasteUnsupportedError }));
vi.mock("@/services/aiAutocomplete", async (original) => ({
  ...await original<typeof import("@/services/aiAutocomplete")>(), generateAICommands: h.generate, getAIAuthCredential: h.credential,
}));
import { AIAutocompletePanel } from "./AIAutocompletePanel";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function request() {
  fireEvent.change(screen.getByPlaceholderText("terminal.aiAutocomplete.placeholder"), { target: { value: "list services" } });
  fireEvent.click(screen.getByText("terminal.aiAutocomplete.generate"));
}
beforeEach(() => {
  vi.clearAllMocks();
  h.session = { id: "host-a", type: "ssh", status: "connected" } as TerminalSession;
  h.config = { provider: "ollama-local", authMethod: "none", baseUrl: "http://localhost:11434/api", model: "test-model" };
  h.entries = [];
});
afterEach(cleanup);

describe("AI history confirmations", () => {
  it.each(["remove", "clear"] as const)("only %ss history after confirmation", action => {
    h.entries = [{ id: "entry-a", requirement: "Saved request", suggestions: [], provider: "ollama-local", model: "test-model", timestamp: 0 }];
    render(<AIAutocompletePanel />);
    fireEvent.click(screen.getByRole("tab", { name: /terminal.aiAutocomplete.tabs.history/ }));
    const trigger = screen.getByRole("button", { name: `terminal.aiAutocomplete.${action === "clear" ? "clearHistory" : "removeHistory"}` });
    const expectUnchanged = () => {
      expect(h.clearHistory).not.toHaveBeenCalled();
      expect(h.removeHistory).not.toHaveBeenCalled();
    };

    fireEvent.click(trigger);
    expect(screen.getByText(`terminal.aiAutocomplete.${action === "clear" ? "confirmClearMessage" : "confirmRemoveMessage"}`)).toBeTruthy();
    expectUnchanged();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "common.action.cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expectUnchanged();

    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expectUnchanged();

    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: action === "clear" ? "terminal.aiAutocomplete.clearHistory" : "common.action.delete" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    if (action === "clear") {
      expect(h.clearHistory).toHaveBeenCalledOnce();
      expect(h.removeHistory).not.toHaveBeenCalled();
    } else {
      expect(h.removeHistory).toHaveBeenCalledExactlyOnceWith("entry-a");
      expect(h.clearHistory).not.toHaveBeenCalled();
    }
  });

  it("keeps Clear disabled for empty history", () => {
    render(<AIAutocompletePanel />);
    fireEvent.click(screen.getByRole("tab", { name: "terminal.aiAutocomplete.tabs.history" }));
    const clear = screen.getByRole("button", { name: "terminal.aiAutocomplete.clearHistory" }) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    fireEvent.click(clear);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.clearHistory).not.toHaveBeenCalled();
  });
});

describe("AI suggestions stay with their SSH session", () => {
  it("shows the current provider/model and links to AI settings", () => {
    const view = render(<AIAutocompletePanel />);
    expect(screen.getByText("Ollama Local")).toBeTruthy();
    expect(screen.getByText("test-model")).toBeTruthy();
    const footer = screen.getByRole("contentinfo");
    expect(footer.parentElement?.lastElementChild).toBe(footer);
    expect(footer.textContent).toContain("Ollama Local");
    expect(footer.textContent).toContain("test-model");
    expect(screen.queryByText("settings.aiAutocomplete.provider")).toBeNull();
    expect(screen.queryByText("settings.aiAutocomplete.model")).toBeNull();
    h.config = { provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", model: "gpt-5.6-luna" };
    view.rerender(<AIAutocompletePanel />);
    expect(screen.getByText(/OpenAI.*settings.aiAutocomplete.oauthMethod/)).toBeTruthy();
    expect(screen.getByText("gpt-5.6-luna")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "settings.chrome.title" }));
    expect(h.openSettings).toHaveBeenCalledWith("aiAutocomplete");
  });

  it("rejects invalid saved endpoints without reading credentials", () => {
    h.config = { ...h.config, baseUrl: "file:///invalid-endpoint" };
    render(<AIAutocompletePanel />);
    request();
    expect(screen.getByRole("alert").textContent).toContain("HTTP or HTTPS");
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.generate).not.toHaveBeenCalled();
  });
  it("discards generation completed after switching hosts", async () => {
    const pending = deferred<AICommandSuggestion[]>();
    h.generate.mockReturnValueOnce(pending.promise);
    const view = render(<AIAutocompletePanel />);
    request();
    await waitFor(() => expect(h.generate).toHaveBeenCalledOnce());
    h.session = { ...h.session, id: "host-b" };
    view.rerender(<AIAutocompletePanel />);
    await act(async () => pending.resolve([{ description: "Wrong host result", command: "echo host-a" }]));
    expect(screen.queryByText("Wrong host result")).toBeNull();
    expect(h.history).not.toHaveBeenCalled();
    expect((screen.getByText("terminal.aiAutocomplete.generate").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });

  it("never merges a late host context into a new SSH session", async () => {
    const oldContext = deferred<Awaited<ReturnType<typeof h.system>>>();
    h.system.mockReturnValueOnce(oldContext.promise).mockResolvedValueOnce({ pretty_name: "FreeBSD", version_id: "14", kernel: "FreeBSD", arch: "arm64", shell: "zsh" });
    const view = render(<AIAutocompletePanel />);
    h.session = { ...h.session, id: "host-b" };
    view.rerender(<AIAutocompletePanel />);
    await act(async () => { await Promise.resolve(); });
    await act(async () => oldContext.resolve({ pretty_name: "Ubuntu", version_id: "24.04", kernel: "Linux", arch: "x86_64", shell: "bash" }));
    request();
    await waitFor(() => expect(h.generate).toHaveBeenCalledOnce());
    const prompt = h.generate.mock.calls[0][2];
    expect(prompt).toContain("operating_system=FreeBSD");
    expect(prompt).toContain("shell=zsh");
    expect(prompt).toContain("architecture=arm64");
    expect(prompt).not.toContain("Ubuntu");
  });

  it("does not enable generation for a disconnected terminal", () => {
    h.session = { ...h.session, status: "disconnected" };
    render(<AIAutocompletePanel />);
    fireEvent.change(screen.getByPlaceholderText("terminal.aiAutocomplete.placeholder"), { target: { value: "list services" } });
    expect((screen.getByText("terminal.aiAutocomplete.generate").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it.each(["", " \t"])("explains a missing model without reading credentials or generating: %j", model => {
    h.config = { ...h.config, model };
    render(<AIAutocompletePanel />);
    request();
    expect(screen.getByText("terminal.aiAutocomplete.selectModel")).toBeTruthy();
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.generate).not.toHaveBeenCalled();
  });

  it("uses an existing ChatGPT session when saved settings predate the account picker", async () => {
    h.config = { ...h.config, provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1" };
    h.credential.mockResolvedValueOnce("synthetic-access");
    render(<AIAutocompletePanel />);
    request();
    await waitFor(() => expect(h.generate).toHaveBeenCalledOnce());
    expect(h.credential).toHaveBeenCalledWith("openai", "oauth", undefined);
    expect(screen.queryByText("terminal.aiAutocomplete.selectAccount")).toBeNull();
    expect(await screen.findByText("List services")).toBeTruthy();
  });

  it("reports a missing ChatGPT session after explicit generation", async () => {
    h.config = { ...h.config, provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1" };
    h.credential.mockResolvedValueOnce(null);
    render(<AIAutocompletePanel />);
    request();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("terminal.aiAutocomplete.oauthRequired"));
    expect(h.generate).not.toHaveBeenCalled();
  });

  it("discards results after switching ChatGPT registrations", async () => {
    h.config = { ...h.config, provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", oauthAccountId: "client-a" };
    h.credential.mockResolvedValueOnce("synthetic-access");
    const pending = deferred<AICommandSuggestion[]>();
    h.generate.mockReturnValueOnce(pending.promise);
    const view = render(<AIAutocompletePanel />);
    request();
    await waitFor(() => expect(h.generate).toHaveBeenCalledOnce());
    expect(h.credential).toHaveBeenCalledWith("openai", "oauth", "client-a");
    h.config = { ...h.config, oauthAccountId: "client-b" };
    view.rerender(<AIAutocompletePanel />);
    await act(async () => pending.resolve([{ description: "Old account result", command: "echo old" }]));
    expect(screen.queryByText("Old account result")).toBeNull();
    expect(h.history).not.toHaveBeenCalled();
  });

  it("reports an unavailable paste target instead of silently dropping the command", async () => {
    h.paste.mockResolvedValueOnce(false);
    render(<AIAutocompletePanel />);
    request();
    fireEvent.click(await screen.findByText("List services"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("terminal.aiAutocomplete.pasteError"));
  });

  it("requires protected paste and explains an unsupported multiline target", async () => {
    h.paste.mockRejectedValueOnce(new h.MultilinePasteUnsupportedError());
    render(<AIAutocompletePanel />);
    request();
    fireEvent.click(await screen.findByText("List services"));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("terminal.aiAutocomplete.multilinePasteUnsupported"));
    expect(h.paste).toHaveBeenCalledWith("host-a", "systemctl list-units", { requireBracketedPaste: true });
  });

  it("copies a multiline suggestion exactly once without sending terminal input", async () => {
    const command = "echo first\necho second";
    h.generate.mockResolvedValueOnce([{ description: "Two lines", command }]);
    render(<AIAutocompletePanel />);
    request();
    await screen.findByText("Two lines");
    fireEvent.click(screen.getByRole("button", { name: "common.action.copy" }));
    await waitFor(() => expect(h.copy).toHaveBeenCalledExactlyOnceWith(command));
    expect(h.paste).not.toHaveBeenCalled();
  });

  it("shows provider failures, leaves loading, and does not add failed requests to history", async () => {
    h.generate.mockRejectedValueOnce(new Error("Synthetic provider limit reached"));
    render(<AIAutocompletePanel />);
    request();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Synthetic provider limit reached"));
    expect((screen.getByText("terminal.aiAutocomplete.generate").closest("button") as HTMLButtonElement).disabled).toBe(false);
    expect(h.history).not.toHaveBeenCalled();
  });
});
