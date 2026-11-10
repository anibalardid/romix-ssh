import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@iconify/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FormSelect } from "@/components/shared/FormSelect";
import { Toggle } from "@/components/shared/Toggle";
import { SettingRow } from "./shared";
import { useToggle } from "@/stores/toggleSettingsStore";
import { aiProviderOptions, useAIAutocompleteStore } from "@/stores/aiAutocompleteStore";
import { AI_MODEL_REFRESH_TIMEOUT_MS, deleteOpenAIOAuth, discoverAIModels, getAICredential, getAIAuthCredential, getOpenAIOAuthProfile, getOpenAIAccounts, selectOpenAIAccount, setAICredential, shouldAutoRefreshModelsOnSettingsEntry, startOpenAIOAuth, providerDefinition, withTimeout, type AIAuthMethod, type AIModelOption, type OpenAIOAuthProfile, type OpenAIAccounts } from "@/services/aiAutocomplete";

export default function AIAutocompleteSection() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useToggle("ai-autocomplete");
  const { provider, authMethod, baseUrl, model, oauthAccountId, setOAuthAccount, setProvider, setAuthMethod, setBaseUrl, resetBaseUrl, setModel } = useAIAutocompleteStore();
  const [credential, setCredential] = useState("");
  const [models, setModels] = useState<AIModelOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [oauthProfile, setOauthProfile] = useState<OpenAIOAuthProfile | null>(null);
  const [oauthAction, setOauthAction] = useState<"signin" | "signout" | "switch" | null>(null);
  const oauthLoading = oauthAction !== null;
  const refreshSequence = useRef(0);
  const scope = JSON.stringify([provider, authMethod, baseUrl, oauthAccountId]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const lastAutoRefresh = useRef("");
  const oauthAttempt = useRef<AbortController | null>(null);
  const [accounts, setAccounts] = useState<OpenAIAccounts | null>(null);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const catalogScope = useRef("");

  useEffect(() => {
    let active = true;
    setAccounts(null);
    if (provider !== "openai" || authMethod !== "oauth") { setAccountsLoading(false); return; }
    setAccountsLoading(true);
    void withTimeout(getOpenAIAccounts(), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.oauthAccountsError")).then(next => {
      if (!active) return;
      setAccounts(next);
      if (!next.accounts.some(account => account.client_id === oauthAccountId)) setOAuthAccount(next.active_client_id ?? "", { restore: !oauthAccountId });
    }).catch(error => { if (active) setError(error instanceof Error ? error.message : t("settings.aiAutocomplete.oauthAccountsError")); })
      .finally(() => { if (active) setAccountsLoading(false); });
    return () => { active = false; };
  }, [provider, authMethod]);

  const refreshModels = async () => {
    if (authMethod === "oauth" && accountsLoading) return;
    const sequence = ++refreshSequence.current;
    const active = () => sequence === refreshSequence.current && scope === currentScope.current;
    setLoading(true); setError(null);
    try {
      const secret = authMethod === "api-key"
        ? credential.trim() || await withTimeout(getAICredential(provider), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.credentialTimeout"))
        : await withTimeout(getAIAuthCredential(provider, authMethod, oauthAccountId), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.credentialTimeout"));
      if (authMethod === "api-key" && !secret) throw new Error(t("settings.aiAutocomplete.apiKeyRequired"));
      if (authMethod === "oauth" && !secret) throw new Error(t("settings.aiAutocomplete.oauthRequired"));
      if (!active()) return;
      const next = await withTimeout(discoverAIModels({ provider, authMethod, baseUrl, model }, secret), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.modelsTimeout"));
      if (!active()) return;
      const profile = authMethod === "oauth"
        ? await withTimeout(getOpenAIOAuthProfile(oauthAccountId), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.credentialTimeout"))
        : null;
      const snapshot = profile ? await withTimeout(getOpenAIAccounts(), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.oauthAccountsError")) : null;
      if (!active()) return;
      const accountId = profile?.client_id ?? oauthAccountId;
      catalogScope.current = JSON.stringify([provider, authMethod, baseUrl, accountId]);
      if (snapshot) setAccounts(snapshot);
      if (profile) { setOauthProfile(profile); setOAuthAccount(profile.client_id); }
      setModels(next);
      setModel(next.some(option => option.id === model) ? model : next[0]?.id ?? "");
    } catch (err) {
      if (!active()) return;
      setModels([]);
      setError(err instanceof Error ? err.message : t("settings.aiAutocomplete.modelsError"));
    } finally {
      if (active()) setLoading(false);
    }
  };

  useEffect(() => {
    refreshSequence.current++;
    if (catalogScope.current !== scope) setModels([]);
    setLoading(false); setOauthAction(null); setError(null); setCredential(""); setOauthProfile(null);
    const authScope = JSON.stringify([provider, authMethod]);
    const auto = authScope !== lastAutoRefresh.current;
    lastAutoRefresh.current = authScope;
    if (auto && shouldAutoRefreshModelsOnSettingsEntry(provider, authMethod)) void refreshModels();
    return () => { refreshSequence.current++; oauthAttempt.current?.abort(); };
  }, [scope]);

  const saveCredential = async () => {
    if (!credential.trim()) {
      setError(t("settings.aiAutocomplete.apiKeyRequired"));
      return;
    }
    const sequence = ++refreshSequence.current;
    const active = () => sequence === refreshSequence.current && scope === currentScope.current;
    setLoading(true); setError(null);
    try {
      await withTimeout(setAICredential(provider, credential), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.credentialTimeout"));
      if (!active()) return;
      await refreshModels();
    } catch (err) {
      if (active()) setError(err instanceof Error ? err.message : t("settings.aiAutocomplete.modelsError"));
    } finally { if (active()) setLoading(false); }
  };

  const signInWithChatGPT = async (newAccount = false) => {
    if (oauthLoading || accountsLoading) return;
    oauthAttempt.current?.abort();
    const controller = new AbortController();
    oauthAttempt.current = controller;
    const sequence = ++refreshSequence.current;
    const active = () => sequence === refreshSequence.current && scope === currentScope.current;
    setOauthAction("signin"); setLoading(false); setError(null);
    try {
      const profile = await withTimeout(
        startOpenAIOAuth(controller.signal, { clientId: oauthAccountId, newAccount }),
        120_000,
        t("settings.aiAutocomplete.oauthTimeout"),
      );
      if (!active()) return;
      const snapshot = await withTimeout(getOpenAIAccounts(), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.oauthAccountsError"));
      if (!active()) return;
      setAccounts(snapshot);
      setOauthProfile(profile);
      setOAuthAccount(profile.client_id);
      setAuthMethod("oauth");
      setModels([]);
      setModel("");
    } catch (err) {
      if (active()) {
        setError(err instanceof Error ? err.message : t("settings.aiAutocomplete.oauthError"));
        void getOpenAIAccounts().then(next => { if (active()) setAccounts(next); }).catch(() => {});
      }
    } finally {
      controller.abort();
      if (oauthAttempt.current === controller) oauthAttempt.current = null;
      if (active()) setOauthAction(null);
    }
  };

  const signOutOfChatGPT = async () => {
    const sequence = ++refreshSequence.current;
    const active = () => sequence === refreshSequence.current && scope === currentScope.current;
    setOauthAction("signout"); setLoading(false); setError(null);
    try {
      const result = await withTimeout(deleteOpenAIOAuth(oauthAccountId), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.credentialTimeout"));
      if (!active()) return;
      setOauthProfile(null);
      setAccounts(previous => previous ? { ...previous, accounts: previous.accounts.map(account => account.client_id === oauthAccountId ? { ...account, has_session: false } : account) } : previous);
      setModels([]);
      setModel("");
      if (!result.revoked) setError(t("settings.aiAutocomplete.oauthRevocationUnconfirmed"));
    } catch (err) {
      if (active()) setError(err instanceof Error ? err.message : t("settings.aiAutocomplete.oauthError"));
    } finally { if (active()) setOauthAction(null); }
  };

  const switchAccount = async (clientId: string) => {
    if (!clientId || oauthLoading || accountsLoading) return;
    const sequence = ++refreshSequence.current;
    const active = () => sequence === refreshSequence.current && scope === currentScope.current;
    setOauthAction("switch"); setLoading(false); setModels([]); setError(null);
    try {
      const snapshot = await withTimeout(selectOpenAIAccount(clientId), AI_MODEL_REFRESH_TIMEOUT_MS, t("settings.aiAutocomplete.oauthAccountsError"));
      if (!active()) return;
      setAccounts(snapshot); setOauthProfile(null); setOAuthAccount(clientId);
    } catch (error) { if (active()) setError(error instanceof Error ? error.message : t("settings.aiAutocomplete.oauthAccountsError")); }
    finally { if (active()) setOauthAction(null); }
  };

  const accountLabel = (index: number) => t("settings.aiAutocomplete.oauthAccountLabel", { account: accounts?.accounts[index]?.email || t("settings.aiAutocomplete.oauthAccountUnnamed"), number: index + 1 });
  const selectedIndex = accounts?.accounts.findIndex(account => account.client_id === oauthAccountId) ?? -1;
  const selectedAccount = accounts?.accounts[selectedIndex];
  const selectedSignedIn = (oauthProfile?.client_id === oauthAccountId && !!oauthProfile) || selectedAccount?.has_session === true;

  return (
    <div className="p-6 space-y-6">
      <div>
        <h3 className="text-xs font-bold uppercase tracking-widest mb-4 text-(--t-text-dim)">{t("settings.aiAutocomplete.heading")}</h3>
        <SettingRow variant="card" title={t("settings.aiAutocomplete.enabled.title")} desc={t("settings.aiAutocomplete.enabled.desc")}>
          <Toggle checked={enabled} onChange={setEnabled} />
        </SettingRow>
      </div>
      <div className="space-y-4">
        <div>
          <label className="text-xs font-medium text-(--t-text-primary)">{t("settings.aiAutocomplete.provider")}</label>
          <FormSelect ariaLabel={t("settings.aiAutocomplete.provider")} className="mt-1 w-full" value={provider} options={aiProviderOptions()} onChange={(value) => { setCredential(""); setProvider(value as typeof provider); }} />
        </div>
        {providerDefinition(provider).supportsOAuth && (
          <div>
            <label className="text-xs font-medium text-(--t-text-primary)">{t("settings.aiAutocomplete.authMethod")}</label>
            <FormSelect ariaLabel={t("settings.aiAutocomplete.authMethod")} className="mt-1 w-full" value={authMethod} options={[
              { value: "api-key", label: t("settings.aiAutocomplete.apiKeyMethod") },
              { value: "oauth", label: t("settings.aiAutocomplete.oauthMethod") },
            ]} onChange={(value) => setAuthMethod(value as AIAuthMethod)} />
          </div>
        )}
        <div>
          <label className="text-xs font-medium text-(--t-text-primary)">{t("settings.aiAutocomplete.baseUrl")}</label>
          <div className="flex gap-2 mt-1">
            <input aria-label={t("settings.aiAutocomplete.baseUrl")} className="input flex-1 min-w-0" disabled={authMethod === "oauth"} value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
            <button className="btn btn-secondary px-2" title={t("settings.aiAutocomplete.resetUrl")} onClick={resetBaseUrl}><Icon icon="lucide:rotate-ccw" width={14} /></button>
          </div>
        </div>
        {providerDefinition(provider).auth === "api-key" && authMethod === "api-key" && (
          <div>
            <label className="text-xs font-medium text-(--t-text-primary)">{t("settings.aiAutocomplete.apiKey")}</label>
            <div className="flex gap-2 mt-1">
              <input aria-label={t("settings.aiAutocomplete.apiKey")} className="input flex-1 min-w-0" type="password" value={credential} onChange={(event) => setCredential(event.target.value)} placeholder={t("settings.aiAutocomplete.apiKeyPlaceholder")} />
              <button className="btn btn-secondary px-3" disabled={loading} onClick={() => void saveCredential()}>{t("common.action.save")}</button>
            </div>
          </div>
        )}
        {providerDefinition(provider).supportsOAuth && authMethod === "oauth" && (
          <div className="space-y-2">
            {accountsLoading && <p role="status" className="text-xs text-(--t-text-dim)">{t("settings.aiAutocomplete.oauthAccountsLoading")}</p>}
            {!!accounts?.accounts.length && <div>
              <label className="text-xs font-medium text-(--t-text-primary)">{t("settings.aiAutocomplete.oauthAccount")}</label>
              <FormSelect ariaLabel={t("settings.aiAutocomplete.oauthAccount")} className="mt-1 w-full" value={oauthAccountId ?? ""} disabled={oauthLoading || accountsLoading} options={[
                { value: "", label: t("settings.aiAutocomplete.oauthSelectAccount") },
                ...accounts.accounts.map((account, index) => ({ value: account.client_id, label: accountLabel(index) })),
              ]} onChange={value => void switchAccount(value)} />
            </div>}
            {selectedAccount && <p className="text-xs text-(--t-text-secondary)">{selectedSignedIn
              ? t("settings.aiAutocomplete.oauthSignedIn", { account: accountLabel(selectedIndex) })
              : t(selectedAccount.has_session === false ? "settings.aiAutocomplete.oauthSignedOut" : "settings.aiAutocomplete.oauthStatusUnchecked")}</p>}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-secondary px-3" disabled={oauthLoading || accountsLoading} onClick={() => void signInWithChatGPT()}>
                {oauthAction === "signin" ? t("settings.aiAutocomplete.oauthLoading") : t("settings.aiAutocomplete.oauthSignIn")}
              </button>
              {!!accounts?.accounts.length && <button className="btn btn-secondary px-3" disabled={oauthLoading || accountsLoading} onClick={() => void signInWithChatGPT(true)}>{t("settings.aiAutocomplete.oauthAddAccount")}</button>}
              {oauthAction === "signin" && <button className="btn btn-secondary px-3" onClick={() => oauthAttempt.current?.abort()}>{t("common.action.cancel")}</button>}
              {oauthAction !== "signin" && <button className="btn btn-secondary px-3" disabled={oauthLoading || accountsLoading} onClick={() => void signOutOfChatGPT()}>{t("settings.aiAutocomplete.oauthSignOut")}</button>}
            </div>
            <button className="text-xs text-(--t-accent) hover:underline" onClick={() => void openUrl("https://chatgpt.com/settings/usage").catch(error => setError(String(error)))}>{t("settings.aiAutocomplete.oauthManageUsage")}</button>
          </div>
        )}
        <div>
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-medium text-(--t-text-primary)">{t("settings.aiAutocomplete.model")}</label>
            <button className="btn btn-secondary px-2 py-1 text-xs" disabled={loading || oauthLoading || (authMethod === "oauth" && accountsLoading)} onClick={() => void refreshModels()}><Icon icon="lucide:refresh-cw" width={12} className={loading ? "animate-spin" : ""} /> {t("settings.aiAutocomplete.refresh")}</button>
          </div>
          <FormSelect ariaLabel={t("settings.aiAutocomplete.model")} className="mt-1 w-full" value={model} options={[{ value: "", label: loading ? t("settings.aiAutocomplete.loading") : t("settings.aiAutocomplete.noModels") }, ...(model && !models.some(option => option.id === model) ? [{ value: model, label: model }] : []), ...models.map(({ id, label }) => ({ value: id, label }))]} onChange={setModel} />
          {error && <p role="alert" className="text-[11px] mt-1 text-(--t-status-error)">{error}</p>}
        </div>
      </div>
      <p className="text-[11px] text-(--t-text-dim)">{t("settings.aiAutocomplete.privacy")}</p>
    </div>
  );
}
