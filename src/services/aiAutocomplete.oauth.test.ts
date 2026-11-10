import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  secrets: new Map<string, string>(), gets: vi.fn(), invoke: vi.fn(), writes: vi.fn(), updates: vi.fn(),
  accounts: { active_client_id: "synthetic-client" as string | null, accounts: [] as { client_id: string; subject: string | null; email?: string | null; has_session?: boolean | null; session_version?: number }[] },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (command: string, args: Record<string, unknown> = {}) => {
  if (command === "openai_oauth_accounts") return structuredClone(h.accounts);
  if (command === "openai_oauth_update_account") {
    await h.updates(args);
    const registration = args.registration as (typeof h.accounts.accounts)[number] | undefined;
    if (registration) {
      const index = h.accounts.accounts.findIndex(item => item.client_id === registration.client_id);
      if (index < 0) h.accounts.accounts.push(registration);
      else h.accounts.accounts[index] = { ...h.accounts.accounts[index], ...registration };
    }
    const account = h.accounts.accounts.find(item => item.client_id === args.clientId);
    if (account && args.hasSession != null) {
      account.has_session = args.hasSession as boolean;
      if (args.hasSession === false) account.session_version = (account.session_version ?? 0) + 1;
    }
    if (args.activate) h.accounts.active_client_id = args.clientId as string | null;
    return structuredClone(h.accounts);
  }
  return h.invoke(command, args);
} }));
vi.mock("@/services/vault", () => ({
  getSecret: async (key: string) => { h.gets(key); return h.secrets.get(key) ?? null; },
  storeSecret: async (key: string, value: string) => { h.writes(value); h.secrets.set(key, value); },
  deleteSecret: async (key: string) => { h.secrets.delete(key); },
}));
const legacyKey = "ai:oauth:openai";
const accountKey = "ai:oauth:openai:synthetic-client";

const record = {
  subject: "synthetic-account", client_id: "synthetic-client", ext_agent_host_id: "urn:uuid:synthetic-host",
  id_token: "synthetic-id", access_token: "synthetic-access", refresh_token: "synthetic-refresh",
  token_type: "Bearer", scopes: ["chatgpt.tokens.use.direct"], expires_at: 1,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  h.secrets.clear();
  h.secrets.set(legacyKey, JSON.stringify(record));
  h.accounts = { active_client_id: record.client_id, accounts: [{ client_id: record.client_id, subject: record.subject, has_session: true }] };
  // One origin-scoped lock manager shared by otherwise separate module instances.
  let queue = Promise.resolve();
  vi.stubGlobal("navigator", { locks: { request: (_name: string, _options: unknown, action: () => Promise<unknown>) => {
    const result = queue.then(action);
    queue = result.then(() => undefined, () => undefined);
    return result;
  } } });
});
afterEach(() => vi.unstubAllGlobals());

