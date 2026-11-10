import { useEffect } from "react";
import type React from "react";
import { useTerminal } from "@/hooks/useTerminal";
import "@xterm/xterm/css/xterm.css";

interface Props {
  sessionId: string;
  sessionType: "ssh" | "local" | "serial";
  onClosed?: (remoteExit: boolean) => void;
  active?: boolean;
  /** False while the view is mounted but off screen (a background tab). */
  visible?: boolean;
  inputGate?: React.RefObject<() => boolean>;
  encoding?: string;
  onResize?: (cols: number, rows: number) => void;
  /** Mobile: compact terminal, no status-bar footer. */
  compact?: boolean;
}

export default function TerminalView({ sessionId, sessionType, onClosed, active, visible = true, inputGate, encoding, onResize, compact }: Props) {
  const { attach, focus, fit, setVisible } = useTerminal({ sessionId, sessionType, onClosed, inputGate, encoding, onResize });

  useEffect(() => setVisible(visible), [visible, setVisible]);

  useEffect(() => {
    if (active) {
      focus();
      fit();
    }
  }, [active, focus, fit]);

  return (
    <div className={`relative h-full w-full pl-3.5 pr-2.5${compact ? " terminal-compact" : ""}`}>
      <div className="h-full w-full">
        <div ref={attach} className="h-full w-full" />
      </div>
    </div>
  );
}
