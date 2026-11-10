import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Alias, AliasFormData } from "@/types";
import { isValidAliasName } from "@/services/aliases";

interface AliasStore {
  aliases: Alias[];
  createAlias: (data: AliasFormData) => Alias;
  updateAlias: (id: string, data: AliasFormData) => void;
  deleteAlias: (id: string) => void;
}

function buildAlias(data: AliasFormData, previous?: Alias): Alias {
  const name = data.name.trim();
  const command = data.command.trim();
  if (!isValidAliasName(name) || !command) throw new Error("Invalid alias definition");
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? crypto.randomUUID(),
    name,
    command,
    connection_ids: [...new Set(data.connection_ids)],
    vault_id: data.vault_id ?? previous?.vault_id ?? "personal",
    created_at: previous?.created_at ?? now,
    updated_at: now,
  };
}

export const useAliasStore = create<AliasStore>()(
  persist(
    (set, get) => ({
      aliases: [],

      createAlias: (data) => {
        const alias = buildAlias(data);
        if (get().aliases.some((x) => x.name === alias.name && x.vault_id === alias.vault_id)) {
          throw new Error(`An alias named "${alias.name}" already exists`);
        }
        set((s) => ({ aliases: [alias, ...s.aliases] }));
        return alias;
      },

      updateAlias: (id, data) => {
        const previous = get().aliases.find((x) => x.id === id);
        if (!previous) return;
        const alias = buildAlias(data, previous);
        if (get().aliases.some((x) => x.id !== id && x.name === alias.name && x.vault_id === alias.vault_id)) {
          throw new Error(`An alias named "${alias.name}" already exists`);
        }
        set((s) => ({ aliases: s.aliases.map((x) => x.id === id ? alias : x) }));
      },

      deleteAlias: (id) => set((s) => ({ aliases: s.aliases.filter((x) => x.id !== id) })),
    }),
    {
      name: "romix-aliases",
      merge: (persisted, current) => ({
        ...current,
        ...(persisted as Partial<AliasStore>),
        aliases: ((persisted as Partial<AliasStore>).aliases ?? []).map((alias) => ({
          ...alias,
          connection_ids: alias.connection_ids ?? [],
          vault_id: alias.vault_id ?? "personal",
        })),
      }),
    },
  ),
);
