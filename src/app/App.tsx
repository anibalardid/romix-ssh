import { useEffect, useState } from "react";
import DesktopShell from "@/components/layout/DesktopShell";
import MobileShell from "@/components/mobile/MobileShell";
import { isMobileOs, usePlatform } from "@/utils/platform";
import SplashScreen from "@/components/layout/SplashScreen";
import SettingsModal from "@/components/settings/SettingsModal";
import { ImportExportModal } from "@/components/import-export/ImportExportModal";
import { SnippetVariableModal } from "@/components/terminal/SnippetVariableModal";
import { PendingSequenceModal } from "@/components/terminal/PendingSequenceModal";
import { useKeyboard } from "@/hooks/useKeyboard";
import { useInputUndo } from "@/hooks/useInputUndo";
import { useSessionExpiration } from "@/hooks/useSessionExpiration";
import { useApplyTheme } from "@/hooks/useApplyTheme";
import { useThemeAutomation } from "@/hooks/useThemeAutomation";
import { useApplyUiScale } from "@/hooks/useApplyUiScale";
import { useCoreOmniCommands } from "@/hooks/useCoreOmniCommands";
import { useImportExportContributions } from "@/hooks/useImportExportContributions";
import { useMcpServerSync } from "@/hooks/useMcpServerSync";
import { useChangelogAutoOpen } from "@/hooks/useChangelogAutoOpen";
import { useSnippetStore } from "@/stores/snippetStore";
import { injectPendingSnippet } from "@/services/snippetPendingInject";
import { initUpdaterListener } from "@/services/updater";
import { restoreWorkspaceOnLaunch } from "@/stores/workspaceRestore";
import { startNetworkWatch } from "@/stores/reconnectBackoff";
import { startAIConfigurationSync } from "@/stores/aiAutocompleteStore";
import { startDeepLinks } from "@/services/deepLink";
import { NotificationToastContainer } from "@/components/notifications/NotificationToastContainer";
import ThemeCreator from "@/components/theme-creator/ThemeCreator";
import WhatsNewModal from "@/components/changelog/WhatsNewModal";
import { DeepLinkConfirmModal } from "@/components/terminal/DeepLinkConfirmModal";
import { PersistentSessionPicker } from "@/components/terminal/PersistentSessionPicker";
import { CloseTabPrompt } from "@/components/terminal/CloseTabPrompt";
import { useDeepLinkStore } from "@/stores/deepLinkStore";
import { GlobalTransferQueue } from "@/components/filetransfer/GlobalTransferQueue";

function App() {
  const [ready, setReady] = useState(false);
  useKeyboard();
  useInputUndo();
  useSessionExpiration();
  useApplyTheme();
  useThemeAutomation();
  useApplyUiScale();
  useCoreOmniCommands();
  useImportExportContributions();
  useMcpServerSync();
  useChangelogAutoOpen();
  useEffect(() => { initUpdaterListener(); }, []);
  useEffect(() => startDeepLinks(), []);
  useEffect(() => startNetworkWatch(), []);
  useEffect(() => startAIConfigurationSync(), []);
  useEffect(() => {
    if (ready) {
      useDeepLinkStore.getState().setReady(true);
      void restoreWorkspaceOnLaunch();
    }
  }, [ready]);
  const platform = usePlatform();
  const globalPendingInject = useSnippetStore((s) => s.globalPendingInject);
  const setGlobalPendingInject = useSnippetStore((s) => s.setGlobalPendingInject);

  if (!ready) {
    return <SplashScreen onReady={() => setReady(true)} />;
  }

  if (platform === null) return null;
  const isMobileShell = isMobileOs(platform);

  return (
    <div className="chrome-frame h-full w-full flex flex-col overflow-hidden animate-fadeIn">
      {isMobileShell ? <MobileShell /> : <DesktopShell />}
      <SettingsModal />
      <ImportExportModal />

      <NotificationToastContainer />
      <ThemeCreator />
      <WhatsNewModal />
      <DeepLinkConfirmModal />
      <PersistentSessionPicker />
      <CloseTabPrompt />
      <GlobalTransferQueue />

      {/* Global snippet variable modal — triggered from OmniSearch, the
          snippets page and the mobile snippet list */}
      {globalPendingInject && (
        <SnippetVariableModal
          snippetName={globalPendingInject.snippet.name}
          partialTemplate={globalPendingInject.partialTemplate}
          userVars={globalPendingInject.userVars}
          initialValues={globalPendingInject.initialValues}
          onInject={(resolvedText, execute) => {
            void injectPendingSnippet(globalPendingInject, resolvedText, execute);
            setGlobalPendingInject(null);
          }}
          onClose={() => setGlobalPendingInject(null)}
        />
      )}

      {/* Global snippet sequence variable modal */}
      <PendingSequenceModal />
    </div>
  );
}

export default App;
