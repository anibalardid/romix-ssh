import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useUIStore } from "@/stores/uiStore";
import LogoBadge from "@/components/layout/LogoBadge";

const LINKS = [
  { icon: "simple-icons:github", key: "github",        sub: "Source",               href: "https://github.com/anibalardid/romix-ssh" },
  { icon: "lucide:book-open",    key: "documentation", sub: "README.md",            href: "https://github.com/anibalardid/romix-ssh#readme" },
];

export default function AboutSection() {
  const { t } = useTranslation();
  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => setAppVersion("unknown"));
  }, []);

  return (
    <div className="p-6 space-y-6">
      <div className="flex justify-center pt-1 pb-1">
        <LogoBadge size={20} className="shadow-lg" />
      </div>

      {/* App version */}
      <div>
        <h3 className="text-xs font-bold uppercase tracking-widest mb-3 text-(--t-text-dim)">
          {t("settings.about.versionTitle")}
        </h3>
        <div
          className="rounded-lg px-4 py-3 flex items-center gap-3 bg-(--t-bg-elevated) border border-(--t-border)"
        >
          <div>
            <p className="text-sm font-medium text-(--t-text-primary)">RoMix</p>
            <p className="text-xs mt-0.5 text-(--t-text-dim)">
              {appVersion ? `v${appVersion}` : t("settings.about.loading")}
            </p>
          </div>
        </div>
      </div>

      {/* Links */}
      <div>
        <h3 className="text-xs font-bold uppercase tracking-widest mb-3 text-(--t-text-dim)">
          {t("settings.about.linksTitle")}
        </h3>
        <div className="space-y-2">
          {LINKS.map(({ icon, key, sub, href }) => (
            <button
              key={href}
              type="button"
              onClick={() => void openUrl(href)}
              className="w-full text-left rounded-lg px-4 py-3 flex items-center gap-3 bg-(--t-bg-elevated) border border-(--t-border) transition-colors hover:border-(--t-border-hover)"
            >
              <Icon icon={icon} width={20} className="text-(--t-text-primary) shrink-0" />
              <div>
                <p className="text-sm font-medium text-(--t-text-primary)">{t(`settings.about.links.${key}`)}</p>
                <p className="text-xs mt-0.5 text-(--t-text-dim)">{sub}</p>
              </div>
              <Icon icon="lucide:external-link" width={20} className="ml-auto text-(--t-text-dim)" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => useUIStore.getState().openSettings("diagnostics")}
            className="w-full text-left rounded-lg px-4 py-3 flex items-center gap-3 bg-(--t-bg-elevated) border border-(--t-border) transition-colors hover:border-(--t-border-hover)"
          >
            <Icon icon="lucide:bug" width={20} className="text-(--t-text-primary) shrink-0" />
            <p className="text-sm font-medium text-(--t-text-primary)">{t("settings.about.reportBug")}</p>
          </button>
        </div>
      </div>
    </div>
  );
}
