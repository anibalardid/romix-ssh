import { getMyUserId } from "@/services/teamService";
import { useTeamStore } from "@/stores/teamStore";
import { useVaultStore } from "@/stores/vaultStore";
import { resolveCan, type Permission } from "@/services/permissions";
import { deriveOrphanVaultIds } from "@/hooks/accessibleVaults";
import { useConnectionStore } from "@/stores/connectionStore";
import { useFolderStore } from "@/stores/folderStore";
import { useKeyStore } from "@/stores/keyStore";
import { useIdentityStore } from "@/stores/identityStore";
import { useSnippetStore } from "@/stores/snippetStore";

/**
 * `resolveCan` bound to the live stores, for code that runs outside React.
 *
 * The user id cannot be read synchronously, so callers that already hold one
 * pass it; an empty string makes `resolveCan` pessimistic about team vaults,
 * which is the safe direction.
 */
export function canFromStores(myUserId: string): (permission: Permission, vaultId: string) => boolean {
  const { teams, membersByTeam, rolesByTeam } = useTeamStore.getState();
  const vaults = useVaultStore.getState().vaults;
  const orphanVaultIds = deriveOrphanVaultIds({
    objectVaultIds: [
      ...useConnectionStore.getState().connections.map((o) => o.vault_id),
      ...useFolderStore.getState().folders.map((o) => o.vault_id),
      ...useKeyStore.getState().keys.map((o) => o.vault_id),
      ...useIdentityStore.getState().identities.map((o) => o.vault_id),
      ...useSnippetStore.getState().snippets.map((o) => o.vault_id),
    ],
    vaults,
    teams,
  });
  return (permission, vaultId) =>
    resolveCan({ myUserId, teams, membersByTeam, rolesByTeam, vaults, orphanVaultIds }, permission, vaultId);
}

/** `canFromStores` for callers that can await the user id themselves. */
export async function canFromStoresAsync(): Promise<(permission: Permission, vaultId: string) => boolean> {
  const myUserId = (await getMyUserId().catch(() => null)) ?? "";
  return canFromStores(myUserId);
}
