import { useEffect } from "react";
import { useUIStore } from "@/stores/uiStore";
import { usePluginStore } from "@/stores/pluginStore";
import { useSessionStore } from "@/stores/sessionStore";
import { matchShortcut } from "@/stores/shortcutStore";
import { matchPanelShortcut } from "@/hooks/panelShortcuts";
import { useHistoryStore } from "@/stores/historyStore";
import { openTerminalSearch, isTerminalSearchNavKey, handleTerminalSearchNav } from "@/hooks/useTerminal";
import { handleDuplicateShortcut } from "@/services/duplicateSession";
import { activateNumberedTab } from "@/services/tabActivation";

const CLIPBOARD_TABS = new Set(["hosts", "keychain", "port-forwarding", "snippets"]);

export function useKeyboard() {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const tag = target.tagName;
      const isInput = tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;

      if (matchShortcut("omni", e)) {
        e.preventDefault();
        useUIStore.getState().setOmniOpen(true);
        return;
      }

      if (matchShortcut("shortcuts", e)) {
        e.preventDefault();
        const { settingsOpen, settingsSection, setSettingsOpen, openSettings } = useUIStore.getState();
        if (settingsOpen && settingsSection === "shortcuts") {
          setSettingsOpen(false);
        } else {
          openSettings("shortcuts");
        }
        return;
      }

      if (matchShortcut("themes", e)) {
        e.preventDefault();
        const { settingsOpen, setSettingsOpen } = useUIStore.getState();
        setSettingsOpen(!settingsOpen);
        return;
      }

      // Ctrl+F: always prevent the native webview find dialog.
      // If the right panel is open on a section with a search bar, focus that
      // instead. Otherwise open the in-terminal search widget (when the terminal
      // canvas itself has focus, useTerminal's attachCustomKeyEventHandler
      // handles it instead).
      if (matchShortcut("terminal-search", e)) {
        e.preventDefault();
        const { rightPanelOpen, rightPanelSection, activeNav } = useUIStore.getState();
        const BUILTIN_SEARCHABLE_SECTIONS = ["snippets", "history"];
        // Not keyed by a literal plugin section id — a plugin opts in via
        // providesPanelSearch so a squatted id can't inherit the Ctrl+F wiring.
        const isPluginSectionSearchable = rightPanelSection.startsWith("plugin:") &&
          usePluginStore.getState().rightPanelSections.get(rightPanelSection.slice("plugin:".length))?.providesPanelSearch === true;
        if (rightPanelOpen && (BUILTIN_SEARCHABLE_SECTIONS.includes(rightPanelSection) || isPluginSectionSearchable)) {
          window.dispatchEvent(new CustomEvent("romix:focus-panel-search"));
        } else if (activeNav === "terminal") {
          const activeId = useSessionStore.getState().activeSessionId;
          if (activeId) openTerminalSearch(activeId);
        }
        return;
      }

      // Alt+1/2 address the dashboard and SFTP tabs. Connection tabs start at
      // 3, matching the numbers shown while Alt/Command is held.
      const tabNumber = /^[1-9]$/.test(e.key) ? Number(e.key) : null;
      const tabModifier = (e.altKey || e.metaKey) && !e.ctrlKey && !e.shiftKey;
      if (tabNumber !== null && tabModifier && (!isInput || useUIStore.getState().activeNav === "terminal")) {
        if (activateNumberedTab(tabNumber)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

      // Ctrl+G / Shift+Ctrl+G: always prevent the native webview find-next dialog.
      // When the terminal search widget is open, drive it to next/prev result.
      // useTerminal gets first refusal and claims the chord whenever the canvas
      // has focus: xterm cancels the pass-through ^G, and useTerminal stops the
      // event itself when it drives an open widget. What is left for this
      // listener is focus elsewhere — the search input, or outside the canvas.
      if (isTerminalSearchNavKey(e)) {
        e.preventDefault();
        if (useUIStore.getState().activeNav === "terminal") {
          const activeId = useSessionStore.getState().activeSessionId;
          if (activeId) handleTerminalSearchNav(activeId, e);
        }
        return;
      }

      // Open the existing host/session picker from the global new-tab shortcut.
      // The terminal's xterm handler claims the same shortcut before this
      // window listener when the terminal canvas has focus.
      if (matchShortcut("new-tab", e)) {
        e.preventDefault();
        window.dispatchEvent(new Event("romix:open-new-session"));
        return;
      }

      if (isInput) return;

      if (handleDuplicateShortcut(e, useSessionStore.getState().activeSessionId)) {
        e.preventDefault();
        return;
      }

      // Vault tabs only. In the terminal Ctrl+C must stay SIGINT.
      if (CLIPBOARD_TABS.has(useUIStore.getState().activeNav)) {
        // A live text selection owns Ctrl+C: copying a hostname out of a card
        // must reach the OS clipboard, not put the card on the vault clipboard.
        const hasTextSelection = !(window.getSelection()?.isCollapsed ?? true);
        for (const [id, event] of [
          ["copy", "romix:clipboard-copy"],
          ["cut", "romix:clipboard-cut"],
          ["paste", "romix:clipboard-paste"],
        ] as const) {
          if (matchShortcut(id, e)) {
            if (id === "copy" && hasTextSelection) return;
            e.preventDefault();
            window.dispatchEvent(new CustomEvent(event));
            return;
          }
        }
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === "a") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("romix:select-all"));
        return;
      }

      if (matchShortcut("undo", e)) {
        e.preventDefault();
        const { canUndo, undo } = useHistoryStore.getState();
        if (canUndo) undo();
        return;
      }

      if (matchShortcut("redo", e)) {
        e.preventDefault();
        const { canRedo, redo } = useHistoryStore.getState();
        if (canRedo) redo();
        return;
      }

      if (matchShortcut("delete", e)) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("romix:delete"));
        return;
      }

      const panelSection = matchPanelShortcut(e);
      if (panelSection) {
        e.preventDefault();
        useUIStore.getState().toggleRightPanel(panelSection);
        return;
      }

      if (matchShortcut("sidebar", e)) {
        e.preventDefault();
        useUIStore.getState().toggleSidebar();
        return;
      }

      if (matchShortcut("close-tab", e)) {
        e.preventDefault();
        const { activeSessionId, disconnect, removeSession, sessions } =
          useSessionStore.getState();
        if (activeSessionId) {
          const session = sessions.find((s) => s.id === activeSessionId);
          if (session?.status === "connected" || session?.status === "connecting") {
            disconnect(activeSessionId);
          } else {
            removeSession(activeSessionId);
          }
        }
        return;
      }

      if (matchShortcut("next-tab", e)) {
        e.preventDefault();
        const { sessions, activeSessionId, setActive } = useSessionStore.getState();
        if (sessions.length > 1 && activeSessionId) {
          const idx = sessions.findIndex((s) => s.id === activeSessionId);
          const next = sessions[(idx + 1) % sessions.length];
          setActive(next.id);
        }
        return;
      }

      if (matchShortcut("prev-tab", e)) {
        e.preventDefault();
        const { sessions, activeSessionId, setActive } = useSessionStore.getState();
        if (sessions.length > 1 && activeSessionId) {
          const idx = sessions.findIndex((s) => s.id === activeSessionId);
          const prev = sessions[(idx - 1 + sessions.length) % sessions.length];
          setActive(prev.id);
        }
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
