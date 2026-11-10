import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "@iconify/react";
import { useUIStore } from "@/stores/uiStore";
import { useSessionStore } from "@/stores/sessionStore";
import { useThemeStore } from "@/stores/themeStore";
import { useRipple } from "@/hooks/useRipple";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { usePfToastBridge } from "@/hooks/usePfToastBridge";
import { NewSessionPopover } from "@/components/layout/NewSessionPopover";
import { clearTitlebarDropTarget, useDragStore } from "@/stores/dragStore";
import { useMcpOwnershipStore } from "@/stores/mcpOwnershipStore";
import { McpMark, mcpOwnerTitle } from "@/components/shared/McpMark";
import { findLeaf, firstLeaf, getPaneSessionIds, useLayoutStore } from "@/stores/layoutStore";
import { shouldSuppressDragClick } from "@/components/panes/usePaneDragController";
import { mergeTitlebarItems } from "@/utils/titlebarOrder";
import { useAllConnections } from "@/hooks/useAllConnections";
import { useStatusBarContributions } from "@/hooks/useStatusBarContributions";
import { ContextMenu, useContextMenu, type ContextMenuItem } from "@/components/shared/ContextMenu";
import { closeSession, requestCloseTab } from "@/services/closeSession";
import { activateSessionTab, activateSplitTabPane } from "@/services/tabActivation";
import { pinHostList } from "@/services/hostStack";
import { sessionMenuItems, pinListExtra } from "@/utils/sessionMenuItems";
import { InlineNameEditor } from "@/components/shared/InlineNameEditor";
import { sessionStatusTone } from "@/utils/statusTone";
import { sessionLabel, splitTabLabel } from "@/utils/sessionLabel";
import { focusSession } from "@/hooks/useTerminal";
import { splitTabMenuItems } from "@/utils/splitTabMenuItems";
import { fadeMask, useTabStripScroll } from "@/hooks/useTabStripScroll";
import { TitlebarTab, sessionTabIcon, tabSurfaceStyle } from "@/components/layout/TitlebarTab";
import { StackTab } from "@/components/layout/StackTab";
import { buildTitlebarItems, stackGroupKey, titlebarKeyGroupOf, visibleTitlebarKeys } from "@/utils/titlebarItems";
import { useToggle } from "@/stores/toggleSettingsStore";
import { useLastActiveByHost, useSessionTabHandlers } from "@/hooks/useTitlebarTabState";

const appWindow = getCurrentWindow();

