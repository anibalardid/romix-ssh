import { invoke } from "@tauri-apps/api/core";
import { appFetch } from "@/services/http";
import { sanitizePasteText } from "@/utils/sanitizePasteText";
import { deleteSecret, getSecret, storeSecret } from "@/services/vault";

export type AIProviderId = "openai" | "ollama-local" | "ollama-cloud" | "claude" | "grok" | "custom";
export type AIAuthMethod = "api-key" | "oauth" | "none";

export interface AIProviderDefinition {
  id: AIProviderId;
  label: string;
  defaultBaseUrl: string;
  auth: "api-key" | "none";
  supportsOAuth?: boolean;
  modelsPath: string;
  generation: "openai-compatible" | "ollama" | "claude";
}

export const AI_PROVIDERS: readonly AIProviderDefinition[] = [
  { id: "openai", label: "OpenAI", defaultBaseUrl: "https://api.openai.com/v1", auth: "api-key", supportsOAuth: true, modelsPath: "/models", generation: "openai-compatible" },
  { id: "ollama-local", label: "Ollama Local", defaultBaseUrl: "http://localhost:11434/api", auth: "none", modelsPath: "/tags", generation: "ollama" },
  { id: "ollama-cloud", label: "Ollama Cloud", defaultBaseUrl: "https://ollama.com/v1", auth: "api-key", modelsPath: "/models", generation: "openai-compatible" },
  { id: "claude", label: "Claude", defaultBaseUrl: "https://api.anthropic.com", auth: "api-key", modelsPath: "/v1/models", generation: "claude" },
  { id: "grok", label: "Grok", defaultBaseUrl: "https://api.x.ai/v1", auth: "api-key", modelsPath: "/models", generation: "openai-compatible" },
  { id: "custom", label: "Custom (OpenAI-compatible API)", defaultBaseUrl: "https://your-provider.example.com/v1", auth: "api-key", modelsPath: "/models", generation: "openai-compatible" },
];

export interface AISessionContext {
  shell: string;
  operatingSystem: string;
  architecture: string;
}

export interface AICommandSuggestion {
  description: string;
  command: string;
}

export interface AIProviderConfig {
  provider: AIProviderId;
  baseUrl: string;
  model: string;
  authMethod?: AIAuthMethod;
  oauthAccountId?: string;
}

export const AI_MODEL_REFRESH_TIMEOUT_MS = 15_000;
export const AI_GENERATION_TIMEOUT_MS = 60_000;
const AI_CREDENTIAL_PREFIX = "ai:credential:";
const OPENAI_OAUTH_SECRET = "ai:oauth:openai";

/** Ensures a provider or vault failure cannot leave a settings control pending forever. */
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

export function providerDefinition(id: AIProviderId): AIProviderDefinition {
  return AI_PROVIDERS.find((provider) => provider.id === id) ?? AI_PROVIDERS[0];
}

/** Reading a vault secret can require the app vault key, so entry should only auto-refresh credential-free providers. */
export function shouldAutoRefreshModelsOnSettingsEntry(provider: AIProviderId, authMethod: AIAuthMethod): boolean {
  return providerDefinition(provider).auth === "none" && authMethod === "none";
}

export async function getAICredential(provider: AIProviderId): Promise<string | null> {
  return getSecret(`${AI_CREDENTIAL_PREFIX}${provider}`);
}

export async function setAICredential(provider: AIProviderId, value: string): Promise<void> {
  const key = `${AI_CREDENTIAL_PREFIX}${provider}`;
  if (value.trim()) await storeSecret(key, value);
  else await deleteSecret(key);
}

export async function deleteAICredential(provider: AIProviderId): Promise<void> {
  await deleteSecret(`${AI_CREDENTIAL_PREFIX}${provider}`);
}

export interface OpenAIOAuthProfile {
  email?: string;
  subject: string;
  client_id: string;
  scopes: string[];
  expires_at: number;
}

export interface OpenAIOAuthRecord extends OpenAIOAuthProfile {
  ext_agent_host_id: string;
  id_token: string;
  access_token: string;
  refresh_token?: string;
  token_type: string;
}

interface OpenAIOAuthStartResult {
  profile: OpenAIOAuthProfile;
  record: OpenAIOAuthRecord;
}

