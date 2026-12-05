import { AlertTriangle, X } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { useTerminalStore } from '@renderer/stores/terminal-store';

const CONTEXT_LABEL = {
  system: 'System',
  sessions: 'Listing sessions',
  create: 'Creating session',
  attach: 'Attaching',
  detach: 'Detaching',
  terminal: 'Terminal',
} as const;

export function ErrorBanner() {
  const lastError = useTerminalStore((s) => s.lastError);
  const clearError = useTerminalStore((s) => s.clearError);

  if (!lastError) return null;

  return (
    <div
      role="alert"
      data-testid="error-banner"
      data-error-code={lastError.code}
      className="flex shrink-0 items-start gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <AlertTriangle className="mt-px size-3.5 shrink-0" />
      <div className="min-w-0 flex-1 select-text">
        <span className="font-semibold">{CONTEXT_LABEL[lastError.context]} failed</span>
        <span className="ml-1.5 font-mono text-[11px] opacity-80">[{lastError.code}]</span>
        <p className="mt-0.5 break-words text-foreground/90">{lastError.message}</p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Dismiss error"
        onClick={clearError}
        className="text-destructive hover:bg-destructive/15 hover:text-destructive"
      >
        <X />
      </Button>
    </div>
  );
}