export default function TitleBar() {
  const { t } = useTranslation();
  const setActiveNav = useUIStore((s) => s.setActiveNav);
  const setHomeView = useUIStore((s) => s.setHomeView);
  const homeView = useUIStore((s) => s.homeView);
  const activeNav = useUIStore((s) => s.activeNav);
  const rightPanelOpen = useUIStore((s) => s.rightPanelOpen);
  const setRightPanelOpen = useUIStore((s) => s.setRightPanelOpen);
  const toggleRightPanel = useUIStore((s) => s.toggleRightPanel);
  const sftpPanelOpen = useUIStore((s) => s.sftpPanelOpen);
  const setSftpPanelOpen = useUIStore((s) => s.setSftpPanelOpen);
  const hostPanelPinned = useUIStore((s) => s.hostPanelPinned);
  const setHostPanelPinned = useUIStore((s) => s.setHostPanelPinned);
  const [grouped] = useToggle("group-tabs-by-host");
  const activeThemeName = useThemeStore((s) => s.getActiveTheme().name);
  const { sessions, activeSessionId } = useSessionStore();
  const connections = useAllConnections();
  const splitTabs = useLayoutStore((s) => s.splitTabs);
  const activeSplitTabId = useLayoutStore((s) => s.activeSplitTabId);
  const splitTabActive = useLayoutStore((s) => s.splitTabActive);
  const closeSplitTab = useLayoutStore((s) => s.closeSplitTab);
  const titlebarOrder = useLayoutStore((s) => s.titlebarOrder);
  const syncTitlebarOrder = useLayoutStore((s) => s.syncTitlebarOrder);
  const isDraggingTitlebarItem = useDragStore((s) => s.isDragging && s.dragType === "tab");
  const isDraggingPane = useDragStore((s) => s.isDragging && s.dragType === "pane");
  const draggedSessionId = useDragStore((s) => s.sessionId);
  const dropTarget = useDragStore((s) => s.dropTarget);
  const titlebarDropActive = isDraggingPane && dropTarget?.type === "titlebar";
  const titleBarItems = useStatusBarContributions("titlebar.right");
  const mcpOwners = useMcpOwnershipStore((s) => s.owners);
  const mcpBusy = useMcpOwnershipStore((s) => s.busy);

  usePfToastBridge();

  const { pos: tabMenuPos, open: openTabMenu, close: closeTabMenu } = useContextMenu();
  const [menuTarget, setMenuTarget] = useState<{ kind: "session" | "split"; id: string } | null>(null);
  const [menuExtras, setMenuExtras] = useState<ContextMenuItem[]>([]);
  const [showTabNumbers, setShowTabNumbers] = useState(false);
  // The tab being renamed in place. Its label becomes an input; committing an
  // empty name clears it, so the tab falls back to its connection again.
  const [renaming, setRenaming] = useState<{ kind: "session" | "split"; id: string } | null>(null);
  const isRenaming = (kind: "session" | "split", id: string) =>
    renaming?.kind === kind && renaming.id === id;
  /**
   * A click on the label renames — but only on the tab the user is already on,
   * so clicking a background tab still just switches to it, and not on the
   * click that ends a drag.
   */
  const startRenameFromLabel = (
    e: React.MouseEvent,
    isActiveTab: boolean,
    target: { kind: "session" | "split"; id: string },
  ) => {
    if (!isActiveTab || shouldSuppressDragClick()) return;
    e.stopPropagation();
    setRenaming(target);
  };

  // Closing the editor must not leave the keyboard on nothing: the terminal
  // the user was working in takes focus back.
  const endRename = (sessionId: string | undefined) => {
    setRenaming(null);
    if (sessionId) focusSession(sessionId);
  };
  const menuSession = menuTarget?.kind === "session" ? sessions.find((s) => s.id === menuTarget.id) ?? null : null;
  const menuSplitTab = menuTarget?.kind === "split" ? splitTabs.find((tab) => tab.id === menuTarget.id) ?? null : null;

  const showTerminal = activeSessionId !== null && sessions.length > 0 && activeNav === "terminal" && !sftpPanelOpen;
  const isHomeActive = homeView && !sftpPanelOpen;
  const isVaultCompact = !isHomeActive && sessions.length > 0;

  const activeSession = sessions.find((s) => s.id === activeSessionId);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt" || e.key === "Meta") setShowTabNumbers(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt" || e.key === "Meta") setShowTabNumbers(false);
    };
    const onBlur = () => setShowTabNumbers(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const lastActiveByHost = useLastActiveByHost(activeSession, sessions);
  const pinnedHost = hostPanelPinned && activeNav === "terminal" && !sftpPanelOpen && activeSession ? stackGroupKey(activeSession) : null;

  const isSftpCompact = !sftpPanelOpen && sessions.length > 0;
  const draggedSession = titlebarDropActive ? sessions.find((session) => session.id === draggedSessionId) : null;
  const visibleItemKeys = visibleTitlebarKeys(sessions, splitTabs);
  const orderedItemKeys = mergeTitlebarItems(titlebarOrder, visibleItemKeys);
  const titlebarItems = buildTitlebarItems(orderedItemKeys, sessions, splitTabs, grouped);

  const activeItemKey = activeNav !== "terminal" || sftpPanelOpen
    ? null
    : splitTabActive ? `split:${activeSplitTabId}` : `session:${activeSessionId}`;
  const tabStrip = useTabStripScroll(`${activeItemKey}|${visibleItemKeys.length}`);
  const isDraggingIntoTitlebar = isDraggingTitlebarItem || isDraggingPane;

  useEffect(() => {
    if (!isDraggingIntoTitlebar) tabStrip.stopAutoScroll();
  }, [isDraggingIntoTitlebar, tabStrip.stopAutoScroll]);

  useEffect(() => {
    syncTitlebarOrder(visibleItemKeys, grouped ? titlebarKeyGroupOf : undefined);
  }, [syncTitlebarOrder, visibleItemKeys.join("|"), grouped]);

  // Ensure the user never gets stuck on an empty terminal view.
  // When all sessions are gone, fall back to Vaults.
  useEffect(() => {
    if (sessions.length === 0 && activeNav === "terminal") {
      setActiveNav("hosts");
    }
  }, [sessions.length, activeNav, setActiveNav]);

  const handleTabClick = (sessionId: string) => {
    if (shouldSuppressDragClick()) return;
    activateSessionTab(sessionId);
  };

  const closeTabById = (sessionId: string) => {
    requestCloseTab(sessionId);
  };

  const handleTabClose = (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    closeTabById(sessionId);
  };

  const sessionTabHandlers = useSessionTabHandlers({
    t, isRenaming, handleTabClick, handleTabClose, startRenameFromLabel, setRenaming, setMenuTarget, setMenuExtras, openTabMenu, endRename,
  });
  const stackTabProps = { sessions, connections, activeSessionId, activeNav, sftpPanelOpen, splitTabActive, setHostPanelPinned, lastActiveByHost, buildHandlers: sessionTabHandlers };

  const handleUnifiedTabClick = (tabId: string, paneId?: string) => {
    if (shouldSuppressDragClick()) return;
    activateSplitTabPane(tabId, paneId);
  };

  const closeUnifiedTab = (tabId: string) => {
    const tab = useLayoutStore.getState().splitTabs.find((candidate) => candidate.id === tabId);
    const ids = tab ? getPaneSessionIds(tab.root) : [];
    closeSplitTab(tabId);
    ids.forEach((id) => closeSession(id));
    if (sessions.length <= ids.length) setActiveNav("hosts");
  };

  const handleUnifiedTabClose = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    closeUnifiedTab(tabId);
  };

  const handleDragRegionMouseDown = (e: React.MouseEvent) => {
    // Left button only — other buttons handed the gesture to the window manager,
    // which swallowed the release.
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (!target.closest('button, a, input, [role="button"]')) {
      appWindow.startDragging();
    }
  };

  const handleDragRegionDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, a, input, [role=\"button\"]")) return;
    void appWindow.toggleMaximize();
  };

  const updateTitlebarDropTarget = (e: React.MouseEvent<HTMLDivElement>) => {
    const drag = useDragStore.getState();
    if (drag.dragType !== "pane" && drag.dragType !== "tab") return;
    if (drag.fromStackList) return;
    tabStrip.autoScrollNear(e.clientX);
    const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-titlebar-key]");
    if (!tab || !e.currentTarget.contains(tab)) {
      useDragStore.getState().setDropTarget({ type: "titlebar", targetKey: null, placement: "after" });
      return;
    }
    const rect = tab.getBoundingClientRect();
    useDragStore.getState().setDropTarget({
      type: "titlebar",
      targetKey: tab.dataset.titlebarKey ?? null,
      placement: e.clientX < rect.left + rect.width / 2 ? "before" : "after",
    });
  };

  const renderMcpBar = (key: string, sessionIds: string[]) => {
    const owners = sessionIds.map((id) => mcpOwners[id]).filter((o) => o !== undefined);
    const busy = sessionIds.some((id) => (mcpBusy[id] ?? 0) > 0);
    if (owners.length === 0 && !busy) return null;
    // Orphaned only if every owned session in this tab lost its client; an unowned,
    // merely-busy session (a live call against a user-opened session) is not an orphan.
    const disconnected = owners.length > 0 && owners.every((o) => o.clientId === null);
    return <McpMark variant="rail" testId={`mcp-bar-${key}`} busy={busy} disconnected={disconnected} />;
  };

  const mcpTooltip = (sessionIds: string[]): string | undefined =>
    mcpOwnerTitle(
      sessionIds.map((id) => mcpOwners[id]).find((o) => o !== undefined),
      t,
      {
        known: "panes.header.mcpTooltip",
        unknown: "panes.header.mcpTooltipUnknown",
        disconnected: "panes.header.mcpTooltipDisconnected",
      },
    );

  const renderTitlebarDropCue = (itemKey: string | null, placement: "before" | "after") => {
    if (dropTarget?.type !== "titlebar" || dropTarget.targetKey !== itemKey || (dropTarget.placement ?? "after") !== placement) return null;
    if (titlebarDropActive && draggedSession) return <DetachedPanePreview key={`preview-${itemKey ?? "end"}-${placement}`} session={draggedSession} />;
    if (!isDraggingTitlebarItem) return null;
    return <div key={`marker-${itemKey ?? "end"}-${placement}`} className="h-7 w-0.5 rounded-full shrink-0 bg-(--t-accent)" />;
  };

  return (
    <div
      onMouseDown={handleDragRegionMouseDown}
      onDoubleClick={handleDragRegionDoubleClick}
      className="flex items-center h-[4.133rem] shrink-0 select-none bg-transparent"
    >
      {/* Tabs row */}
      <div
        className="flex items-center flex-1 h-full gap-1.5 px-1 min-w-0"
      >
        {/* Home/dashboard button */}
        <button
          onClick={() => {
            setSftpPanelOpen(false);
            setHomeView(true);
            setActiveNav("hosts");
          }}
          className="flex items-center gap-2.5 h-9 shrink-0 transition-all"
          style={{
            marginLeft: "0.75rem",
            background: isHomeActive ? "var(--t-vault-tab-active-bg)" : "var(--t-vault-tab-bg)",
            color: isHomeActive ? "var(--t-text-primary)" : "var(--t-text-secondary)",
            borderRadius: "0.667rem",
            padding: isVaultCompact ? "0 0.667rem" : "0 1.067rem",
          }}
          onMouseEnter={(e) => {
            if (!isHomeActive) (e.currentTarget as HTMLButtonElement).style.background = "var(--t-vault-tab-active-bg)";
          }}
          onMouseLeave={(e) => {
            if (!isHomeActive) {
              (e.currentTarget as HTMLButtonElement).style.color = "var(--t-text-secondary)";
              (e.currentTarget as HTMLButtonElement).style.background = "var(--t-vault-tab-bg)";
            }
          }}
        >
          <TabNumber visible={showTabNumbers} value={1} />
          <Icon icon="lucide:house" width={20} />
          {!isVaultCompact && <span>{t("layout.vaultSidebar.home")}</span>}
        </button>

        {/* SFTP button */}
        <button
          onClick={() => {
            const nextOpen = !sftpPanelOpen;
            if (nextOpen) setRightPanelOpen(false);
            setSftpPanelOpen(nextOpen);
          }}
          className="flex items-center gap-2.5 h-9 shrink-0 transition-all"
          style={{
            background: sftpPanelOpen ? "var(--t-vault-tab-active-bg)" : "var(--t-vault-tab-bg)",
            color: sftpPanelOpen ? "var(--t-text-primary)" : "var(--t-text-secondary)",
            borderRadius: "0.667rem",
            padding: isSftpCompact ? "0 0.667rem" : "0 1.067rem",
          }}
          title={t("layout.titleBar.sftpTitle")}
          onMouseEnter={(e) => {
            if (!sftpPanelOpen) {
              (e.currentTarget as HTMLButtonElement).style.background = "var(--t-vault-tab-active-bg)";
            }
          }}
          onMouseLeave={(e) => {
            if (!sftpPanelOpen) {
              (e.currentTarget as HTMLButtonElement).style.color = "var(--t-text-secondary)";
              (e.currentTarget as HTMLButtonElement).style.background = "var(--t-vault-tab-bg)";
            }
          }}
        >
          <TabNumber visible={showTabNumbers} value={2} />
          <Icon icon="lucide:folder-closed" width={20} />
          {!isSftpCompact && <span>{t("layout.titleBar.sftp")}</span>}
        </button>

        {/* Separator */}
        {sessions.length > 0 && (
          <div className="shrink-0 w-px h-[1.667rem] bg-(--t-bg-card-hover)" />
        )}

        <div
          className="flex items-center gap-1.5 flex-1 h-full min-w-0 rounded-xl transition-colors"
          style={{
            background: titlebarDropActive
              ? "color-mix(in srgb, var(--t-accent) 10%, transparent)"
              : undefined,
          }}
          onMouseEnter={updateTitlebarDropTarget}
          onMouseMove={updateTitlebarDropTarget}
          onMouseLeave={() => {
            tabStrip.stopAutoScroll();
            clearTitlebarDropTarget();
          }}
        >
        <div
          ref={tabStrip.ref}
          className="flex items-center gap-1.5 h-full min-w-0 overflow-x-auto scrollbar-none"
          style={fadeMask(tabStrip.overflow)}
        >
        {titlebarItems.map((item, itemIndex) => {
          const tabNumber = itemIndex + 3;
          if (item.type === "split") {
            const tab = item.tab;
            const tabSessionIds = getPaneSessionIds(tab.root);
            const tabActiveLeaf = findLeaf(tab.root, tab.activePaneId) ?? firstLeaf(tab.root);
            const tabActiveSession = tabActiveLeaf ? sessions.find((session) => session.id === tabActiveLeaf.sessionId) : null;
            const isActiveSplitTab = splitTabActive && activeSplitTabId === tab.id && activeNav === "terminal" && !sftpPanelOpen;
            const splitTabTitle = t("layout.titleBar.unifiedSplitTab");
            const splitTabMcpTooltip = mcpTooltip(tabSessionIds);

            return (
              <div key={item.key} className="contents">
                {renderTitlebarDropCue(item.key, "before")}
                {isRenaming("split", tab.id) ? (
                  <div
                    data-titlebar-key={item.key}
                    className="relative flex items-center gap-2 h-9 px-2 rounded-xl text-base font-medium-bold shrink-0 overflow-hidden"
                    style={tabSurfaceStyle(isActiveSplitTab)}
                  >
                    <TabNumber visible={showTabNumbers} value={tabNumber} />
                    <Icon icon="lucide:layout-dashboard" width={18} />
                    <InlineNameEditor
                      value={splitTabLabel(tab, tabActiveSession ?? undefined, t("layout.titleBar.splitFallback"))}
                      ariaLabel={t("layout.titleBar.renameTab")}
                      onCommit={(name) => { useLayoutStore.getState().renameSplitTab(tab.id, name); endRename(tabActiveSession?.id); }}
                      onCancel={() => endRename(tabActiveSession?.id)}
                    />
                  </div>
                ) : (
                <button
                  data-titlebar-key={item.key}
                  data-strip-active={isActiveSplitTab}
                  onClick={() => handleUnifiedTabClick(tab.id)}
                  onContextMenu={(e) => { setMenuTarget({ kind: "split", id: tab.id }); openTabMenu(e); }}
                  onDoubleClick={() => setRenaming({ kind: "split", id: tab.id })}
                  onPointerDown={(e) => {
                    if (e.button === 0) useDragStore.getState().beginSplitTabDrag(tab.id, e.clientX, e.clientY);
                    if (e.button === 1) { e.preventDefault(); handleUnifiedTabClose(e, tab.id); }
                  }}
                  className="group relative flex items-center gap-2 h-9 px-2 rounded-xl text-base font-medium-bold shrink-0 transition-all overflow-hidden"
                  title={splitTabMcpTooltip ? `${splitTabTitle}\n${splitTabMcpTooltip}` : splitTabTitle}
                  style={tabSurfaceStyle(isActiveSplitTab)}
                >
                  {renderMcpBar(tab.id, tabSessionIds)}
                  <TabNumber visible={showTabNumbers} value={tabNumber} />
                  <Icon icon="lucide:layout-dashboard" width={18} />
                  <span
                    className="max-w-[140px] truncate"
                    onClick={(e) => startRenameFromLabel(e, isActiveSplitTab, { kind: "split", id: tab.id })}
                  >
                    {splitTabLabel(tab, tabActiveSession ?? undefined, t("layout.titleBar.splitFallback"))}{tabSessionIds.length > 1 ? t("layout.titleBar.splitCountSuffix", { count: tabSessionIds.length - 1 }) : ""}
                  </span>
                  <span
                    onClick={(e) => handleUnifiedTabClose(e, tab.id)}
                    className="ml-0.5 opacity-0 group-hover:opacity-100 transition-opacity rounded-sm p-0.5"
                    style={{ color: isActiveSplitTab ? "var(--t-tab-active-text)" : "var(--t-text-muted)" }}
                    onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.color = "var(--t-status-error)"; }}
                    onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.color = isActiveSplitTab ? "var(--t-tab-active-text)" : "var(--t-text-muted)"; }}
                  >
                    <span className="[&_path]:stroke-[2.1]"><Icon icon="lucide:x" width={20} /></span>
                  </span>
                </button>
                )}
                {renderTitlebarDropCue(item.key, "after")}
              </div>
            );
          }

          if (item.type === "stack") {
            return (
              <div key={item.key} className="contents">
                {renderTitlebarDropCue(item.key, "before")}
                <StackTab
                  itemKey={item.key}
                  groupKey={item.groupKey}
                  members={item.members}
                  mcpBar={renderMcpBar(item.key, item.members.map((m) => m.id))}
                  title={mcpTooltip(item.members.map((m) => m.id))}
                  tabNumber={tabNumber}
                  showTabNumber={showTabNumbers}
                  panelShowsThisHost={pinnedHost === item.groupKey}
                  {...stackTabProps}
                />
                {renderTitlebarDropCue(item.key, "after")}
              </div>
            );
          }

          const session = item.session;
          const isActive = session.id === activeSessionId && activeNav === "terminal" && !sftpPanelOpen && !splitTabActive;
          const panelShowsThisSession = pinnedHost === stackGroupKey(session);
          const statusTone = sessionStatusTone(session.status);
          const connection = connections.find((c) => c.id === session.connectionId);
          const tabIcon = sessionTabIcon(session, connection, isActive, statusTone);

          return (
            <div key={item.key} className="contents">
              {renderTitlebarDropCue(item.key, "before")}
              <TitlebarTab
                itemKey={item.key}
                active={isActive}
                icon={tabIcon}
                label={sessionLabel(session)}
                title={mcpTooltip([session.id])}
                mcpBar={renderMcpBar(session.id, [session.id])}
                tabNumber={tabNumber}
                showTabNumber={showTabNumbers}
                {...sessionTabHandlers(session, item.key, isActive, [pinListExtra(t, panelShowsThisSession, () => (panelShowsThisSession ? setHostPanelPinned(false) : pinHostList(session.id)))])}
              />
              {renderTitlebarDropCue(item.key, "after")}
            </div>
          );
        })}

        {renderTitlebarDropCue(null, "after")}
        </div>

        <NewTabButton />
        </div>
      </div>

      {tabMenuPos && (menuSession || menuSplitTab) && (
        <ContextMenu
          items={menuSession
            ? sessionMenuItems({
                session: menuSession,
                t,
                closeLabel: t("layout.titleBar.closeTab"),
                onClose: () => closeTabById(menuSession.id),
                onRename: () => setRenaming({ kind: "session", id: menuSession.id }),
                extras: menuExtras,
              })
            : splitTabMenuItems({
                tab: menuSplitTab!,
                t,
                onFocusPane: (paneId) => handleUnifiedTabClick(menuSplitTab!.id, paneId),
                onClose: () => closeUnifiedTab(menuSplitTab!.id),
                onRename: () => setRenaming({ kind: "split", id: menuSplitTab!.id }),
              })}
          pos={tabMenuPos}
          onClose={closeTabMenu}
        />
      )}

      {/* Right panel toggle — only in terminal view */}
      {showTerminal && (
        <div className="flex items-center px-2 shrink-0">
          <button
            onClick={() => toggleRightPanel()}
            className="p-1.5 rounded-md transition-all"
            style={{
              background: rightPanelOpen ? "var(--t-tab-active-bg)" : "transparent",
              color: rightPanelOpen ? "var(--t-tab-active-text)" : "var(--t-text-secondary)",
              border: rightPanelOpen ? "1px solid var(--t-tab-active-border)" : "1px solid transparent",
            }}
            title={t("layout.titleBar.themesTools", { theme: activeThemeName })}
            onMouseEnter={(e) => { if (!rightPanelOpen) { (e.currentTarget as HTMLButtonElement).style.color = "var(--t-text-bright)"; (e.currentTarget as HTMLButtonElement).style.background = "var(--t-bg-elevated)"; } }}
            onMouseLeave={(e) => { if (!rightPanelOpen) { (e.currentTarget as HTMLButtonElement).style.color = "var(--t-text-secondary)"; (e.currentTarget as HTMLButtonElement).style.background = "transparent"; } }}
          >
            <Icon icon="lucide:panel-right" width={16} />
          </button>
        </div>
      )}

      {titleBarItems.map(({ key, node }) => (
        <span key={key} className="flex items-center shrink-0">{node}</span>
      ))}

      <NotificationBell />

      {/* Window controls */}
      <div className="flex items-center gap-0.5 px-2 shrink-0">
        <TitleBarBtn onClick={() => appWindow.minimize()} title={t("layout.titleBar.minimize")}>
          <Icon icon="lucide:minus" width={20} />
        </TitleBarBtn>
        <TitleBarBtn onClick={() => appWindow.toggleMaximize()} title={t("layout.titleBar.maximize")}>
          <Icon icon="lucide:square" width={15} />
        </TitleBarBtn>
        <TitleBarBtn onClick={() => appWindow.close()} title={t("layout.titleBar.close")}>
          <Icon icon="lucide:x" width={20} />
        </TitleBarBtn>
      </div>
    </div>
  );
}

