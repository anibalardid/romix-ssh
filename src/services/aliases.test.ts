import { describe, expect, it } from "vitest";
import { aliasValidationMessage, displayAlias, parseAliasDefinition, shellAliasCommand } from "./aliases";

describe("aliases", () => {
  it("parses the compact form used by the alias editor", () => {
    expect(parseAliasDefinition("ll=ls -lah")).toEqual({ name: "ll", command: "ls -lah" });
    expect(parseAliasDefinition("..=cd ..")).toEqual({ name: "..", command: "cd .." });
    expect(aliasValidationMessage("..", "cd ..")).toBeNull();
  });

  it("parses and normalizes shell syntax", () => {
    const alias = parseAliasDefinition("alias ll='ls -lah'");
    expect(alias).toEqual({ name: "ll", command: "ls -lah" });
    expect(displayAlias(alias!)).toBe("ll=ls -lah");
  });

  it("rejects invalid names and empty commands", () => {
    expect(parseAliasDefinition("bad name=ls")).toBeNull();
    expect(parseAliasDefinition("ll=")).toBeNull();
    expect(aliasValidationMessage("ll", "")).toContain("command");
  });

  it("escapes apostrophes before sending to a POSIX shell", () => {
    expect(shellAliasCommand({ name: "say", command: "echo it's fine" }))
      .toBe(`alias say='echo it'"'"'s fine'`);
  });
});
