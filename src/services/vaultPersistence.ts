import { invoke } from "@tauri-apps/api/core";
import { useVaultStore, type Vault } from "@/stores/vaultStore";
import {
  mergeVaultSections,
  parseVaultsSection,
  vaultsSectionFrom,
  type VaultsSection,
} from "@/services/vaultSection";

/**
 * Vault records, kept beside the objects they name.
 *
 * The list used to live only in the webview's localStorage, which is scoped to
 * the bundle identifier; connections.json is not. A rebrand that changed the
 * identifier therefore kept every host and lost the vault naming it. The record
 * also moved persist key (`voltius-vaults` → `romix-vaults`) in the same
 * release, which orphaned vaults even where the identifier stayed.
 *
 * The config-dir copy is the durable one. localStorage remains as the boot
 * cache, plus the only home of `selectedVaultIds`, which is device-local.
 */

const LEGACY_KEY = "voltius-vaults";
const LEGACY_MIGRATED_KEY = "romix-legacy-vaults-migrated";

interface LegacyState {
  vaults?: unknown;
  deletedVaults?: unknown;
  selectedVaultIds?: unknown;
}

function isVault(value: unknown): value is Vault {
  const v = value as Partial<Vault> | null;
  return !!v && typeof v.id === "string" && typeof v.name === "string";
}

/** The pre-rename persist entry, read once. */
function readLegacyState(storage: Storage | null): LegacyState | null {
  if (!storage || storage.getItem(LEGACY_MIGRATED_KEY)) return null;
  storage.setItem(LEGACY_MIGRATED_KEY, "1");
  const raw = storage.getItem(LEGACY_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { state?: LegacyState };
    return parsed.state ?? null;
  } catch {
    return null;
  }
}

function applyLegacyState(state: LegacyState): void {
  const store = useVaultStore.getState();
  const legacyVaults = Array.isArray(state.vaults) ? state.vaults.filter(isVault) : [];
  const legacySection = vaultsSectionFrom(
    legacyVaults,
    parseVaultsSection(state.deletedVaults),
  );
  const current = vaultsSectionFrom(store.vaults, store.deletedVaults);
  const merged = mergeVaultSections(current, legacySection).value;
  if (Object.keys(merged).length > 0) store.applySyncedVaults(merged);

  // Keep the vault the old build was showing; a vault arriving from the legacy
  // list alone is selected by applySyncedVaults.
  const selected = Array.isArray(state.selectedVaultIds)
    ? state.selectedVaultIds.filter((id): id is string => typeof id === "string")
    : [];
  if (selected.length > 0) {
    const now = useVaultStore.getState();
    useVaultStore.setState({
      selectedVaultIds: [...new Set([...now.selectedVaultIds, ...selected])],
    });
  }
}

async function readDiskSection(): Promise<VaultsSection | null> {
  try {
    const raw = await invoke<unknown>("vaults_read");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const section = parseVaultsSection(raw);
    return Object.keys(section).length > 0 ? section : null;
  } catch {
    // Not running under Tauri (tests), or the file could not be read. The local
    // copy is still the boot state; the next mutation retries the write.
    return null;
  }
}

async function writeDiskSection(section: VaultsSection): Promise<void> {
  try {
    await invoke("vaults_write", { section });
  } catch {
    // Never let persistence break a rename or a delete.
  }
}

let writeThroughStarted = false;

/** Mirror every later vault change to the config dir, in order. */
function startWriteThrough(): void {
  if (writeThroughStarted) return;
  writeThroughStarted = true;
  let queue = Promise.resolve();
  useVaultStore.subscribe((state, prev) => {
    if (state.vaults === prev.vaults && state.deletedVaults === prev.deletedVaults) return;
    const section = vaultsSectionFrom(state.vaults, state.deletedVaults);
    queue = queue.then(() => writeDiskSection(section));
  });
}

/**
 * Reconcile the boot cache with the durable copy and start write-through.
 * Called once, before the shell renders.
 */
export async function hydrateVaults(): Promise<void> {
  const storage = typeof localStorage === "undefined" ? null : localStorage;
  const legacy = readLegacyState(storage);
  if (legacy) applyLegacyState(legacy);

  const disk = await readDiskSection();
  if (disk) {
    const store = useVaultStore.getState();
    const merged = mergeVaultSections(
      vaultsSectionFrom(store.vaults, store.deletedVaults),
      disk,
    ).value;
    // Never let an empty disk view erase records a previous boot created; the
    // merge already keeps both sides, so applying it is safe either way.
    store.applySyncedVaults(merged);
  } else {
    const store = useVaultStore.getState();
    await writeDiskSection(vaultsSectionFrom(store.vaults, store.deletedVaults));
  }

  startWriteThrough();
}