describe("OAuth vault transactions", () => {
  it("serializes rotating refreshes across independent frontend instances", async () => {
    const first = await import("./aiAutocomplete");
    vi.resetModules();
    const second = await import("./aiAutocomplete");
    const pending = deferred<void>();
    let concurrent = 0;
    let maximum = 0;
    const inputs: string[] = [];
    h.invoke.mockImplementation(async (_command, { record: value }) => {
      concurrent++; maximum = Math.max(maximum, concurrent);
      const saved = JSON.parse(value);
      inputs.push(saved.refresh_token);
      await pending.promise;
      concurrent--;
      return { access_token: "renewed-access", record: { ...saved, access_token: "renewed-access", refresh_token: "renewed-refresh", expires_at: Date.now() / 1000 + 3600 } };
    });
    const requests = [first.getAIAuthCredential("openai", "oauth"), second.getAIAuthCredential("openai", "oauth")];
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalled());
    pending.resolve();
    await Promise.all(requests);
    expect(maximum).toBe(1);
    expect(inputs).toEqual(["synthetic-refresh", "renewed-refresh"]);
  });

  it("does not resurrect credentials when sign-out overlaps a refresh", async () => {
    const service = await import("./aiAutocomplete");
    const pending = deferred<void>();
    h.invoke.mockImplementation(async command => {
      if (command === "openai_oauth_revoke") return { revoked: true };
      await pending.promise;
      return { access_token: "renewed-access", record: { ...record, access_token: "renewed-access", refresh_token: "renewed-refresh" } };
    });
    const refresh = service.getAIAuthCredential("openai", "oauth");
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledOnce());
    const signOut = service.deleteOpenAIOAuth();
    pending.resolve();
    await Promise.all([refresh, signOut]);
    expect(h.secrets.has(accountKey)).toBe(false);
    expect(h.secrets.has(legacyKey)).toBe(false);
    expect(h.invoke).toHaveBeenLastCalledWith("openai_oauth_revoke", expect.objectContaining({ record: expect.stringContaining("renewed-refresh") }));
  });

  it("never saves a sign-in result after its caller cancels", async () => {
    const service = await import("./aiAutocomplete");
    const controller = new AbortController();
    const pending = deferred<unknown>();
    h.invoke.mockImplementation(command => command === "openai_oauth_start" ? pending.promise : Promise.resolve());
    const result = service.startOpenAIOAuth(controller.signal);
    const rejected = expect(result).rejects.toThrow(/cancel/i);
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("openai_oauth_start", expect.anything()));
    h.writes.mockClear();
    controller.abort();
    pending.resolve({ profile: record, record });
    await rejected;
    expect(h.writes).not.toHaveBeenCalled();
    expect(h.invoke).toHaveBeenCalledWith("openai_oauth_cancel", expect.objectContaining({ attemptId: expect.any(String) }));
  });

  it("clears local credentials when remote revocation is explicitly unconfirmed", async () => {
    const service = await import("./aiAutocomplete");
    h.invoke.mockResolvedValue({ revoked: false });
    expect(await service.deleteOpenAIOAuth()).toEqual({ revoked: false });
    expect(h.secrets.has(accountKey)).toBe(false);
    expect(h.secrets.has(legacyKey)).toBe(false);
  });

  it("preserves credentials when registration persistence or IPC fails", async () => {
    const service = await import("./aiAutocomplete");
    h.invoke.mockRejectedValue(new Error("Could not save ChatGPT registration"));
    await expect(service.deleteOpenAIOAuth()).rejects.toThrow("Could not save ChatGPT registration");
    expect(h.secrets.get(accountKey) ?? h.secrets.get(legacyKey)).toBe(JSON.stringify(record));
  });

  it("rejects a refresh response that changes the account registration", async () => {
    const service = await import("./aiAutocomplete");
    h.invoke.mockResolvedValue({ access_token: "another-access", record: { ...record, client_id: "another-client", access_token: "another-access" } });
    await expect(service.getAIAuthCredential("openai", "oauth")).rejects.toThrow(/registration/i);
    expect(h.secrets.get(accountKey) ?? h.secrets.get(legacyKey)).toBe(JSON.stringify(record));
  });

  it("lists account metadata without touching any vault secret", async () => {
    const service = await import("./aiAutocomplete");
    expect((await service.getOpenAIAccounts()).accounts[0].client_id).toBe(record.client_id);
    expect(h.gets).not.toHaveBeenCalled();
  });

  it("migrates the legacy credential once during an explicit action", async () => {
    const service = await import("./aiAutocomplete");
    h.invoke.mockImplementation(async (_command, args) => ({ access_token: record.access_token, record: JSON.parse(args.record) }));
    await service.getAIAuthCredential("openai", "oauth", record.client_id);
    expect(h.secrets.has(accountKey)).toBe(true);
    expect(h.secrets.has(legacyKey)).toBe(false);
    expect(h.accounts.accounts).toHaveLength(1);
  });

  it("uses separate credentials for registrations with the same email", async () => {
    const service = await import("./aiAutocomplete");
    const other = { ...record, client_id: "other-client", subject: "other-account", email: "same@example.invalid", access_token: "other-access" };
    h.accounts.accounts.push({ client_id: other.client_id, subject: other.subject, email: other.email, has_session: true });
    h.secrets.set("ai:oauth:openai:other-client", JSON.stringify(other));
    h.invoke.mockImplementation(async (_command, args) => ({ access_token: JSON.parse(args.record).access_token, record: JSON.parse(args.record) }));
    expect(await service.getAIAuthCredential("openai", "oauth", other.client_id)).toBe("other-access");
    expect(JSON.parse(h.secrets.get(accountKey)!).access_token).toBe("synthetic-access");
  });

  it("signs out only the selected registration and keeps the other session", async () => {
    const service = await import("./aiAutocomplete");
    const other = { ...record, client_id: "other-client", subject: "other-account", access_token: "other-access" };
    h.accounts.accounts.push({ client_id: other.client_id, subject: other.subject, has_session: true });
    h.secrets.set("ai:oauth:openai:other-client", JSON.stringify(other));
    h.invoke.mockResolvedValue({ revoked: true });
    await service.deleteOpenAIOAuth(record.client_id);
    expect(h.secrets.get("ai:oauth:openai:other-client")).toBe(JSON.stringify(other));
    expect(h.accounts.accounts.find(item => item.client_id === record.client_id)?.has_session).toBe(false);
    expect(h.accounts.accounts.find(item => item.client_id === other.client_id)?.has_session).toBe(true);
  });

  it("starts Add account without the current account's identity hints", async () => {
    const service = await import("./aiAutocomplete");
    h.invoke.mockRejectedValue(new Error("Synthetic cancelled authorization"));
    await expect(service.startOpenAIOAuth(undefined, { newAccount: true })).rejects.toThrow("Synthetic cancelled authorization");
    expect(h.invoke).toHaveBeenCalledWith("openai_oauth_start", expect.objectContaining({ existingRecord: null, clientId: null, newAccount: true }));
    expect(h.accounts.active_client_id).toBe(record.client_id);
  });

  it("keeps the active session usable while another account signs in", async () => {
    const service = await import("./aiAutocomplete");
    const pending = deferred<unknown>();
    const controller = new AbortController();
    h.invoke.mockImplementation(async (command, args) => command === "openai_oauth_start"
      ? pending.promise
      : { access_token: record.access_token, record: JSON.parse(args.record) });
    const signIn = service.startOpenAIOAuth(controller.signal, { newAccount: true });
    const rejected = expect(signIn).rejects.toThrow(/cancel/i);
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("openai_oauth_start", expect.anything()));
    const credential = service.getAIAuthCredential("openai", "oauth", record.client_id);
    try {
      await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("openai_oauth_access_token", expect.anything()), { timeout: 200 });
      expect(await credential).toBe(record.access_token);
    } finally {
      controller.abort();
      pending.resolve({ profile: record, record });
      await rejected;
      await credential;
    }
  });

  it("does not undo sign-out when a browser reauthorization finishes late", async () => {
    const service = await import("./aiAutocomplete");
    const pending = deferred<unknown>();
    h.invoke.mockImplementation(async command => command === "openai_oauth_start" ? pending.promise : { revoked: true });
    const signIn = service.startOpenAIOAuth(undefined, { clientId: record.client_id });
    const rejected = expect(signIn).rejects.toThrow(/signed out during authorization/i);
    await vi.waitFor(() => expect(h.invoke).toHaveBeenCalledWith("openai_oauth_start", expect.anything()));
    await service.deleteOpenAIOAuth(record.client_id);
    pending.resolve({ record, profile: record });
    await rejected;
    expect(h.secrets.has(accountKey)).toBe(false);
    expect(h.accounts.accounts[0].has_session).toBe(false);
  });

  it("preserves a newer credential while retiring the legacy key", async () => {
    const service = await import("./aiAutocomplete");
    const renewed = { ...record, access_token: "new-access", refresh_token: "new-refresh" };
    h.secrets.set(accountKey, JSON.stringify(renewed));
    h.invoke.mockImplementation(async (_command, args) => ({ access_token: JSON.parse(args.record).access_token, record: JSON.parse(args.record) }));
    expect(await service.getAIAuthCredential("openai", "oauth", record.client_id)).toBe("new-access");
    expect(JSON.parse(h.secrets.get(accountKey)!).refresh_token).toBe("new-refresh");
    expect(h.secrets.has(legacyKey)).toBe(false);
  });

  it("switches the active account without reading credentials", async () => {
    const service = await import("./aiAutocomplete");
    h.accounts.accounts.push({ client_id: "other-client", subject: "other-account" });
    expect((await service.selectOpenAIAccount("other-client")).active_client_id).toBe("other-client");
    expect(h.gets).not.toHaveBeenCalled();
  });

  it("restores the saved credential if sign-in cannot persist account metadata", async () => {
    const service = await import("./aiAutocomplete");
    h.secrets.delete(legacyKey);
    h.secrets.set(accountKey, JSON.stringify(record));
    h.invoke.mockResolvedValue({ record: { ...record, access_token: "new-access" }, profile: record });
    h.updates.mockRejectedValueOnce(new Error("Synthetic metadata write failed"));
    await expect(service.startOpenAIOAuth()).rejects.toThrow("Synthetic metadata write failed");
    expect(h.secrets.get(accountKey)).toBe(JSON.stringify(record));
    expect(h.accounts.active_client_id).toBe(record.client_id);
  });

  it("rolls back a credential write if sign-in is cancelled during vault persistence", async () => {
    const service = await import("./aiAutocomplete");
    h.secrets.delete(legacyKey);
    h.secrets.set(accountKey, JSON.stringify(record));
    const controller = new AbortController();
    h.invoke.mockResolvedValue({ record: { ...record, access_token: "new-access" }, profile: record });
    h.writes.mockImplementationOnce(() => controller.abort());
    await expect(service.startOpenAIOAuth(controller.signal)).rejects.toThrow(/cancel/i);
    expect(h.secrets.get(accountKey)).toBe(JSON.stringify(record));
    expect(h.accounts.active_client_id).toBe(record.client_id);
  });

});
