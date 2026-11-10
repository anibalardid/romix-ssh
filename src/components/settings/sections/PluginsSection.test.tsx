import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import type { PluginManifest } from "@/plugins/api";

const manifest = (id: string, name: string): PluginManifest =>
  ({ id, name, version: "1.0.0", description: "desc", permissions: [], defaultEnabled: true } as PluginManifest);

const loaded = vi.hoisted(() => ({ list: [] as PluginManifest[] }));
const runtime = vi.hoisted(() => ({ setPluginActive: vi.fn() }));
vi.mock("@/plugins/runtime", () => ({
  getLoadedPlugins: () => loaded.list,
  setPluginActive: runtime.setPluginActive,
}));
vi.mock("@/stores/marketplaceStore", () => ({
  useMarketplaceStore: (selector?: (s: { installedMeta: unknown[] }) => unknown) => {
    const state = { installedMeta: [] as unknown[] };
    return selector ? selector(state) : state;
  },
}));
vi.mock("@/utils/platform", () => ({ useIsMobile: () => false }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock("@iconify/react", () => ({ Icon: () => null }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("@/components/shared/Toggle", () => ({
  Toggle: ({ checked, onChange }: { checked: boolean; onChange: () => void }) => (
    <button data-testid="enable-toggle" data-checked={String(checked)} onClick={onChange} />
  ),
}));

import PluginsSection from "@/components/settings/sections/PluginsSection";
import { usePluginRegistryStore } from "@/stores/pluginRegistryStore";

beforeEach(() => {
  runtime.setPluginActive.mockClear();
  usePluginRegistryStore.setState({ overrides: {} });
  loaded.list = [manifest("plugin-monitoring", "System Metrics")];
});
afterEach(cleanup);

test("lists a loaded feature with a toggle and no catalogue", () => {
  render(<PluginsSection />);
  expect(screen.getByText("System Metrics")).toBeTruthy();
  expect(screen.getByTestId("enable-toggle").getAttribute("data-checked")).toBe("true");
  expect(screen.queryByText("settings.plugins.tabs.browse")).toBeNull();
});

test("turning a feature off deactivates it and persists the override", () => {
  render(<PluginsSection />);
  fireEvent.click(screen.getByTestId("enable-toggle"));
  expect(runtime.setPluginActive).toHaveBeenCalledWith("plugin-monitoring", false);
  expect(usePluginRegistryStore.getState().overrides["plugin-monitoring"]).toBe(false);
});
