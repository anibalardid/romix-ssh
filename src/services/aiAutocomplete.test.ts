import { beforeEach, describe, expect, it, vi } from "vitest";

const vault = vi.hoisted(() => ({
  getSecret: vi.fn(async () => null as string | null),
  storeSecret: vi.fn(async () => {}),
  deleteSecret: vi.fn(async () => {}),
}));
const http = vi.hoisted(() => ({ appFetch: vi.fn() }));

vi.mock("@/services/vault", () => vault);
vi.mock("@/services/http", () => http);

import { AI_PROVIDERS, buildAIPrompt, discoverAIModels, generateAICommands, getAICredential, parseAICommandSuggestions, providerDefinition, setAICredential, shouldAutoRefreshModelsOnSettingsEntry, withTimeout } from "./aiAutocomplete";

beforeEach(() => {
  vi.clearAllMocks();
  http.appFetch.mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "gemma4:31b" }] }), { status: 200 }));
});

describe("AI Autocomplete provider contract", () => {
  it("exposes the initial providers and OpenAI-compatible Custom label", () => {
    expect(AI_PROVIDERS.map((provider) => provider.id)).toEqual([
      "openai", "ollama-local", "ollama-cloud", "claude", "grok", "custom",
    ]);
    expect(providerDefinition("custom").label).toContain("OpenAI-compatible API");
    expect(providerDefinition("openai").supportsOAuth).toBe(true);
  });

  it("builds a privacy-limited prompt context", () => {
    const context = { shell: "bash", operatingSystem: "Ubuntu", architecture: "x86_64", username: "private-user", hostname: "private-host", cwd: "/private/path", environment: { TOKEN: "private-env" }, fileContents: "private-file" };
    const prompt = buildAIPrompt("list running services", context);
    expect(prompt).toContain("shell=bash");
    expect(prompt).toContain("operating_system=Ubuntu");
    expect(prompt).toContain("architecture=x86_64");
    expect(prompt).not.toContain("hostname");
    expect(prompt).not.toContain("username");
    expect(prompt).not.toContain("private");
  });

  it("does not read vault credentials just by entering Settings", () => {
    expect(shouldAutoRefreshModelsOnSettingsEntry("openai", "api-key")).toBe(false);
    expect(shouldAutoRefreshModelsOnSettingsEntry("openai", "oauth")).toBe(false);
    expect(shouldAutoRefreshModelsOnSettingsEntry("ollama-cloud", "api-key")).toBe(false);
    expect(shouldAutoRefreshModelsOnSettingsEntry("ollama-local", "none")).toBe(true);
  });

  it("stores AI API keys in the encrypted vault namespace", async () => {
    await setAICredential("ollama-cloud", "secret");
    expect(vault.storeSecret).toHaveBeenCalledWith("ai:credential:ollama-cloud", "secret");

    await getAICredential("ollama-cloud");
    expect(vault.getSecret).toHaveBeenCalledWith("ai:credential:ollama-cloud");
  });

  it("uses Ollama Cloud's OpenAI-compatible models endpoint", async () => {
    await expect(discoverAIModels({
      provider: "ollama-cloud",
      authMethod: "api-key",
      baseUrl: "https://ollama.com/v1",
      model: "",
    }, "secret")).resolves.toEqual([{ id: "gemma4:31b", label: "gemma4:31b" }]);
    expect(http.appFetch).toHaveBeenCalledWith(
      "https://ollama.com/v1/models",
      expect.objectContaining({ headers: { Accept: "application/json", Authorization: "Bearer secret" } }),
    );
  });

  it("reads the ChatGPT plan model catalog shape", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({
      models: [
        { slug: "gpt-5-codex", display_name: "GPT-5 Codex", visibility: "list" },
        { slug: "hidden-model", display_name: "Hidden", visibility: "hidden" },
      ],
    }), { status: 200 }));
    await expect(discoverAIModels({
      provider: "openai",
      authMethod: "oauth",
      baseUrl: "https://api.openai.com/v1",
      model: "",
    }, "oauth-token")).resolves.toEqual([{ id: "gpt-5-codex", label: "GPT-5 Codex" }]);
  });

  it("preserves ChatGPT model order and human-readable labels", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ models: [
      { slug: "z-model", display_name: "Recommended model", visibility: "list" },
      { slug: "a-model", display_name: "Smaller model", visibility: "list" },
      { slug: "internal-model", visibility: "hidden" },
    ] })));
    await expect(discoverAIModels({ provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", model: "" }, "test-token"))
      .resolves.toEqual([{ id: "z-model", label: "Recommended model" }, { id: "a-model", label: "Smaller model" }]);
  });

  it("loads every Claude model page using the provider cursor", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "claude-first", display_name: "First" }], has_more: true, last_id: "claude-first" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "claude-second", display_name: "Second" }], has_more: false })));
    await expect(discoverAIModels({ provider: "claude", authMethod: "api-key", baseUrl: "https://api.anthropic.com", model: "" }, "test-key"))
      .resolves.toEqual([{ id: "claude-first", label: "First" }, { id: "claude-second", label: "Second" }]);
    expect(http.appFetch.mock.calls[1][0]).toBe("https://api.anthropic.com/v1/models?after_id=claude-first");
  });

  it("strictly parses command suggestions", () => {
    expect(parseAICommandSuggestions({ commands: [{ description: "List services", command: "systemctl list-units" }] })).toEqual([
      { description: "List services", command: "systemctl list-units" },
    ]);
    expect(() => parseAICommandSuggestions({ commands: [{ description: "missing command" }] })).toThrow();
    expect(() => parseAICommandSuggestions({ commands: [] })).toThrow();
  });

  it.each(["echo safe\x1b[201~\x15echo hidden", "r\u200bm file", "echo \u202ehidden"])("rejects command bytes that would change during terminal sanitization", command => {
    expect(() => parseAICommandSuggestions({ commands: [{ description: "Synthetic command", command }] })).toThrow(/control|format/i);
  });

  it("preserves multiline suggestions with normalized line endings for protected paste", () => {
    expect(parseAICommandSuggestions({ commands: [{ description: "Two lines", command: "echo first\r\necho second" }] }))
      .toEqual([{ description: "Two lines", command: "echo first\necho second" }]);
  });

  it("turns a pending provider request into a visible timeout error", async () => {
    await expect(withTimeout(new Promise<string>(() => {}), 1, "Model refresh timed out")).rejects.toThrow("Model refresh timed out");
  });
});

