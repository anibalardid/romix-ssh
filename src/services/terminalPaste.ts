import { getTerminalApi } from "@/hooks/useTerminal";

import { sanitizePasteText } from "@/utils/sanitizePasteText";
export { sanitizePasteText } from "@/utils/sanitizePasteText";

export class MultilinePasteUnsupportedError extends Error {
  constructor() {
    super("Multiline suggestions require bracketed paste to avoid submitting commands.");
    this.name = "MultilinePasteUnsupportedError";
  }
}

export async function pasteToSession(sessionId: string, text: string, options: { requireBracketedPaste?: boolean } = {}): Promise<boolean> {
  const clean = sanitizePasteText(text);
  let api = getTerminalApi(sessionId);
  if (!api) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    api = getTerminalApi(sessionId);
  }
  if (!api) {
    console.warn(`paste dropped: no terminal for session ${sessionId}`);
    return false;
  }
  if (options.requireBracketedPaste && clean.includes("\n") && !api.bracketedPasteEnabled()) {
    throw new MultilinePasteUnsupportedError();
  }
  api.paste(clean);
  return true;
}
