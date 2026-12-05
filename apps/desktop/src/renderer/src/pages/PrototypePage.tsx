import { AppHeader } from '@renderer/components/prototype/AppHeader';
import { ErrorBanner } from '@renderer/components/prototype/ErrorBanner';
import { SessionPanel } from '@renderer/components/prototype/SessionPanel';
import { TerminalArea } from '@renderer/components/prototype/TerminalArea';

/** Phase 0 prototype: tmux sessions + one attached xterm.js client. */
export function PrototypePage() {
  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <ErrorBanner />
      <div className="flex min-h-0 flex-1">
        <SessionPanel />
        <TerminalArea />
      </div>
    </div>
  );
}
