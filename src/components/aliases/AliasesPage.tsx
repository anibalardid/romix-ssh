import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@iconify/react";
import { Modal, ModalCard } from "@/components/shared/Modal";
import { formInputClass, formInputStyle, formLabelClass, formLabelStyle, PanelShell } from "@/components/shared/Panel";
import { aliasValidationMessage, displayAlias } from "@/services/aliases";
import { isFileOnlyProtocol } from "@/utils/connectionType";
import { useAllConnections } from "@/hooks/useAllConnections";
import { useAccessibleVaultIds } from "@/hooks/useAccessibleVaultIds";
import { resolveVaultIdForSave, useDefaultVaultId } from "@/hooks/useWritableVaultIds";
import { VaultPicker } from "@/components/shared/VaultPicker";
import { useAliasStore } from "@/stores/aliasStore";
import type { Alias, AliasFormData, Connection } from "@/types";

function AliasEditor({
  initial,
  onSave,
  onClose,
}: {
  initial: Alias | null;
  onSave: (data: AliasFormData) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial?.name ?? "");
  const [command, setCommand] = useState(initial?.command ?? "");
  const [connectionIds, setConnectionIds] = useState<string[]>(initial?.connection_ids ?? []);
  const defaultVaultId = useDefaultVaultId();
  const [vaultId, setVaultId] = useState(initial?.vault_id ?? defaultVaultId);
  const [error, setError] = useState<string | null>(null);
  const accessibleVaultIds = useAccessibleVaultIds();
  const effectiveVaultId = resolveVaultIdForSave(vaultId);
  const allConnections = useAllConnections();
  const connections = useMemo(() => allConnections.filter((connection) =>
    accessibleVaultIds.includes(connection.vault_id ?? "personal") &&
    (connection.vault_id ?? "personal") === effectiveVaultId &&
    connection.connection_type !== "serial" &&
    !isFileOnlyProtocol(connection),
  ), [allConnections, accessibleVaultIds, effectiveVaultId]);

  useEffect(() => {
    setConnectionIds((ids) => ids.filter((id) => connections.some((connection) => connection.id === id)));
  }, [connections]);

  function save() {
    const validation = aliasValidationMessage(name, command);
    if (validation) {
      setError(validation);
      return;
    }
    onSave({ name, command, connection_ids: connectionIds, vault_id: effectiveVaultId });
  }

  function toggleHost(id: string) {
    setConnectionIds((ids) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]);
  }

  function toggleAllHosts() {
    setConnectionIds((ids) => ids.length === connections.length ? [] : connections.map((connection) => connection.id));
  }

  return (
    <Modal onClose={onClose} onEnter={save}>
      <ModalCard className="w-[32rem] max-w-[calc(100vw-2rem)] p-5 flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-(--t-bg-elevated) border border-(--t-border)">
            <Icon icon="lucide:square-terminal" width={16} className="text-(--t-accent)" />
          </div>
          <h2 className="text-base font-bold text-(--t-text-bright)">
            {initial ? t("snippets.aliases.editTitle") : t("snippets.aliases.newTitle")}
          </h2>
        </div>

        <VaultPicker vaultId={vaultId} onChange={setVaultId} />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={formLabelClass} style={formLabelStyle}>{t("snippets.aliases.nameLabel")}</label>
            <input
              autoFocus
              value={name}
              onChange={(e) => { setName(e.target.value); setError(null); }}
              placeholder={t("snippets.aliases.namePlaceholder")}
              className={formInputClass}
              style={formInputStyle}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>
          <div>
            <label className={formLabelClass} style={formLabelStyle}>{t("snippets.aliases.commandLabel")}</label>
            <input
              value={command}
              onChange={(e) => { setCommand(e.target.value); setError(null); }}
              placeholder={t("snippets.aliases.commandPlaceholder")}
              className={formInputClass}
              style={formInputStyle}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </div>
        </div>
        <p className="-mt-2 text-xs text-(--t-text-dim)">{t("snippets.aliases.definitionHint")}</p>
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className={formLabelClass} style={{ ...formLabelStyle, marginBottom: 0 }}>{t("snippets.aliases.hostsLabel")}</label>
            {connections.length > 0 && (
              <button type="button" onClick={toggleAllHosts} className="text-xs text-(--t-accent) hover:underline">
                {connectionIds.length === connections.length ? t("snippets.aliases.clearHosts") : t("snippets.aliases.selectAllHosts")}
              </button>
            )}
          </div>
          <div className="max-h-44 overflow-y-auto rounded-lg border border-(--t-border) bg-(--t-bg-input)">
            {connections.length === 0 ? (
              <p className="px-3 py-2.5 text-xs text-(--t-text-dim)">{t("snippets.aliases.noHosts")}</p>
            ) : connections.map((connection) => (
              <HostCheckbox
                key={connection.id}
                connection={connection}
                checked={connectionIds.includes(connection.id)}
                onChange={() => toggleHost(connection.id)}
              />
            ))}
          </div>
        </div>
        {error && <p className="text-xs text-(--t-danger)">{error}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs border text-(--t-text-secondary)" style={{ borderColor: "var(--t-border)" }}>
            {t("common.action.cancel")}
          </button>
          <button type="button" onClick={save} className="px-3 py-1.5 rounded-lg text-xs font-semibold" style={{ background: "var(--t-accent)", color: "var(--t-accent-fg)" }}>
            {t("common.action.save")}
          </button>
        </div>
      </ModalCard>
    </Modal>
  );
}

