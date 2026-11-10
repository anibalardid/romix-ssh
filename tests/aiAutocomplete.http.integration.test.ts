// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

// Keep the real service, Request serialization, response parsing, and HTTP wire.
// Only Tauri IPC is adapted to Node fetch. Rust's matching HTTP probe is separate.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: {
    url: string; method: string; headers: { name: string; value: string }[]; body: string | null;
  }) => {
    if (command !== "http_request") throw new Error(`Unexpected IPC: ${command}`);
    const url = new URL(args.url);
    if (url.origin !== "https://api.openai.com") throw new Error("Integration traffic must target the local OpenAI fixture");
    const response = await fetch(`${process.env.ROMIX_AI_MOCK_URL}${url.pathname}${url.search}`, {
      method: args.method,
      headers: args.headers.map(({ name, value }) => [name, value]),
      body: args.body,
    });
    return {
      status: response.status, status_text: response.statusText,
      headers: [...response.headers].map(([name, value]) => ({ name, value })),
      body: await response.text(),
    };
  },
}));
vi.mock("@/services/vault", () => ({ getSecret: vi.fn(), storeSecret: vi.fn(), deleteSecret: vi.fn() }));

import { buildAIPrompt, discoverAIModels, generateAICommands } from "@/services/aiAutocomplete";
import { appFetch } from "@/services/http";

describe.skipIf(!process.env.ROMIX_AI_MOCK_URL)("AI autocomplete over real HTTP", () => {
  const config = { provider: "openai", authMethod: "oauth", baseUrl: "https://api.openai.com/v1", model: "test-completed" } as const;
  const prompt = buildAIPrompt("list services", { shell: "bash", operatingSystem: "Ubuntu", architecture: "x86_64" });

  it.each(["test-completed", "test-mislabelled", "test-json-completed", "test-delta-only", "test-text-done", "test-empty-final-text"])("requires explicit completion across response formats: %s", async model => {
    expect(await generateAICommands({ ...config, model }, "test-token", prompt))
      .toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });

  it.each([
    ["test-json-error", /Synthetic admission rejection.*HTTP 200.*application\/json/s],
    ["test-json-incomplete", /not completed.*incomplete/s],
    ["test-html", /HTTP 200.*text\/html.*HTML.*synthetic-html-request/s],
  ])("reports unexpected responses without hiding their format: %s", async (model, message) => {
    await expect(generateAICommands({ ...config, model }, "test-token", prompt)).rejects.toThrow(message);
  });

  it("reproduces the reported 400 for string input and accepts the message-list request", async () => {
    const response = await appFetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: "Bearer test-token", "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ model: "test-completed", input: prompt, stream: true, store: false }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ detail: "Input must be a list" });
    expect(await generateAICommands({ ...config, model: "gpt-5.6-luna" }, "test-token", prompt))
      .toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });

  it("discovers an account model and generates completed suggestions", async () => {
    const models = await discoverAIModels(config, "test-token");
    expect(models).toEqual([{ id: "test-completed", label: "test-completed" }]);
    expect(await generateAICommands({ ...config, model: models[0].id }, "test-token", prompt))
      .toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });

  it.each([
    ["test-truncated", /ended before.*completed/i],
    ["test-failed", /Plan usage limit reached after output/],
    ["test-incomplete", /could not complete/i],
    ["test-rate-limited", /Plan usage limit reached/],
  ])("rejects %s instead of presenting its valid JSON delta", async (model, message) => {
    await expect(generateAICommands({ ...config, model }, "test-token", prompt)).rejects.toThrow(message);
  });

  it("reports authentication errors without losing the provider's message", async () => {
    await expect(generateAICommands(config, "invalid-test-token", prompt)).rejects.toThrow("Invalid test token");
  });

  it.each([
    ["test-invalid-model", /Selected model is unavailable.*HTTP 400.*synthetic-model-request/s],
    ["test-unsupported-capability", /Selected capability is unsupported.*HTTP 400.*subscription_sharing_unsupported_capability.*parameter: model.*synthetic-capability-request/s],
  ])("preserves the actual 400 rejection over HTTP: %s", async (model, message) => {
    await expect(generateAICommands({ ...config, model }, "test-token", prompt)).rejects.toThrow(message);
  });

  it("uses the same chat completion contract for Custom", async () => {
    await expect(generateAICommands({ ...config, provider: "custom", authMethod: "api-key" }, "test-token", prompt))
      .resolves.toEqual([{ description: "List services", command: "systemctl list-units" }]);
  });
});
