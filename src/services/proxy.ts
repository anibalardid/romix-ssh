import type { Connection } from "@/types";

/**
 * Mirrors `ProxySpec` in src-tauri/src/proxy/mod.rs. The local-only fork has no
 * proxy configuration surface (the connection form's proxy fields and the
 * global proxy setting are not wired), so every connection resolves direct.
 */
export type ProxySpec =
  | { kind: "direct" }
  | { kind: "system" }
  | { kind: "socks5" | "http" | "https"; host: string; port: number; username?: string; password?: string };

/** No proxy configuration in this fork yet: connections go direct. */
export async function resolveFirstHopProxy(_conn: Pick<Connection, "id" | "proxy">): Promise<ProxySpec | null> {
  return null;
}
