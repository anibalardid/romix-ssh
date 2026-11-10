import { describe, it, expect } from "vitest";
import { buildMcpRegisterCommand, buildAddMcpCommand } from "./registerCommand";

describe("buildMcpRegisterCommand", () => {
  it("double-quotes a spaced Windows path", () => {
    expect(buildMcpRegisterCommand("C:\\Program Files\\RoMix\\romix.exe")).toBe(
      'claude mcp add romix -- "C:\\Program Files\\RoMix\\romix.exe" mcp',
    );
  });

  it("single-quotes a spaced unix path", () => {
    expect(buildMcpRegisterCommand("/Applications/My RoMix.app/Contents/MacOS/romix")).toBe(
      "claude mcp add romix -- '/Applications/My RoMix.app/Contents/MacOS/romix' mcp",
    );
  });

  it("escapes an embedded single quote on unix", () => {
    expect(buildMcpRegisterCommand("/home/o'brien/romix")).toBe(
      "claude mcp add romix -- '/home/o'\\''brien/romix' mcp",
    );
  });

  it("keeps the -- separator and trailing mcp subcommand", () => {
    const cmd = buildMcpRegisterCommand("/usr/bin/romix");
    expect(cmd.startsWith("claude mcp add romix -- ")).toBe(true);
    expect(cmd.endsWith(" mcp")).toBe(true);
  });
});

describe("buildAddMcpCommand", () => {
  it("matches the verified add-mcp v2 invocation exactly", () => {
    expect(buildAddMcpCommand("/usr/bin/romix")).toBe(
      "npx -y add-mcp@2 '/usr/bin/romix' --args mcp -n romix -g",
    );
  });

  it("pins the major version — a future add-mcp release must not silently change behaviour", () => {
    expect(buildAddMcpCommand("/usr/bin/romix")).toContain("add-mcp@2");
  });

  it("passes the global flag — RoMix is not project-scoped and add-mcp defaults to per-project", () => {
    expect(buildAddMcpCommand("/usr/bin/romix")).toMatch(/(^|\s)-g(\s|$)/);
  });

  it("passes npx's -y — the install-consent prompt guards nothing the command has not already named", () => {
    expect(buildAddMcpCommand("/usr/bin/romix").startsWith("npx -y add-mcp@2 ")).toBe(true);
  });

  it("never passes add-mcp's own -y — the agent confirmation is deliberate on a host holding SSH credentials", () => {
    const afterPackage = buildAddMcpCommand("/usr/bin/romix").split("add-mcp@2 ")[1];
    expect(afterPackage).not.toMatch(/(^|\s)-y(\s|$)/);
  });

  it("keeps mcp as a separate --args token, not concatenated into the path", () => {
    expect(buildAddMcpCommand("/usr/bin/romix")).toContain("--args mcp");
  });

  it("shell-quotes a spaced unix path so it survives as one argv token", () => {
    expect(buildAddMcpCommand("/Applications/My RoMix.app/Contents/MacOS/romix")).toBe(
      "npx -y add-mcp@2 '/Applications/My RoMix.app/Contents/MacOS/romix' --args mcp -n romix -g",
    );
  });

  it("shell-quotes a spaced Windows path", () => {
    expect(buildAddMcpCommand("C:\\Program Files\\RoMix\\romix.exe")).toBe(
      'npx -y add-mcp@2 "C:\\Program Files\\RoMix\\romix.exe" --args mcp -n romix -g',
    );
  });
});
