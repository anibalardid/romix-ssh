import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

const { fetchCatalog } = await import("./snippetCatalogFetch");

const body = JSON.stringify({
  version: 1,
  entries: [{ id: "e1", kind: "snippet", name: "N", tags: [], snippets: [{ name: "N", tags: [], favorite: false, only_for_connection_tags: [], only_for_distros: [], steps: [] }] }],
});

beforeEach(() => {
  invoke.mockReset();
});

describe("fetchCatalog", () => {
  it("reads a previously saved copy", async () => {
    invoke.mockResolvedValue(body);

    const result = await fetchCatalog();

    expect(result.entries.map(e => e.id)).toEqual(["e1"]);
    expect(result.fromCache).toBe(true);
  });

  it("throws when nothing is saved", async () => {
    invoke.mockRejectedValue(new Error("no such file"));

    await expect(fetchCatalog()).rejects.toThrow();
  });
});
