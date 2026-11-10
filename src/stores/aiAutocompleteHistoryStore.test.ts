import { beforeEach, describe, expect, it } from "vitest";
import { useAIAutocompleteHistoryStore } from "./aiAutocompleteHistoryStore";

const entry = {
  requirement: "list running services",
  suggestions: [{ description: "List services", command: "systemctl list-units" }],
  provider: "openai" as const,
  model: "gpt-5-codex",
};

describe("AI Autocomplete history", () => {
  beforeEach(() => useAIAutocompleteHistoryStore.getState().clear());

  it("keeps generated requests and suggestions in newest-first order", () => {
    const store = useAIAutocompleteHistoryStore.getState();
    store.add(entry);
    store.add({ ...entry, requirement: "show disk usage" });

    const entries = useAIAutocompleteHistoryStore.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0].requirement).toBe("show disk usage");
    expect(entries[1].suggestions[0].command).toBe("systemctl list-units");
  });
});