function HostCheckbox({
  connection,
  checked,
  onChange,
}: {
  connection: Connection;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex items-center gap-2 px-3 py-2 border-b last:border-b-0 border-(--t-border) cursor-pointer hover:bg-(--t-bg-elevated)">
      <input type="checkbox" checked={checked} onChange={onChange} className="accent-(--t-accent)" />
      <Icon icon="lucide:server" width={13} className="shrink-0 text-(--t-text-dim)" />
      <span className="text-xs truncate text-(--t-text-primary)">{connection.name?.trim() || connection.host}</span>
      <span className="ml-auto text-[10px] truncate text-(--t-text-dim)">{connection.username}@{connection.host}</span>
    </label>
  );
}

export function AliasesPage() {
  const { t } = useTranslation();
  const aliases = useAliasStore((s) => s.aliases);
  const createAlias = useAliasStore((s) => s.createAlias);
  const updateAlias = useAliasStore((s) => s.updateAlias);
  const deleteAlias = useAliasStore((s) => s.deleteAlias);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Alias | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const accessibleVaultIds = useAccessibleVaultIds();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return aliases.filter((alias) =>
      accessibleVaultIds.includes(alias.vault_id ?? "personal") &&
      (!q || displayAlias(alias).toLowerCase().includes(q)),
    );
  }, [aliases, search, accessibleVaultIds]);

  function saveAlias(data: AliasFormData) {
    try {
      if (editing === "new") createAlias(data);
      else if (editing) updateAlias(editing.id, data);
      setEditing(null);
      setNotice(null);
    } catch (error) {
      setNotice(String((error as Error).message ?? error));
    }
  }

  return (
    <PanelShell>
      <div className="px-4 py-3 shrink-0 bg-(--t-bg-card) border-b border-b-(--t-bg-terminal)">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg flex items-center justify-center bg-(--t-bg-elevated) border border-(--t-border-hover)">
            <Icon icon="lucide:square-terminal" width={14} className="text-(--t-accent)" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold text-(--t-text-primary)">{t("snippets.aliases.title")}</h2>
            <p className="text-xs text-(--t-text-dim)">{t("snippets.aliases.subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={() => setEditing("new")}
            className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-xs font-semibold"
            style={{ background: "var(--t-accent)", color: "var(--t-accent-fg)" }}
          >
            <Icon icon="lucide:plus" width={14} />
            {t("snippets.aliases.newButton")}
          </button>
        </div>
      </div>

      <div className="px-4 py-3 shrink-0 border-b border-b-(--t-bg-terminal)">
        <div className="relative max-w-md">
          <Icon icon="lucide:search" width={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-(--t-text-dim)" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("snippets.aliases.searchPlaceholder")}
            className="w-full h-8 pl-8 pr-2 rounded-lg text-xs bg-(--t-bg-input) border border-(--t-border) text-(--t-text-primary) outline-hidden"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {notice && <p className="mb-3 text-xs text-(--t-text-secondary)">{notice}</p>}
        {filtered.length === 0 ? (
          <div className="h-full min-h-48 flex flex-col items-center justify-center gap-2 text-center">
            <Icon icon="lucide:square-terminal" width={28} className="text-(--t-text-dim)" />
            <p className="text-sm font-medium text-(--t-text-primary)">{search ? t("snippets.aliases.noResults") : t("snippets.aliases.emptyTitle")}</p>
            {!search && <p className="text-xs text-(--t-text-dim)">{t("snippets.aliases.emptyBody")}</p>}
          </div>
        ) : (
          <div className="max-w-3xl flex flex-col gap-2">
            {filtered.map((alias) => (
              <div key={alias.id} className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-(--t-bg-card) border border-(--t-border)">
                <Icon icon="lucide:terminal" width={15} className="shrink-0 text-(--t-text-dim)" />
                <code className="flex-1 min-w-0 text-sm truncate text-(--t-text-primary)">{displayAlias(alias)}</code>
                <span className="text-[10px] shrink-0 text-(--t-text-dim)">
                  {t("snippets.aliases.hostCount", { count: alias.connection_ids.length })}
                </span>
                <button type="button" onClick={() => setEditing(alias)} title={t("common.action.edit")} className="w-7 h-7 rounded-lg flex items-center justify-center text-(--t-text-dim) hover:text-(--t-text-primary)">
                  <Icon icon="lucide:pencil" width={13} />
                </button>
                <button type="button" onClick={() => { if (window.confirm(t("snippets.aliases.confirmDelete", { name: alias.name }))) deleteAlias(alias.id); }} title={t("common.action.delete")} className="w-7 h-7 rounded-lg flex items-center justify-center text-(--t-text-dim) hover:text-(--t-danger)">
                  <Icon icon="lucide:trash-2" width={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {editing && <AliasEditor initial={editing === "new" ? null : editing} onSave={saveAlias} onClose={() => setEditing(null)} />}
    </PanelShell>
  );
}
