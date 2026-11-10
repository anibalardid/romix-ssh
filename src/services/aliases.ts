import type { Alias } from "@/types";

// Bash aliases are shell words, not identifiers: `..`, `ll`, and `gco!` are
// all useful names. Reject whitespace, assignment, quoting, and operators so
// the generated `alias name='command'` remains one safe alias definition.
const NAME_RE = /^[^\s=;'"`\\$(){}[\]<>|&]+$/;

export interface ParsedAlias {
  name: string;
  command: string;
}

/** Accepts the compact form users naturally write (`ll=ls -lah`) as well as
 * the shell form (`alias ll='ls -lah'`). */
export function parseAliasDefinition(definition: string): ParsedAlias | null {
  const input = definition.trim();
  const shell = input.match(/^alias\s+([^\s=;'"`\\$(){}[\]<>|&]+)\s*=\s*(.*)$/s);
  const compact = input.match(/^([^\s=;'"`\\$(){}[\]<>|&]+)\s*=\s*(.*)$/s);
  const match = shell ?? compact;
  if (!match) return null;

  const name = match[1];
  let command = match[2].trim();
  if (shell && command.length >= 2) {
    const quote = command[0];
    if ((quote === "'" || quote === '"') && command[command.length - 1] === quote) {
      command = command.slice(1, -1);
    }
  }
  if (!NAME_RE.test(name) || !command) return null;
  return { name, command };
}

export function displayAlias(alias: Pick<Alias, "name" | "command">): string {
  return `${alias.name}=${alias.command}`;
}

export function isValidAliasName(name: string): boolean {
  return NAME_RE.test(name.trim());
}

/** POSIX-compatible shell assignment. Single-quote escaping keeps command
 * text literal even when an alias contains spaces or shell punctuation. */
export function shellAliasCommand(alias: Pick<Alias, "name" | "command">): string {
  const escaped = alias.command.replaceAll("'", `'"'"'`);
  return `alias ${alias.name}='${escaped}'`;
}

export function aliasValidationMessage(name: string, command: string): string | null {
  if (!isValidAliasName(name)) return "Use a shell alias name without spaces or shell operators.";
  if (!command.trim()) return "Enter the command this alias should run.";
  return null;
}
