import type { OmniCommand } from "@/plugins/api";
import { useUIStore } from "@/stores/uiStore";
import { useSessionStore } from "@/stores/sessionStore";
import { SHOW_CHANGELOG_MODAL } from "@/services/changelog";
import { defineCommand, navCommand, pendingActionCommand } from "./defineCommand";

export const commands: OmniCommand[] = [
  pendingActionCommand({
    id: "core:new-host",
    label: "New Host",
    icon: "lucide:server",
    keywords: ["add", "create", "ssh", "connection", "server"],
    setter: "setHomePendingAction",
    action: { action: "create" },
    nav: "hosts",
  }),
  pendingActionCommand({
    id: "core:new-key",
    label: "New SSH Key",
    icon: "lucide:key-round",
    keywords: ["add", "create", "key", "keychain", "ssh", "rsa", "ed25519"],
    setter: "setKeychainPendingAction",
    action: { action: "create-key" },
    nav: "keychain",
  }),
  pendingActionCommand({
    id: "core:new-identity",
    label: "New Identity",
    icon: "lucide:id-card",
    keywords: ["add", "create", "identity", "credential", "user"],
    setter: "setKeychainPendingAction",
    action: { action: "create-identity" },
    nav: "keychain",
  }),
  defineCommand({
    id: "core:settings",
    label: "Settings",
    icon: "lucide:settings",
    keywords: ["preferences", "config", "options", "appearance", "theme"],
    execute: () => useUIStore.getState().openSettings(),
  }),
  defineCommand({
    id: "core:whats-new",
    label: "What's New",
    icon: "lucide:megaphone",
    keywords: ["changelog", "release", "notes", "news", "update", "version"],
    execute: () => {
      if (!SHOW_CHANGELOG_MODAL) return;
      useUIStore.getState().openWhatsNew();
    },
  }),
  navCommand({
    id: "core:port-forwarding",
    label: "Port Forwarding",
    icon: "lucide:arrow-left-right",
    keywords: ["tunnel", "forward", "port", "proxy"],
    nav: "port-forwarding",
  }),
  navCommand({
    id: "core:known-hosts",
    label: "Known Hosts",
    icon: "lucide:shield-check",
    keywords: ["known", "hosts", "fingerprint", "trust", "security"],
    nav: "known-hosts",
  }),
  navCommand({
    id: "core:logs",
    label: "Logs",
    icon: "lucide:scroll-text",
    keywords: ["log", "debug", "console", "output", "trace"],
    nav: "logs",
  }),
  pendingActionCommand({
    id: "core:new-snippet",
    label: "New Snippet",
    icon: "lucide:braces",
    keywords: ["add", "create", "snippet", "command", "text", "macro"],
    setter: "setSnippetsPendingAction",
    action: { action: "create" },
    nav: "snippets",
  }),
  navCommand({
    id: "core:aliases",
    label: "Aliases",
    icon: "lucide:square-terminal",
    keywords: ["alias", "aliases", "shell", "command", "commands", "macro"],
    nav: "aliases",
  }),
  defineCommand({
    id: "core:disconnect-all",
    label: "Disconnect All",
    icon: "lucide:unplug",
    keywords: ["close", "end", "stop", "quit", "sessions", "all", "kill"],
    execute: () => {
      const { sessions, disconnect } = useSessionStore.getState();
      sessions
        .filter((s) => s.status === "connected" || s.status === "connecting")
        .forEach((s) => { disconnect(s.id).catch(() => {}); });
    },
  }),
];
