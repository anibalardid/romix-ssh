import type { TerminalSession } from "@/types";
import { shellAliasCommand } from "@/services/aliases";
import { sendSessionInput } from "@/services/sessionInput";
import { encodeTerminalInput } from "@/utils/terminalEncoding";
import { useAliasStore } from "@/stores/aliasStore";

/** Apply the aliases selected for one saved host after its shell connects. */
export async function applyAliasesToSession(
  connectionId: string,
  sessionId: string,
  sessionType: TerminalSession["type"],
  encoding?: string,
): Promise<boolean> {
  if (sessionType !== "ssh") return false;
  const aliases = useAliasStore.getState().aliases.filter((alias) => alias.connection_ids.includes(connectionId));
  if (aliases.length === 0) return false;

  const text = `${aliases.map(shellAliasCommand).join("\n")}\n`;
  await sendSessionInput(sessionId, sessionType, encodeTerminalInput(text, encoding));
  return true;
}
