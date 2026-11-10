import { useTranslation } from "react-i18next";
import { Icon } from "@iconify/react";
import { Toggle } from "@/components/shared/Toggle";
import { usePluginRegistryStore } from "@/stores/pluginRegistryStore";
import { useMarketplaceStore } from "@/stores/marketplaceStore";
import { getLoadedPlugins, setPluginActive } from "@/plugins/runtime";
import { pluginDefaultEnabled } from "@/plugins/pluginDefaultEnabled";
import { catalogIcon } from "@/plugins/catalogIcon";
import { useIsMobile } from "@/utils/platform";
import { visiblePlugins } from "@/components/settings/settingsMobileCore";

/** Bundled features, on or off. No catalogue, no install. */
export default function PluginsSection() {
  const { t } = useTranslation();
  const overrides = usePluginRegistryStore((s) => s.overrides);
  const setEnabled = usePluginRegistryStore((s) => s.setEnabled);
  const installedMeta = useMarketplaceStore((s) => s.installedMeta);
  const isMobile = useIsMobile();

  const rows = visiblePlugins(
    getLoadedPlugins().map((manifest) => ({ manifest })),
    isMobile,
  ).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-2">
      {rows.length === 0 && (
        <p className="text-sm text-(--t-text-dim)">{t("settings.plugins.installed.noneInstalled")}</p>
      )}
      {rows.map(({ manifest }) => {
        const enabled = overrides[manifest.id] ?? pluginDefaultEnabled(manifest, installedMeta);
        return (
          <div
            key={manifest.id}
            className="flex items-center gap-3 rounded-xl px-4 py-3 bg-(--t-bg-card)"
            style={{
              border: `1px solid ${enabled ? "var(--t-border-hover)" : "var(--t-border)"}`,
              opacity: enabled ? 1 : 0.6,
            }}
          >
            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-(--t-bg-elevated) border border-(--t-border)">
              <Icon
                icon={catalogIcon(manifest.icon, "lucide:puzzle")}
                width={15}
                style={{ color: enabled ? "var(--t-accent)" : "var(--t-text-dim)" }}
              />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate text-(--t-text-primary)">{manifest.name}</p>
              {manifest.description && (
                <p className="text-xs mt-0.5 truncate text-(--t-text-dim)">{manifest.description}</p>
              )}
            </div>
            <Toggle
              checked={enabled}
              onChange={() => {
                setPluginActive(manifest.id, !enabled);
                void setEnabled(manifest.id, !enabled);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