interface OpenAIOAuthTokenResult {
  access_token: string;
  record: OpenAIOAuthRecord;
}

function parseOAuthRecord(value: string | null): OpenAIOAuthRecord | null {
  if (!value) return null;
  try {
    const record = JSON.parse(value);
    if (!record || typeof record !== "object"
      || !["subject", "client_id", "ext_agent_host_id", "id_token", "access_token"].every(key => typeof record[key] === "string" && record[key].trim())
      || record.client_id === "dynamic_agent_client" || record.token_type?.toLowerCase() !== "bearer"
      || !Array.isArray(record.scopes) || !record.scopes.every((scope: unknown) => typeof scope === "string")
      || !record.scopes.includes("chatgpt.tokens.use.direct") || !Number.isFinite(record.expires_at)
      || (record.refresh_token != null && typeof record.refresh_token !== "string")) return null;
    return record;
  } catch { return null; }
}

function oauthProfile(record: OpenAIOAuthRecord): OpenAIOAuthProfile {
  return { email: record.email, subject: record.subject, client_id: record.client_id, scopes: record.scopes, expires_at: record.expires_at };
}

/** Web Locks coordinate the vault read/refresh/write across the app's webviews.
 * Never fall back to an instance-local queue: two windows could reuse a rotating token. */
async function withOAuthSession<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!globalThis.navigator?.locks) throw new Error("ChatGPT session coordination is unavailable. Restart RoMix and try again.");
  return navigator.locks.request("romix-openai-oauth-session", { mode: "exclusive", signal }, action);
}

export interface OpenAIAccount {
  client_id: string;
  subject?: string | null;
  email?: string | null;
  has_session?: boolean | null;
  session_version?: number;
}

export interface OpenAIAccounts {
  accounts: OpenAIAccount[];
  active_client_id: string | null;
}

function parseAccounts(value: OpenAIAccounts): OpenAIAccounts {
  if (!value || !Array.isArray(value.accounts) || !value.accounts.every(account => account && typeof account.client_id === "string" && account.client_id.trim())) {
    throw new Error("ChatGPT account support requires restarting RoMix. Please restart and try again.");
  }
  return {
    active_client_id: typeof value.active_client_id === "string" ? value.active_client_id : null,
    accounts: value.accounts.map(({ client_id, subject, email, has_session, session_version }) => ({ client_id, subject, email, has_session, session_version })),
  };
}

/** Public metadata only; safe on Settings entry. */
export async function getOpenAIAccounts(): Promise<OpenAIAccounts> {
  return parseAccounts(await invoke<OpenAIAccounts>("openai_oauth_accounts"));
}

async function updateAccount(clientId: string | null, hasSession: boolean | null, activate: boolean, registration?: OpenAIAccount): Promise<OpenAIAccounts> {
  return parseAccounts(await invoke<OpenAIAccounts>("openai_oauth_update_account", { clientId, hasSession, activate, registration: registration ?? null }));
}

const accountSecretKey = (clientId: string) => `${OPENAI_OAUTH_SECRET}:${clientId}`;
const registrationForRecord = (record: OpenAIOAuthRecord): OpenAIAccount => ({ client_id: record.client_id, subject: record.subject, email: record.email });

/** Only explicit credential actions call this. Copy first, then retire the old
 * key, preserving any newer per-account token created by an earlier attempt. */
async function migrateLegacyOAuth(): Promise<void> {
  const legacy = await getSecret(OPENAI_OAUTH_SECRET);
  const record = parseOAuthRecord(legacy);
  if (!record) return;
  const key = accountSecretKey(record.client_id);
  const current = await getSecret(key);
  const saved = current ? parseOAuthRecord(current) : record;
  if (!saved || saved.client_id !== record.client_id || saved.subject !== record.subject) throw new Error("Stored ChatGPT registration does not match its credentials.");
  if (!current) await storeSecret(key, JSON.stringify(record));
  const accounts = await getOpenAIAccounts();
  await updateAccount(record.client_id, true, !accounts.active_client_id, registrationForRecord(saved));
  await deleteSecret(OPENAI_OAUTH_SECRET);
}