describe("completed provider generation", () => {
  const content = JSON.stringify({ commands: [{ description: "List services", command: "systemctl list-units" }] });

  it("collects Claude text blocks after a thinking block", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ stop_reason: "end_turn", content: [
      { type: "thinking", thinking: "internal" },
      { type: "text", text: content.slice(0, 30) }, { type: "text", text: content.slice(30) },
    ] })));
    await expect(generateAICommands({ provider: "claude", baseUrl: "https://api.anthropic.com", model: "test" }, "test-key", "JSON commands"))
      .resolves.toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });

  it.each([
    ["claude", { stop_reason: "max_tokens", content: [{ type: "text", text: content }] }],
    ["ollama-local", { done: false, message: { content } }],
    ["custom", { choices: [{ finish_reason: "length", message: { content } }] }],
  ] as const)("rejects explicitly incomplete output from %s", async (provider, body) => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify(body)));
    await expect(generateAICommands({ provider, baseUrl: providerDefinition(provider).defaultBaseUrl, model: "test" }, "test-key", "JSON commands")).rejects.toThrow(/incomplete/i);
  });

  it("does not require an optional sampling parameter on compatible reasoning models", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }] })));
    await generateAICommands({ provider: "custom", baseUrl: "https://test.example/v1", model: "reasoning-model" }, "test-key", "JSON commands");
    expect(JSON.parse(http.appFetch.mock.calls[0][1].body)).not.toHaveProperty("temperature");
  });
});

