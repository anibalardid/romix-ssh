import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendSessionInput: vi.fn(async () => {}) }));
vi.mock("@/services/sessionInput", () => mocks);

import { applyAliasesToSession } from "./aliasAutoApply";
import { useAliasStore } from "@/stores/aliasStore";

describe("applyAliasesToSession", () => {
  beforeEach(() => {
    mocks.sendSessionInput.mockClear();
    useAliasStore.setState({ aliases: [
      { id: "a1", name: "ll", command: "ls -lah", connection_ids: ["host-1"], vault_id: "personal", created_at: "", updated_at: "" },
      { id: "a2", name: "gs", command: "git status", connection_ids: ["host-2"], vault_id: "personal", created_at: "", updated_at: "" },
    ] });
  });

  it("sends only aliases selected for the connected host", async () => {
    await expect(applyAliasesToSession("host-1", "session-1", "ssh")).resolves.toBe(true);
    expect(mocks.sendSessionInput).toHaveBeenCalledWith(
      "session-1",
      "ssh",
      new TextEncoder().encode("alias ll='ls -lah'\n"),
    );
  });

  it("does not write when the host has no selected aliases", async () => {
    await expect(applyAliasesToSession("host-3", "session-3", "ssh")).resolves.toBe(false);
    expect(mocks.sendSessionInput).not.toHaveBeenCalled();
  });
});