async function resolveAccount(clientId?: string): Promise<{ accounts: OpenAIAccounts; account: OpenAIAccount | null }> {
  const accounts = await getOpenAIAccounts();
  const selected = clientId || accounts.active_client_id;
  const account = accounts.accounts.find(item => item.client_id === selected) ?? null;
  if (selected && !account) throw new Error("The selected ChatGPT account is unavailable. Choose an account in Settings.");
  return { accounts, account };
}

export async function selectOpenAIAccount(clientId: string): Promise<OpenAIAccounts> {
  return withOAuthSession(() => updateAccount(clientId, null, true));
}

export async function startOpenAIOAuth(signal?: AbortSignal, options: { clientId?: string; newAccount?: boolean } = {}): Promise<OpenAIOAuthProfile> {
  const cancelled = () => { if (signal?.aborted) throw new Error("ChatGPT sign-in was cancelled."); };
  const attemptId = crypto.randomUUID();
  const cancel = () => { void invoke("openai_oauth_cancel", { attemptId }).catch(() => {}); };
  try {
    const prepared = await withOAuthSession(async () => {
      cancelled();
      await migrateLegacyOAuth();
      const { accounts, account } = await resolveAccount(options.newAccount ? undefined : options.clientId);
      const clientId = options.newAccount ? null : account?.client_id ?? null;
      const existingRecord = clientId ? await getSecret(accountSecretKey(clientId)) : null;
      cancelled();
      return { accounts, account, clientId, existingRecord };
    }, signal);
    cancelled();
    signal?.addEventListener("abort", cancel, { once: true });
    // Browser authorization must not hold the vault lock needed by active sessions.
    const { clientId, existingRecord, account } = prepared;
    const result = await invoke<OpenAIOAuthStartResult>("openai_oauth_start", { existingRecord, attemptId, clientId, newAccount: options.newAccount === true });
    cancelled();
    const record = parseOAuthRecord(JSON.stringify(result?.record));
    if (!record) throw new Error("ChatGPT sign-in returned invalid or outdated app data. Restart RoMix and try again.");
    if (clientId && (record.client_id !== clientId || (account?.subject && record.subject !== account.subject))) throw new Error("ChatGPT returned a different account registration. The saved session was not changed.");
    return await withOAuthSession(async () => {
      cancelled();
      const snapshot = await getOpenAIAccounts();
      const current = snapshot.accounts.find(item => item.client_id === record.client_id);
      const original = prepared.accounts.accounts.find(item => item.client_id === record.client_id);
      if ((current?.session_version ?? 0) !== (original?.session_version ?? 0)) throw new Error("This ChatGPT session was signed out during authorization. Please sign in again.");
      const key = accountSecretKey(record.client_id);
      const previous = await getSecret(key);
      cancelled();
      await storeSecret(key, JSON.stringify(record));
      let activated = false;
      try {
        cancelled();
        await updateAccount(record.client_id, true, true, registrationForRecord(record));
        activated = true;
        cancelled();
      } catch (error) {
        if (previous) await storeSecret(key, previous); else await deleteSecret(key);
        if (activated) {
          await updateAccount(record.client_id, current?.has_session ?? false, false);
          await updateAccount(snapshot.active_client_id, null, true);
        }
        throw error;
      }
      return oauthProfile(record);
    }, signal);
  } catch (error) { cancelled(); throw error; }
  finally { signal?.removeEventListener("abort", cancel); }
}

export async function getOpenAIOAuthProfile(clientId?: string): Promise<OpenAIOAuthProfile | null> {
  return withOAuthSession(async () => {
    await migrateLegacyOAuth();
    const { account } = await resolveAccount(clientId);
    const record = account ? parseOAuthRecord(await getSecret(accountSecretKey(account.client_id))) : null;
    if (record && record.client_id !== account?.client_id) throw new Error("Stored ChatGPT registration does not match its credentials.");
    return record ? oauthProfile(record) : null;
  });
}

export async function deleteOpenAIOAuth(clientId?: string): Promise<{ revoked: boolean }> {
  return withOAuthSession(async () => {
    await migrateLegacyOAuth();
    const { account } = await resolveAccount(clientId);
    const key = account ? accountSecretKey(account.client_id) : OPENAI_OAUTH_SECRET;
    const record = await getSecret(key);
    let revoked = !record;
    if (record) {
      revoked = (await withTimeout(invoke<{ revoked: boolean }>("openai_oauth_revoke", { record }), 12_000, "ChatGPT sign-out timed out.")).revoked === true;
    }
    if (account) await updateAccount(account.client_id, false, false);
    await deleteSecret(key);
    return { revoked };
  });
}