describe("ChatGPT plan completed inference", () => {
  const config = { provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", model: "test-model" } as const;
  const commands = JSON.stringify({ commands: [{ description: "List services", command: "systemctl list-units" }] });
  const event = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;

  it.each([{ output: [] }, { output: [{ type: "message", content: [{ type: "output_text", text: "" }] }] }])("keeps streamed text when completion does not repeat it: %j", async ({ output }) => {
    http.appFetch.mockResolvedValueOnce(new Response(
      event("response.output_text.delta", { output_index: 0, content_index: 0, delta: commands.slice(0, 30) })
      + event("response.output_text.delta", { output_index: 0, content_index: 0, delta: commands.slice(30) })
      + event("response.completed", { response: { status: "completed", output } }),
      { headers: { "content-type": "text/event-stream" } },
    ));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });

  it("uses done snapshots once and preserves output/content index order", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(
      event("response.output_text.delta", { output_index: 1, content_index: 1, delta: commands.slice(30) })
      + event("response.output_text.delta", { output_index: 1, content_index: 0, delta: commands.slice(0, 30) })
      + event("response.output_text.done", { output_index: 1, content_index: 0, text: commands.slice(0, 30) })
      + event("response.content_part.done", { output_index: 1, content_index: 1, part: { type: "output_text", text: commands.slice(30) } })
      + event("response.completed", { response: { status: "completed", output: [{ type: "reasoning" }] } }),
      { headers: { "content-type": "text/event-stream" } },
    ));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toHaveLength(1);
  });

  it("reads the completed output-item snapshot without duplicate deltas", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(
      event("response.output_text.delta", { output_index: 0, content_index: 0, delta: commands })
      + event("response.output_item.done", { output_index: 0, item: { type: "message", content: [{ type: "output_text", text: commands }] } })
      + event("response.completed", { response: { status: "completed", output: [] } }),
      { headers: { "content-type": "text/event-stream" } },
    ));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toHaveLength(1);
  });

  it("does not release a text-done snapshot without response completion", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(event("response.output_text.done", { output_index: 0, content_index: 0, text: commands }), { headers: { "content-type": "text/event-stream" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/ended before.*completed/i);
  });

  it("retains a streamed refusal even when the final output list is empty", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(
      event("response.refusal.delta", { delta: "Synthetic refusal" })
      + event("response.refusal.done", { refusal: "Synthetic refusal reason" })
      + event("response.completed", { response: { status: "completed", output: [] } }),
      { headers: { "content-type": "text/event-stream" } },
    ));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/refused.*Synthetic refusal reason/i);
  });

  it("reports a refusal separately from missing content", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "Synthetic refusal reason" }] }] }), { headers: { "content-type": "application/json" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/refused.*Synthetic refusal reason/i);
  });

  it("identifies an empty completed response without exposing generated content", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: "completed", output: [{ type: "reasoning" }] }), { headers: { "content-type": "application/json", "x-request-id": "synthetic-empty-request" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/OpenAI.*test-model.*without text.*reasoning.*synthetic-empty-request/s);
  });

  it.each(["text/plain", "Text/Event-Stream", "application/octet-stream"])("validates completed stream bytes despite a different media type: %s", async contentType => {
    http.appFetch.mockResolvedValueOnce(new Response(event("response.completed", { response: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: commands }] }] } }), { headers: { "content-type": contentType } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });

  it("accepts an explicitly completed Responses JSON object", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ object: "response", status: "completed", error: null, output: [{ type: "message", content: [{ type: "output_text", text: commands }] }] }), { headers: { "content-type": "application/json" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toHaveLength(1);
  });

  it("reads SSE ID fields and a final complete event at EOF", async () => {
    const body = `id: synthetic-event\n${event("response.completed", { response: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: commands }] }] } }).trimEnd()}`;
    http.appFetch.mockResolvedValueOnce(new Response(body));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toHaveLength(1);
  });

  it("accepts an explicit response.completed JSON envelope", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ type: "response.completed", response: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: commands }] }] } }), { headers: { "content-type": "application/json" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toHaveLength(1);
  });

  it("shows a JSON error returned with HTTP 200 instead of hiding it as a stream error", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ detail: "Synthetic admission rejection" }), { headers: { "content-type": "application/json", "x-request-id": "synthetic-format-request" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/Synthetic admission rejection.*synthetic-format-request.*HTTP 200.*application\/json/s);
  });

  it.each(["in_progress", "incomplete", "failed"])("rejects JSON without completed status: %s", async status => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ object: "response", status, output: [{ type: "message", content: [{ type: "output_text", text: commands }] }] }), { headers: { "content-type": "application/json" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/not completed/i);
  });

  it("identifies invalid completed JSON without confusing it with an incomplete request", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ status: "completed", output: commands }), { headers: { "content-type": "application/json" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/invalid completed response.*output list.*HTTP 200/s);
  });

  it("requests streaming Responses with storage disabled and waits for completion", async () => {
    const { generateAICommands } = await import("./aiAutocomplete");
    http.appFetch.mockResolvedValueOnce(new Response(
      event("response.output_text.delta", { delta: commands }) + event("response.completed", { response: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: commands }] }] } }),
      { headers: { "content-type": "text/event-stream" } },
    ));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).resolves.toEqual([{ description: "List services", command: "systemctl list-units" }]);
    const init = http.appFetch.mock.calls[0][1];
    expect(JSON.parse(init.body)).toMatchObject({ stream: true, store: false, input: [{ role: "user", content: "Return JSON commands" }] });
  });

  it("rejects a valid JSON delta when the stream never completes", async () => {
    const { generateAICommands } = await import("./aiAutocomplete");
    http.appFetch.mockResolvedValueOnce(new Response(event("response.output_text.delta", { delta: commands }), { headers: { "content-type": "text/event-stream" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/complet/i);
  });

  it("reports an upstream failure after partial output", async () => {
    const { generateAICommands } = await import("./aiAutocomplete");
    http.appFetch.mockResolvedValueOnce(new Response(
      event("response.output_text.delta", { delta: commands }) + event("response.failed", { response: { error: { code: "subscription_sharing_usage_limit_exceeded", message: "Plan usage limit reached" } } }),
      { headers: { "content-type": "text/event-stream" } },
    ));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow("Plan usage limit reached");
  });

  it("keeps nested provider error messages readable", async () => {
    const { generateAICommands } = await import("./aiAutocomplete");
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Invalid API key" } }), { status: 401 }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow("Invalid API key");
  });

  it.each(["", " \t\n"])("rejects an unconfigured model before contacting the provider: %j", async model => {
    await expect(generateAICommands({ ...config, model }, "test-token", "Return JSON commands")).rejects.toThrow(/choose.*model.*Settings/i);
    expect(http.appFetch).not.toHaveBeenCalled();
  });

  it.each([
    { detail: "This account cannot use the selected model." },
    { message: "This account cannot use the selected model." },
    { error_description: "This account cannot use the selected model." },
    { detail: [{ msg: "This account cannot use the selected model." }] },
  ])("preserves direct-route error details: %j", async body => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 400, headers: { "x-request-id": "synthetic-request" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/This account cannot use the selected model.*HTTP 400.*synthetic-request/s);
  });

  it("includes the structured provider code, parameter and request ID", async () => {
    http.appFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: {
      message: "Unsupported input for this model", code: "subscription_sharing_unsupported_capability", param: "model",
    } }), { status: 400, headers: { "x-request-id": "synthetic-request" } }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/Unsupported input.*HTTP 400.*subscription_sharing_unsupported_capability.*model.*synthetic-request/s);
  });

  it("shows a plain-text rejection instead of replacing it with HTTP status alone", async () => {
    http.appFetch.mockResolvedValueOnce(new Response("Selected model is unavailable", { status: 400 }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/Selected model is unavailable.*HTTP 400/s);
  });

  it("states when the provider supplies no error details", async () => {
    http.appFetch.mockResolvedValueOnce(new Response("", { status: 400 }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/no readable error details.*HTTP 400/s);
  });

  it("identifies HTML error pages without dumping their markup", async () => {
    http.appFetch.mockResolvedValueOnce(new Response("<html><body>Bad request</body></html>", { status: 400 }));
    await expect(generateAICommands(config, "test-token", "Return JSON commands")).rejects.toThrow(/HTML error page.*HTTP 400/s);
  });

  it("does not send a ChatGPT token through another provider", async () => {
    const { generateAICommands } = await import("./aiAutocomplete");
    await expect(generateAICommands({ ...config, provider: "custom", baseUrl: "https://example.com/v1" }, "test-token", "Return JSON commands")).rejects.toThrow(/ChatGPT.*OpenAI/);
    expect(http.appFetch).not.toHaveBeenCalled();
  });
});