function TabNumber({ visible, value }: { visible: boolean; value: number }) {
  if (!visible) return null;
  return (
    <span
      aria-hidden="true"
      className="flex items-center justify-center min-w-4 h-4 px-1 rounded-md text-[10px] font-bold tabular-nums"
      style={{ background: "var(--t-accent)", color: "var(--t-bg-base)" }}
    >
      {value}
    </span>
  );
}

function NewTabButton() {
  const { t } = useTranslation();
  const { createRipple, rippleEls } = useRipple();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const openFromShortcut = () => setOpen(true);
    window.addEventListener("romix:open-new-session", openFromShortcut);
    return () => window.removeEventListener("romix:open-new-session", openFromShortcut);
  }, []);
  return (
    <>
      <button
        ref={buttonRef}
        onClick={() => setOpen((o) => !o)}
        onPointerDown={createRipple}
        className="flex items-center justify-center w-9 h-9 rounded-xl shrink-0 transition-colors relative overflow-hidden"
        style={{
          color: open ? "var(--t-tab-active-text)" : "var(--t-text-dim)",
          background: open ? "var(--t-bg-toolbar)" : "transparent",
        }}
        onMouseEnter={(e) => {
          if (!open) {
            (e.currentTarget as HTMLButtonElement).style.color = "var(--t-tab-active-text)";
            (e.currentTarget as HTMLButtonElement).style.background = "var(--t-bg-toolbar)";
          }
        }}
        onMouseLeave={(e) => {
          if (!open) {
            (e.currentTarget as HTMLButtonElement).style.color = "var(--t-text-dim)";
            (e.currentTarget as HTMLButtonElement).style.background = "transparent";
          }
        }}
        title={t("layout.titleBar.newSession")}
      >
        {rippleEls}
        <Icon icon="lucide:plus" width={22} />
      </button>
      {open && <NewSessionPopover anchorRef={buttonRef} onClose={() => setOpen(false)} />}
    </>
  );
}

