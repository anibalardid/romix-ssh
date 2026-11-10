import { useMemo } from "react";
import { useVaultStore } from "@/stores/vaultStore";
import { useTeamStore } from "@/stores/teamStore";
import { useConnectionStore } from "@/stores/connectionStore";
import { useFolderStore } from "@/stores/folderStore";
import { useKeyStore } from "@/stores/keyStore";
import { useIdentityStore } from "@/stores/identityStore";
import { useSnippetStore } from "@/stores/snippetStore";
import { deriveAccessibleVaultIds, deriveOrphanVaultIds, deriveScopedVaultId } from "@/hooks/accessibleVaults";

/** See `deriveOrphanVaultIds`. */
export function useOrphanVaultIds(): string[] {
  const vaults = useVaultStore((s) => s.vaults);
  const teams = useTeamStore((s) => s.teams);
  const connections = useConnectionStore((s) => s.connections);
  const folders = useFolderStore((s) => s.folders);
  const keys = useKeyStore((s) => s.keys);
  const identities = useIdentityStore((s) => s.identities);
  const snippets = useSnippetStore((s) => s.snippets);
  const connectionList = Array.isArray(connections) ? connections : [];
  const folderList = Array.isArray(folders) ? folders : [];
  const keyList = Array.isArray(keys) ? keys : [];
  const identityList = Array.isArray(identities) ? identities : [];
  const snippetList = Array.isArray(snippets) ? snippets : [];

  return useMemo(() => deriveOrphanVaultIds({
    objectVaultIds: [
      ...connectionList.map((o) => o.vault_id),
      ...folderList.map((o) => o.vault_id),
      ...keyList.map((o) => o.vault_id),
      ...identityList.map((o) => o.vault_id),
      ...snippetList.map((o) => o.vault_id),
    ],
    vaults: Array.isArray(vaults) ? vaults : [],
    teams: Array.isArray(teams) ? teams : [],
  }), [connectionList, folderList, keyList, identityList, snippetList, vaults, teams]);
}

/**
 * Returns the subset of selectedVaultIds that are currently accessible.
 * Local-only: personal and local vaults are always accessible, and there is no
 * cloud connection whose absence would hide a vault.
 */
export function useAccessibleVaultIds(): string[] {
  const selectedVaultIds = useVaultStore((s) => s.selectedVaultIds);
  const vaults = useVaultStore((s) => s.vaults);
  const teams = useTeamStore((s) => s.teams);
  const orphanVaultIds = useOrphanVaultIds();

  return useMemo(() => deriveAccessibleVaultIds({
    selectedVaultIds,
    vaults,
    teams,
    cloudActive: false,
    orphanVaultIds,
  }), [selectedVaultIds, vaults, teams, orphanVaultIds]);
}

/**
 * The vault the page root currently stands for, or null when several vaults are
 * on screen. See `deriveScopedVaultId`.
 */
export function useScopedVaultId(): string | null {
  const selectedVaultIds = useVaultStore((s) => s.selectedVaultIds);
  const vaults = useVaultStore((s) => s.vaults);
  const accessibleVaultIds = useAccessibleVaultIds();

  return useMemo(
    () => deriveScopedVaultId({ selectedVaultIds, vaults, accessibleVaultIds }),
    [selectedVaultIds, vaults, accessibleVaultIds],
  );
}