export async function getAIAuthCredential(provider: AIProviderId, authMethod: AIAuthMethod, clientId?: string): Promise<string | null> {
  if (authMethod === "none") return null;
  if (authMethod === "oauth") {
    if (provider !== "openai") throw new Error("ChatGPT authentication can only be used with OpenAI.");
    return withOAuthSession(async () => {
      await migrateLegacyOAuth();
      const { account } = await resolveAccount(clientId);
      if (!account) return null;
      const key = accountSecretKey(account.client_id);
      const stored = await getSecret(key);
      if (!stored) { if (account.has_session !== false) await updateAccount(account.client_id, false, false); return null; }
      const previous = parseOAuthRecord(stored);
      if (!previous || previous.client_id !== account.client_id || (account.subject && previous.subject !== account.subject)) throw new Error("Stored ChatGPT session data is invalid. Sign out and try again.");
      const result = await invoke<OpenAIOAuthTokenResult>("openai_oauth_access_token", { record: stored });
      const record = parseOAuthRecord(JSON.stringify(result?.record));
      if (!record || record.access_token !== result.access_token) throw new Error("ChatGPT returned invalid session data. Please sign in again.");
      if (record.client_id !== previous.client_id || record.subject !== previous.subject || record.ext_agent_host_id !== previous.ext_agent_host_id) throw new Error("ChatGPT returned a different account registration. The saved session was not changed.");
      await storeSecret(key, JSON.stringify(record));
      if (account.has_session !== true) await updateAccount(account.client_id, true, false);
      return record.access_token;
    });
  }
  return getAICredential(provider);
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

function assertOAuthBaseUrl(config: AIProviderConfig): void {
  if (config.authMethod === "oauth" && (config.provider !== "openai" || config.baseUrl.replace(/\/+$/, "") !== providerDefinition("openai").defaultBaseUrl)) {
    throw new Error("ChatGPT plan authentication can only use the official OpenAI API URL.");
  }
}

/** Validate saved configuration without touching credentials or the provider. */
export function getAIConfigurationError(config: AIProviderConfig, requireModel = true): string | null {
  const provider = AI_PROVIDERS.find(item => item.id === config.provider);
  if (!provider) return "Choose a valid AI provider in Settings.";
  try { assertOAuthBaseUrl(config); } catch (error) { return (error as Error).message; }
  const auth = config.authMethod ?? provider.auth;
  if (auth !== provider.auth && !(provider.supportsOAuth && auth === "oauth")) return "Choose a valid authentication method in AI Settings.";
  try {
    const url = new URL(config.baseUrl);
    if (!["http:", "https:"].includes(url.protocol)) return "Enter an HTTP or HTTPS provider URL in AI Settings.";
  } catch { return "Enter a valid provider URL in AI Settings."; }
  if (requireModel && (typeof config.model !== "string" || !config.model.trim())) return "Choose a model in Settings before generating commands.";
  return null;
}

function providerError(body: unknown, fallback: string, response?: Response): string {
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined;
  const root = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const error = root.error && typeof root.error === "object" ? root.error as Record<string, unknown> : root;
  const detail = Array.isArray(root.detail) ? root.detail.map(item => item && typeof item === "object" ? text(item.msg) : text(item)).filter(Boolean).join("; ") : text(root.detail);
  let message = text(root.error) ?? text(error.message) ?? text(error.error_description) ?? detail ?? text(body) ?? fallback;
  if (/^\s*(?:<!doctype html|<html)/i.test(message)) message = "Provider returned an HTML error page.";
  const diagnostics = [
    response && !response.ok ? `HTTP ${response.status}` : null,
    text(error.code) ? `code: ${error.code}` : null,
    text(error.param) ? `parameter: ${error.param}` : null,
    response?.headers.get("x-request-id") ? `request: ${response.headers.get("x-request-id")}` : null,
  ].filter(Boolean);
  return `${message.slice(0, 2048)}${diagnostics.length ? ` (${diagnostics.join("; ")})` : ""}`;
}

function headers(provider: AIProviderDefinition, credential: string | null): Record<string, string> {
  const result: Record<string, string> = { Accept: "application/json" };
  if (!credential) return result;
  if (provider.generation === "claude") {
    result["x-api-key"] = credential;
    result["anthropic-version"] = "2023-06-01";
  }
  else result.Authorization = `Bearer ${credential}`;
  return result;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  let body: unknown;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    throw new Error(providerError(body, "Provider returned no readable error details.", response));
  }
  return body;
}

