import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AICommandSuggestion, AIProviderId } from "@/services/aiAutocomplete";

export interface AIHistoryEntry {
  id: string;
  requirement: string;
  suggestions: AICommandSuggestion[];
  provider: AIProviderId;
  model: string;
  timestamp: number;
}

interface AIAutocompleteHistoryState {
  entries: AIHistoryEntry[];
  add: (entry: Omit<AIHistoryEntry, "id" | "timestamp">) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const MAX_HISTORY = 100;

export const useAIAutocompleteHistoryStore = create<AIAutocompleteHistoryState>()(
  persist(
    (set) => ({
      entries: [],
      add: (entry) => set((state) => ({
        entries: [{ ...entry, id: crypto.randomUUID(), timestamp: Date.now() }, ...state.entries].slice(0, MAX_HISTORY),
      })),
      remove: (id) => set((state) => ({ entries: state.entries.filter((entry) => entry.id !== id) })),
      clear: () => set({ entries: [] }),
    }),
    { name: "romix-ai-autocomplete-history" },
  ),
);
