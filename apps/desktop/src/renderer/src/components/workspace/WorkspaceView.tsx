import { useEffect, useRef } from 'react';

import { TerminalView } from '@renderer/components/terminal/TerminalView';
import { useTerminalStore } from '@renderer/stores/terminal-store';

import { SessionInfoBar } from './SessionInfoBar';
import { TerminalEmptyState } from './TerminalEmptyState';

interface WorkspaceViewProps {
  /** Whether the view is shown. It stays mounted while hidden so xterm keeps its screen. */
  visible: boolean;
}

export function WorkspaceView({ visible }: WorkspaceViewProps) {
  const currentClient = useTerminalStore((s) => s.currentClient);
  const terminalHostRef = useRef<HTMLDivElement>(null);

  // Give keyboard focus back to the terminal when returning to the Workspace.
  useEffect(() => {
    if (!visible) return;
    terminalHostRef.current?.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')?.focus();
  }, [visible]);

  return (
    <section
      data-testid="view-workspace"
      hidden={!visible}
      aria-label="Workspace"
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <SessionInfoBar />
      <div className="relative min-h-0 flex-1 bg-background">
        {currentClient ? (
          <div ref={terminalHostRef} className="absolute inset-0 pt-2 pr-1 pb-1 pl-3">
            <TerminalView key={currentClient.clientId} clientId={currentClient.clientId} />
          </div>
        ) : (
          <TerminalEmptyState />
        )}
      </div>
    </section>
  );
}
