import { describe, it, expect } from "vitest";
import { buildMcpClientSnippet } from "./clientSnippets";

const WIN_PATH = "C:\\Users\\kikik\\romix.exe";
const WIN_PATH_JSON_ESCAPED = "C:\\\\Users\\\\kikik\\\\romix.exe";

describe("buildMcpClientSnippet", () => {
  it("claude-code shell-quotes, not JSON-escapes, a Windows path", () => {
    const snippet = buildMcpClientSnippet("claude-code", WIN_PATH);
    expect(snippet).toBe(`claude mcp add romix -- "${WIN_PATH}" mcp`);
    expect(snippet).not.toContain(WIN_PATH_JSON_ESCAPED);
  });

  it("mcp-servers form uses the mcpServers key with command/args", () => {
    const snippet = buildMcpClientSnippet("mcp-servers", "/usr/bin/romix");
    const parsed = JSON.parse(snippet);
    expect(parsed).toEqual({
      mcpServers: { romix: { command: "/usr/bin/romix", args: ["mcp"] } },
    });
  });

  it("mcp-servers form JSON-escapes a Windows path's backslashes", () => {
    const snippet = buildMcpClientSnippet("mcp-servers", WIN_PATH);
    expect(snippet).toContain(WIN_PATH_JSON_ESCAPED);
    expect(JSON.parse(snippet).mcpServers.romix.command).toBe(WIN_PATH);
  });

  it("vscode form uses servers (not mcpServers) and an explicit stdio type", () => {
    const snippet = buildMcpClientSnippet("vscode", "/usr/bin/romix");
    const parsed = JSON.parse(snippet);
    expect(parsed).toEqual({
      servers: { romix: { type: "stdio", command: "/usr/bin/romix", args: ["mcp"] } },
    });
    expect(parsed.mcpServers).toBeUndefined();
  });

  it("vscode form JSON-escapes a Windows path", () => {
    const snippet = buildMcpClientSnippet("vscode", WIN_PATH);
    expect(snippet).toContain(WIN_PATH_JSON_ESCAPED);
    expect(JSON.parse(snippet).servers.romix.command).toBe(WIN_PATH);
  });

  it("opencode form puts the exe and its args in a single command array", () => {
    const snippet = buildMcpClientSnippet("opencode", "/usr/bin/romix");
    const parsed = JSON.parse(snippet);
    expect(parsed).toEqual({
      mcp: { romix: { type: "local", command: ["/usr/bin/romix", "mcp"], enabled: true } },
    });
    expect(Array.isArray(parsed.mcp.romix.command)).toBe(true);
  });

  it("opencode form JSON-escapes a Windows path inside the command array", () => {
    const snippet = buildMcpClientSnippet("opencode", WIN_PATH);
    expect(snippet).toContain(WIN_PATH_JSON_ESCAPED);
    expect(JSON.parse(snippet).mcp.romix.command[0]).toBe(WIN_PATH);
  });

  it("grok and pi agent forms use the standard mcpServers shape", () => {
    for (const client of ["grok", "pi-agent"] as const) {
      expect(JSON.parse(buildMcpClientSnippet(client, "/usr/bin/romix"))).toEqual({
        mcpServers: { romix: { command: "/usr/bin/romix", args: ["mcp"] } },
      });
    }
  });

  it("codex form uses the native TOML MCP configuration", () => {
    expect(buildMcpClientSnippet("codex", "/usr/bin/romix")).toBe(
      '[mcp_servers.romix]\ncommand = "/usr/bin/romix"\nargs = ["mcp"]',
    );
  });
});