/** Completion is proved by the response body, not its Content-Type alone.
 * Never expose deltas or an incomplete Responses object as suggestions. */
async function readCompletedOpenAIResponse(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) await readJson(response);
  const text = (await response.text()).replace(/^\uFEFF/, "").trimStart();
  const mediaType = response.headers.get("content-type") || "missing";
  const metadata = `HTTP ${response.status}; content-type: ${mediaType}`;
  let json: unknown;
  try { json = JSON.parse(text); } catch { /* SSE is parsed below. */ }
  if (json && typeof json === "object") {
    const envelope = json as Record<string, unknown>;
    const body = envelope.response && typeof envelope.response === "object" ? envelope.response as Record<string, unknown> : envelope;
    if ((!envelope.type || envelope.type === "response.completed") && body.status === "completed" && Array.isArray(body.output) && !body.error && !body.incomplete_details) return body;
    const fallback = body.status === "completed" ? "ChatGPT returned an invalid completed response (expected an output list without errors)."
      : `ChatGPT response was not completed (status: ${typeof body.status === "string" ? body.status : "absent"}).`;
    throw new Error(`${providerError(body, fallback, response)} [${metadata}; format: JSON]`);
  }
  if (!/^(?:event:|data:|id:|retry:|:)/.test(text)) {
    const kind = /^</.test(text) ? "HTML" : text.trim() ? "plain text" : "empty body";
    const requestId = response.headers.get("x-request-id");
    throw new Error(`ChatGPT returned an unexpected response (${metadata}; format: ${kind}${requestId ? `; request: ${requestId}` : ""}).`);
  }
  let completed: Record<string, unknown> | null = null;
  const parts = new Map<string, { output: number; content: number; text: string; sealed: boolean }>();
  let refusal = "";
  const index = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
  const writePart = (event: Record<string, unknown>, value: unknown, append = false) => {
    if (typeof value !== "string") return;
    const output = index(event.output_index), content = index(event.content_index);
    const key = `${output}:${content}`;
    const previous = parts.get(key);
    if (append && previous?.sealed) throw new Error("ChatGPT sent text after its completed content part.");
    if (!append && !value.trim() && previous?.text.trim()) {
      parts.set(key, { ...previous, sealed: true });
      return;
    }
    parts.set(key, { output, content, text: append ? (previous?.text ?? "") + value : value, sealed: !append });
  };
  const writeItem = (item: unknown, output: number) => {
    if (!item || typeof item !== "object" || !("content" in item) || !Array.isArray(item.content)) return;
    item.content.forEach((part, content) => {
      if (part?.type === "output_text") writePart({ output_index: output, content_index: content }, part.text);
    });
  };
  for (const frame of text.split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") continue;
    let event: Record<string, unknown>;
    try { event = JSON.parse(data); } catch { throw new Error("ChatGPT returned an invalid stream event."); }
    if (!event || typeof event !== "object") throw new Error("ChatGPT returned an invalid stream event.");
    if (event.type === "response.failed" || event.type === "response.incomplete" || event.type === "error") {
      throw new Error(providerError(event.response ?? event, "ChatGPT could not complete this request.", response));
    }
    if (event.type === "response.output_text.delta") writePart(event, event.delta, true);
    if (event.type === "response.output_text.done") writePart(event, event.text);
    if (event.type === "response.content_part.done") {
      const part = event.part as Record<string, unknown> | undefined;
      if (part?.type === "output_text") writePart(event, part.text);
    }
    if (event.type === "response.output_item.done") writeItem(event.item, index(event.output_index));
    if (event.type === "response.refusal.delta" && typeof event.delta === "string") refusal += event.delta;
    if (event.type === "response.refusal.done" && typeof event.refusal === "string") refusal = event.refusal;
    if (event.type === "response.completed") {
      const result = event.response as Record<string, unknown> | undefined;
      if (!result || result.status !== "completed" || result.error || result.incomplete_details) {
        throw new Error(providerError(result, "ChatGPT did not complete this request.", response));
      }
      if (Array.isArray(result.output)) result.output.forEach(writeItem);
      completed = result;
    }
  }
  if (!completed) throw new Error("ChatGPT stream ended before the response completed. Try again.");
  return {
    ...completed,
    output_text: [...parts.values()].sort((a, b) => a.output - b.output || a.content - b.content).map(part => part.text).join(""),
    _romix_refusal: refusal,
  };
}

