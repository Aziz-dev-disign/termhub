import { AlertTriangle, X } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { errorMessage } from '@renderer/lib/app-error';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

/**
 * Last terminal/session error. Floats over the main area instead of taking
 * layout space, so showing it never resizes the attached terminal.
 */
export function ErrorBanner() {
  const lastError = useTerminalStore((s) => s.lastError);
  const clearError = useTerminalStore((s) => s.clearError);
  const m = useMessages();
  const language = useLanguage();

  if (!lastError) return null;

  return (
    <div
      role="alert"
      data-testid="error-banner"
      data-error-code={lastError.code}
      className="animate-in fade-in slide-in-from-bottom-2 absolute right-3 bottom-3 z-20 flex w-[min(28rem,calc(100%-1.5rem))] items-start gap-2.5 rounded-lg border border-destructive/35 bg-[color-mix(in_srgb,var(--th-destructive)_9%,var(--th-surface-2))] py-2.5 pr-2 pl-3 shadow-(--th-shadow-overlay)"
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1 select-text">
        <p className="text-sm">
          <span className="font-medium text-destructive">{m.layout.errorBanner.failed(m.layout.errorBanner.context[lastError.context])}</span>
          <span className="ml-1.5 font-mono text-2xs text-muted-foreground">{lastError.code}</span>
        </p>
        <p className="mt-0.5 text-sm break-words text-foreground/85">{errorMessage(lastError, language)}</p>
      </div>
      <IconButton label={m.layout.errorBanner.dismiss} onClick={clearError}>
        <X />
      </IconButton>
    </div>
  );
}
