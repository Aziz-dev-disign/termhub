import { useEffect, useRef } from 'react';

import { TerminalView } from '@renderer/components/terminal/TerminalView';
import { useShownSession } from '@renderer/hooks/use-shown-session';
import { isLiveSession } from '@renderer/lib/session-status';
import { useTerminalStore } from '@renderer/stores/terminal-store';

import { SessionEndedPanel } from './SessionEndedPanel';
import { SessionInfoBar } from './SessionInfoBar';
import { TerminalEmptyState } from './TerminalEmptyState';

interface WorkspaceViewProps {
  /** Whether the view is shown. It stays mounted while hidden so xterm keeps its screen. */
  visible: boolean;
}

export function WorkspaceView({ visible }: WorkspaceViewProps) {
  const currentClient = useTerminalStore((s) => s.currentClient);
  const attaching = useTerminalStore((s) => s.status === 'attaching');
  const shown = useShownSession();
  const ended = !currentClient && !attaching && shown.record !== null && !isLiveSession(shown.record);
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
      <SessionInfoBar shown={shown} />
      <div className="relative min-h-0 flex-1 bg-background">
        {currentClient ? (
          <div
            ref={terminalHostRef}
            // Subtle focus indicator: a faint inset ring while the terminal has focus.
            className="absolute inset-0 pt-2 pr-1 pb-1 pl-3 shadow-[inset_0_0_0_1px_transparent] transition-shadow duration-150 has-[[data-focused=true]]:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_22%,transparent)]"
          >
            <TerminalView
              key={currentClient.clientId}
              clientId={currentClient.clientId}
              initialSize={currentClient.attachSize}
            />
          </div>
        ) : ended && shown.record ? (
          <SessionEndedPanel session={shown.record} />
        ) : (
          <TerminalEmptyState shown={shown} />
        )}
      </div>
    </section>
  );
}
