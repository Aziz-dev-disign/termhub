import { Loader2 } from 'lucide-react';

import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

/** Widths of the skeleton lines (a terminal-like ragged block). */
const SKELETON_WIDTHS = ['62%', '78%', '44%', '70%', '36%'];

/**
 * Covers a pane while its terminal is (re)attached and the attach snapshot is
 * not rendered yet: the user never sees an empty terminal or the state
 * switch. Same background as the terminal, so a fast attach is invisible:
 * the spinner and skeleton only fade in after a short delay. Clicks go
 * through to the terminal underneath (focus is never lost to the loader).
 */
export function PaneLoader({ label, className }: { label: string; className?: string }) {
  const m = useMessages();
  return (
    <div
      data-testid="terminal-attaching"
      role="status"
      aria-label={m.workspace.pane.loadingLabel(label)}
      className={cn('pointer-events-none absolute inset-0 z-10 flex flex-col bg-background pt-3 pr-4 pl-4', className)}
    >
      <div className="flex animate-[th-fade-in_180ms_ease-out_120ms_both] flex-col gap-2.5">
        {SKELETON_WIDTHS.map((width, index) => (
          <div
            key={index}
            className="h-2.5 animate-pulse rounded-sm bg-surface-3/70"
            style={{ width, animationDelay: `${index * 90}ms` }}
          />
        ))}
      </div>
      <div className="mt-auto mb-3 flex animate-[th-fade-in_180ms_ease-out_250ms_both] items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin text-primary" />
        <span className="truncate">{m.workspace.pane.loading(label)}</span>
      </div>
    </div>
  );
}
