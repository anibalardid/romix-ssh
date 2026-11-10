import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@iconify/react";
import { useActiveHostConnection } from "@/hooks/useActiveHostConnection";
import { useAIAutocompleteStore } from "@/stores/aiAutocompleteStore";
import { useUIStore } from "@/stores/uiStore";
import { AI_GENERATION_TIMEOUT_MS, getAIAuthCredential, buildAIPrompt, generateAICommands, getAIConfigurationError, providerDefinition, withTimeout, type AICommandSuggestion, type AISessionContext } from "@/services/aiAutocomplete";
import { MultilinePasteUnsupportedError, pasteToSession } from "@/services/terminalPaste";
import { sshGetSystemInfo } from "@/services/ssh";
import { useAIAutocompleteHistoryStore, type AIHistoryEntry } from "@/stores/aiAutocompleteHistoryStore";
import { useCopiedFlash } from "@/hooks/useCopiedFlash";
import { writeClipboard } from "@/utils/clipboard";
import { ConfirmModal } from "@/components/shared/ConfirmModal";

function shellName(shell?: string): string {
  return shell?.split(/[\\/]/).pop() || "unknown";
}

function CommandSuggestion({ suggestion, onPaste, onError }: {
  suggestion: AICommandSuggestion;
  onPaste: (command: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const { copied, flash } = useCopiedFlash(1200);
  const copy = async () => {
    try { await writeClipboard(suggestion.command); flash(); }
    catch (error) { onError(error instanceof Error ? error.message : String(error)); }
  };
  return (
    <div className="rounded-lg border border-(--t-border) bg-(--t-bg-elevated) overflow-hidden">
      <button className="w-full text-left p-3 hover:bg-(--t-bg-card-hover) transition-colors" onClick={() => void onPaste(suggestion.command)}>
        <p className="text-xs font-medium text-(--t-text-primary)">{suggestion.description}</p>
        <code className="block mt-2 text-[11px] whitespace-pre-wrap break-words text-(--t-accent)">{suggestion.command}</code>
      </button>
      <div className="flex items-center justify-between gap-2 px-3 pb-2">
        <span className="text-[10px] text-(--t-text-dim)">{t("terminal.aiAutocomplete.clickToPaste")}</span>
        <button className="inline-flex items-center gap-1 text-[11px] text-(--t-text-dim) hover:text-(--t-text-primary)" onClick={() => void copy()}>
          <Icon icon={copied ? "lucide:check" : "lucide:copy"} width={12} />{t("common.action.copy")}
        </button>
      </div>
    </div>
  );
}

export function AIAutocompletePanel() {
  const { t } = useTranslation();
  const { session, connection } = useActiveHostConnection();
  const config = useAIAutocompleteStore();
  const openSettings = useUIStore(state => state.openSettings);
  const configurationError = getAIConfigurationError(config, false);
  const [requirement, setRequirement] = useState("");
  const [context, setContext] = useState<AISessionContext>({ shell: shellName(session?.localShell), operatingSystem: connection?.distro || "unknown", architecture: "unknown" });
  const [suggestions, setSuggestions] = useState<AICommandSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"generate" | "history">("generate");
  const [historyAction, setHistoryAction] = useState<{ type: "remove"; id: string } | { type: "clear" } | null>(null);
  const history = useAIAutocompleteHistoryStore((state) => state.entries);
  const clearHistory = useAIAutocompleteHistoryStore((state) => state.clear);
  const removeHistory = useAIAutocompleteHistoryStore((state) => state.remove);
  const addHistory = useAIAutocompleteHistoryStore((state) => state.add);
  const requestSequence = useRef(0);
  const scope = JSON.stringify([session?.id, session?.status, config.provider, config.authMethod, config.baseUrl, config.model, config.oauthAccountId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;

  useEffect(() => {
    setLoading(false);
    setSuggestions([]);
    setError(null);
    return () => { requestSequence.current++; };
  }, [scope]);

  useEffect(() => {
    let cancelled = false;
    setContext({ shell: shellName(session?.localShell), operatingSystem: connection?.distro || "unknown", architecture: "unknown" });
    if (session?.type === "ssh" && session.status === "connected") {
      void sshGetSystemInfo(session.id).then((info) => {
        if (!cancelled) setContext({ shell: shellName(info.shell), operatingSystem: info.pretty_name || connection?.distro || "unknown", architecture: info.arch || "unknown" });
      }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [session?.id, session?.status, connection?.distro]);

  const generate = async () => {
    if (session?.type !== "ssh" || session.status !== "connected" || !requirement.trim() || !config.model?.trim() || configurationError || loading) return;
    const sequence = ++requestSequence.current;
    const active = () => sequence === requestSequence.current && scope === currentScope.current;
    setLoading(true); setError(null); setSuggestions([]);
    try {
      // Older saved settings have no account ID; the credential service resolves
      // the existing active registration during this explicit Generate action.
      const credential = await withTimeout(getAIAuthCredential(config.provider, config.authMethod, config.oauthAccountId), AI_GENERATION_TIMEOUT_MS, t("terminal.aiAutocomplete.timeout"));
      if (!active()) return;
      if (config.authMethod === "oauth" && !credential) throw new Error(t("terminal.aiAutocomplete.oauthRequired"));
      const prompt = buildAIPrompt(requirement, context);
      const nextSuggestions = await withTimeout(generateAICommands(config, credential, prompt), AI_GENERATION_TIMEOUT_MS, t("terminal.aiAutocomplete.timeout"));
      if (!active()) return;
      setSuggestions(nextSuggestions);
      addHistory({ requirement: requirement.trim(), suggestions: nextSuggestions, provider: config.provider, model: config.model });
    } catch (err) {
      if (active()) setError(err instanceof Error ? err.message : t("terminal.aiAutocomplete.error"));
    } finally { if (active()) setLoading(false); }
  };

  const paste = async (command: string) => {
    if (session?.type !== "ssh" || session.status !== "connected") {
      setError(t("terminal.aiAutocomplete.pasteError"));
      return;
    }
    try {
      if (!await pasteToSession(session.id, command, { requireBracketedPaste: true })) throw new Error(t("terminal.aiAutocomplete.pasteError"));
    } catch (err) {
      setError(err instanceof MultilinePasteUnsupportedError ? t("terminal.aiAutocomplete.multilinePasteUnsupported") : err instanceof Error ? err.message : t("terminal.aiAutocomplete.pasteError"));
    }
  };

  const renderSuggestions = (items: AICommandSuggestion[]) => items.map((suggestion, index) => (
    <CommandSuggestion key={`${suggestion.command}-${index}`} suggestion={suggestion} onPaste={paste} onError={setError} />
  ));

  const renderHistoryEntry = (entry: AIHistoryEntry) => (
    <div key={entry.id} className="rounded-lg border border-(--t-border) bg-(--t-bg-elevated) overflow-hidden">
      <div className="flex items-start justify-between gap-2 px-3 py-2 border-b border-(--t-border)">
        <p className="text-xs text-(--t-text-primary) whitespace-pre-wrap break-words">{entry.requirement}</p>
        <button className="shrink-0 text-(--t-text-dim) hover:text-(--t-status-error)" aria-label={t("terminal.aiAutocomplete.removeHistory")} title={t("terminal.aiAutocomplete.removeHistory")} onClick={() => setHistoryAction({ type: "remove", id: entry.id })}>
          <Icon icon="lucide:x" width={12} />
        </button>
      </div>
      <div className="px-3 py-2 space-y-2">
        {renderSuggestions(entry.suggestions)}
      </div>
      <p className="px-3 pb-2 text-[10px] text-(--t-text-dim)">{entry.model} · {new Date(entry.timestamp).toLocaleString()}</p>
    </div>
  );

  return (
    <div className="h-full flex flex-col">
      <div className="px-4 py-3 border-b border-(--t-border)">
        <div className="flex items-center gap-2"><Icon icon="lucide:sparkles" width={15} className="text-(--t-accent)" /><p className="text-sm font-medium text-(--t-text-bright)">{t("terminal.aiAutocomplete.title")}</p></div>
        <p className="text-[11px] mt-1 text-(--t-text-dim)">{t("terminal.aiAutocomplete.desc")}</p>
        <div className="flex gap-1 mt-3" role="tablist">
          {(["generate", "history"] as const).map((value) => (
            <button key={value} role="tab" aria-selected={tab === value} className={`flex-1 px-2 py-1.5 text-xs rounded-md ${tab === value ? "bg-(--t-tab-active-bg) text-(--t-tab-active-text)" : "text-(--t-text-dim) hover:bg-(--t-bg-elevated)"}`} onClick={() => setTab(value)}>
              {t(`terminal.aiAutocomplete.tabs.${value}`)}{value === "history" && history.length > 0 ? ` (${history.length})` : ""}
            </button>
          ))}
        </div>
      </div>
      {tab === "generate" ? (
        <div className="p-3 space-y-2">
          <textarea className="input w-full min-h-20 resize-y text-xs" value={requirement} onChange={(event) => setRequirement(event.target.value)} placeholder={t("terminal.aiAutocomplete.placeholder")} />
          <button className="btn btn-primary inline-flex items-center gap-2 w-full justify-center px-4 py-2.5 rounded-md" disabled={loading || !!configurationError || !requirement.trim() || !config.model?.trim() || session?.type !== "ssh" || session.status !== "connected"} onClick={() => void generate()}>
            <Icon icon={loading ? "lucide:loader-circle" : "lucide:sparkles"} width={14} className={loading ? "animate-spin" : ""} />
            <span>{loading ? t("terminal.aiAutocomplete.generating") : t("terminal.aiAutocomplete.generate")}</span>
          </button>
          {!config.model?.trim() && <p className="text-[11px] text-(--t-text-dim)">{t("terminal.aiAutocomplete.selectModel")}</p>}
        </div>
      ) : (
        <div className="p-3 flex items-center justify-between gap-2 border-b border-(--t-border)">
          <p className="text-[11px] text-(--t-text-dim)">{t("terminal.aiAutocomplete.historyPrivacy")}</p>
          <button className="text-[11px] text-(--t-text-dim) hover:text-(--t-status-error) disabled:opacity-40" disabled={history.length === 0} onClick={() => setHistoryAction({ type: "clear" })}>{t("terminal.aiAutocomplete.clearHistory")}</button>
        </div>
      )}
      {(error || configurationError) && <p role="alert" className="px-3 pb-2 text-[11px] whitespace-pre-wrap break-words text-(--t-status-error)">{error || configurationError}</p>}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 space-y-2">
        {tab === "generate" ? renderSuggestions(suggestions) : history.map(renderHistoryEntry)}
        {tab === "history" && history.length === 0 && <p className="text-xs text-center text-(--t-text-dim) py-8">{t("terminal.aiAutocomplete.noHistory")}</p>}
      </div>
      <footer className="shrink-0 flex items-center gap-2 px-3 py-2 border-t border-(--t-border)">
        <div className="flex-1 min-w-0 text-[11px]">
          <p className="text-(--t-text-secondary)">{providerDefinition(config.provider).label}{config.authMethod === "oauth" ? ` · ${t("settings.aiAutocomplete.oauthMethod")}` : ""}</p>
          <p className="break-words text-(--t-text-dim)">{config.model?.trim() || t("settings.aiAutocomplete.noModels")}</p>
        </div>
        <button className="btn btn-ghost p-2 shrink-0" aria-label={t("settings.chrome.title")} title={t("settings.chrome.title")} onClick={() => openSettings("aiAutocomplete")}><Icon icon="lucide:settings" width={14} /></button>
      </footer>
      {historyAction && (
        <ConfirmModal
          title={t(`terminal.aiAutocomplete.${historyAction.type === "clear" ? "confirmClearTitle" : "confirmRemoveTitle"}`)}
          message={t(`terminal.aiAutocomplete.${historyAction.type === "clear" ? "confirmClearMessage" : "confirmRemoveMessage"}`)}
          confirmLabel={t(historyAction.type === "clear" ? "terminal.aiAutocomplete.clearHistory" : "common.action.delete")}
          onConfirm={() => {
            if (historyAction.type === "clear") clearHistory();
            else removeHistory(historyAction.id);
            setHistoryAction(null);
          }}
          onCancel={() => setHistoryAction(null)}
        />
      )}
    </div>
  );
}
