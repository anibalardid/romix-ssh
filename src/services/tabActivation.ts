import { findLeaf, firstLeaf, useLayoutStore } from "@/stores/layoutStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useUIStore } from "@/stores/uiStore";

export function activateSessionTab(sessionId: string): void {
  useUIStore.getState().setSftpPanelOpen(false);
  useUIStore.getState().setHomeView(false);
  useLayoutStore.getState().setSplitTabActive(false);
  useSessionStore.getState().setActive(sessionId);
  useUIStore.getState().setActiveNav("terminal");
}

export function activateSplitTabPane(tabId: string, paneId?: string): void {
  useUIStore.getState().setSftpPanelOpen(false);
  useUIStore.getState().setHomeView(false);
  useLayoutStore.getState().activateSplitTab(tabId);
  if (paneId) {
    useLayoutStore.getState().setActivePane(paneId);
    // A maximized sibling would otherwise keep the whole tab and hide the picked pane.
    if (useLayoutStore.getState().maximizedPaneId) useLayoutStore.getState().setMaximized(paneId);
  }
  const layout = useLayoutStore.getState();
  const leaf = findLeaf(layout.root, layout.activePaneId) ?? firstLeaf(layout.root);
  if (leaf) useSessionStore.getState().setActive(leaf.sessionId);
  useUIStore.getState().setActiveNav("terminal");
}

/**
 * Activate the fixed app tabs first, then the visible connection tabs. The
 * dashboard and SFTP occupy slots 1 and 2, so a connection at `index` is
 * addressed by `index + 3`.
 */
export function activateNumberedTab(number: number): boolean {
  const ui = useUIStore.getState();
  if (number === 1) {
    ui.setSftpPanelOpen(false);
    ui.setHomeView(true);
    ui.setActiveNav("hosts");
    useLayoutStore.getState().setSplitTabActive(false);
    return true;
  }
  if (number === 2) {
    ui.setHomeView(false);
    ui.setSftpPanelOpen(true);
    return true;
  }

  const session = useSessionStore.getState().sessions[number - 3];
  if (!session) return false;
  activateSessionTab(session.id);
  return true;
}