export interface AIModelOption {
  id: string;
  label: string;
}

function modelOptions(body: unknown, oauth: boolean): AIModelOption[] {
  if (!body || typeof body !== "object") throw new Error("Provider returned an invalid model catalog");
  const data = (body as { data?: unknown }).data;
  const models = (body as { models?: unknown }).models;
  const list = Array.isArray(data) ? data : Array.isArray(models) ? models : null;
  if (!list) throw new Error("Provider returned an invalid model catalog");
  return list.flatMap((value) => {
    const item = typeof value === "string" ? { id: value } : value;
    if (!item || typeof item !== "object" || (oauth && item.visibility !== "list")) return [];
    const id = oauth ? item.slug : item.id ?? item.name ?? item.slug;
    if (typeof id !== "string" || !id.trim()) return [];
    return [{ id, label: typeof item.display_name === "string" && item.display_name.trim() ? item.display_name : id }];
  });
}

export async function discoverAIModels(config: AIProviderConfig, credential: string | null): Promise<AIModelOption[]> {
  const configurationError = getAIConfigurationError(config, false);
  if (configurationError) throw new Error(configurationError);
  const provider = providerDefinition(config.provider);
  assertOAuthBaseUrl(config);
  const oauth = config.authMethod === "oauth";
  const url = new URL(joinUrl(config.baseUrl, provider.modelsPath));
  const models = new Map<string, AIModelOption>();
  const cursors = new Set<string>();
  for (;;) {
    const response = await appFetch(url.toString(), { headers: headers(provider, credential), connectTimeout: 15_000 });
    const body = await readJson(response);
    for (const model of modelOptions(body, oauth)) if (!models.has(model.id)) models.set(model.id, model);
    if (provider.generation !== "claude" || !(body as { has_more?: unknown }).has_more) break;
    const cursor = (body as { last_id?: unknown }).last_id;
    if (typeof cursor !== "string" || !cursor || cursors.has(cursor)) throw new Error("Provider returned an invalid model page cursor");
    cursors.add(cursor);
    url.searchParams.set("after_id", cursor);
  }
  const result = [...models.values()];
  return oauth ? result : result.sort((a, b) => a.label.localeCompare(b.label));
}

export function buildAIPrompt(requirement: string, context: AISessionContext): string {
  return [
    "Return ONLY valid JSON in this exact shape: {\"commands\":[{\"description\":\"...\",\"command\":\"...\"}]}.",
    "Generate one or more safe shell commands for the user's request. Do not execute them.",
    `Session context: shell=${context.shell}; operating_system=${context.operatingSystem}; architecture=${context.architecture}.`,
    `User request: ${requirement.trim()}`,
  ].join("\n");
}

function parseSuggestionBody(value: unknown): AICommandSuggestion[] {
  const body = typeof value === "string" ? JSON.parse(value) : value;
  const commands = body && typeof body === "object" && Array.isArray((body as { commands?: unknown }).commands)
    ? (body as { commands: unknown[] }).commands
    : null;
  if (!commands) throw new Error("Provider returned an invalid command list");
  const result = commands.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Provider returned an invalid command suggestion");
    const description = (item as { description?: unknown }).description;
    const command = (item as { command?: unknown }).command;
    if (typeof description !== "string" || !description.trim() || typeof command !== "string" || !command.trim()) {
      throw new Error("Provider returned an invalid command suggestion");
    }
    const normalized = command.replace(/\r\n?/g, "\n").trim();
    if (sanitizePasteText(normalized) !== normalized) {
      throw new Error("Provider returned a command containing terminal control or hidden formatting characters");
    }
    return { description: description.trim(), command: normalized };
  });
  if (result.length === 0) throw new Error("Provider returned no command suggestions");
  return result;
}