function DetachedPanePreview({ session }: { session: ReturnType<typeof useSessionStore.getState>["sessions"][number] }) {
  const connections = useAllConnections();
  const connection = connections.find((c) => c.id === session.connectionId);
  return (
    <div
      className="pointer-events-none flex items-center gap-2 h-9 px-2 rounded-xl text-base font-medium-bold shrink-0 transition-all"
      style={{ ...tabSurfaceStyle(true), boxShadow: "0 0 0 1px color-mix(in srgb, var(--t-accent) 35%, transparent)" }}
    >
      {sessionTabIcon(session, connection, true, sessionStatusTone(session.status))}
      <span className="max-w-[140px] truncate">{sessionLabel(session)}</span>
    </div>
  );
}

function TitleBarBtn({ onClick, title, children }: {
  onClick: (() => void) | undefined;
  title: string;
  children: React.ReactNode;
}) {
  const { createRipple, rippleEls } = useRipple();
  return (
    <button
      onClick={onClick}
      onPointerDown={createRipple}
      title={title}
      className="flex items-center justify-center size-8 rounded-md transition-colors text-(--t-text-dim) bg-transparent relative overflow-hidden"
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLButtonElement).style.background = "var(--t-bg-elevated)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLButtonElement).style.background = "transparent";
      }}
    >
      {rippleEls}
      {children}
    </button>
  );
}