export function parseAICommandSuggestions(value: unknown): AICommandSuggestion[] {
  return parseSuggestionBody(value);
}

export async function generateAICommands(config: AIProviderConfig, credential: string | null, prompt: string): Promise<AICommandSuggestion[]> {
  const configurationError = getAIConfigurationError(config);
  if (configurationError) throw new Error(configurationError);
  const model = config.model.trim();
  const provider = providerDefinition(config.provider);
  assertOAuthBaseUrl(config);
  const requestHeaders: Record<string, string> = { ...headers(provider, credential), "Content-Type": "application/json" };
  let url: string;
  let body: Record<string, unknown>;
  if (provider.generation === "claude") {
    url = joinUrl(config.baseUrl, "/v1/messages");
    requestHeaders["anthropic-version"] = "2023-06-01";
    body = { model, max_tokens: 1200, messages: [{ role: "user", content: prompt }] };
  } else if (provider.generation === "ollama") {
    url = joinUrl(config.baseUrl, "/chat");
    body = { model, stream: false, format: "json", messages: [{ role: "user", content: prompt }] };
  } else if (provider.id === "openai" && config.authMethod === "oauth") {
    url = joinUrl(config.baseUrl, "/responses");
    requestHeaders.Accept = "text/event-stream";
    body = { model, input: [{ role: "user", content: prompt }], store: false, stream: true };
  } else {
    url = joinUrl(config.baseUrl, "/chat/completions");
    body = { model, messages: [{ role: "user", content: prompt }] };
  }
  const response = await appFetch(url, { method: "POST", headers: requestHeaders, body: JSON.stringify(body), connectTimeout: 45_000 });
  const payload = await (provider.id === "openai" && config.authMethod === "oauth"
    ? readCompletedOpenAIResponse(response)
    : readJson(response)).catch((error: unknown) => {
      throw new Error(`${provider.label} (${model}): ${error instanceof Error ? error.message : String(error)}`);
    }) as Record<string, unknown>;
  if (!payload || typeof payload !== "object") throw new Error("Provider returned an invalid response");
  const choice = Array.isArray(payload.choices) ? payload.choices[0] : undefined;
  const stopReason = provider.generation === "claude" ? payload.stop_reason
    : provider.generation === "ollama" ? payload.done_reason : choice?.finish_reason;
  if ((provider.generation === "ollama" && payload.done === false)
    || (stopReason != null && !["stop", "end_turn", "stop_sequence"].includes(String(stopReason)))) {
    throw new Error(`Provider returned an incomplete response${stopReason ? ` (${stopReason})` : ""}. Try again.`);
  }
  const openAIContent = (Array.isArray(payload.output) ? payload.output : [])
    .flatMap(item => Array.isArray(item?.content) ? item.content : []);
  const refusal = typeof payload._romix_refusal === "string" && payload._romix_refusal
    || openAIContent.filter(part => part?.type === "refusal" && typeof part.refusal === "string").map(part => part.refusal).join(" ")
    || (typeof choice?.message?.refusal === "string" ? choice.message.refusal : "");
  if (refusal) throw new Error(`${provider.label} (${model}): Provider refused the request: ${refusal.slice(0, 2048)}`);
  const content = provider.id === "openai" && config.authMethod === "oauth"
    ? (typeof payload.output_text === "string" && payload.output_text ? payload.output_text : (Array.isArray(payload.output) ? payload.output : [])
      .flatMap((item) => Array.isArray(item?.content) ? item.content : [])
      .filter((item) => item?.type === "output_text" && typeof item.text === "string")
      .map((item) => item.text).join(""))
    : provider.generation === "claude"
    ? (Array.isArray(payload.content) ? payload.content : [])
      .filter((item) => item?.type === "text" && typeof item.text === "string")
      .map((item) => item.text).join("")
    : provider.generation === "ollama"
      ? ((payload.message as { content?: unknown } | undefined)?.content)
      : choice?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    const outputTypes = (Array.isArray(payload.output) ? payload.output : []).map(item => typeof item?.type === "string" ? item.type : "unknown").join(", ") || "none";
    const requestId = response.headers.get("x-request-id");
    throw new Error(`${provider.label} (${model}): Provider completed without text output (output types: ${outputTypes}${requestId ? `; request: ${requestId}` : ""}).`);
  }
  return parseSuggestionBody(content);
}
