import { useEffect, useState, type ReactNode } from 'react';
import type { ChangeEntry } from '@termhub/shared';

import { FILE_KIND_META } from '@renderer/lib/git-status';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

/** Current time, re-read every `intervalMs` (relative "checked N s ago" labels). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Git's porcelain letter of a change, colored with the status tokens; the label is the tooltip. */
export function StatusLetter({ entry, className }: { entry: Pick<ChangeEntry, 'kind'>; className?: string }) {
  const m = useMessages().changes;
  const meta = FILE_KIND_META[entry.kind];
  return (
    <span
      title={m.kinds[entry.kind]}
      aria-label={m.kinds[entry.kind]}
      className={cn('w-3 shrink-0 text-center font-mono text-xs font-semibold', meta.tone, className)}
    >
      {meta.letter}
    </span>
  );
}

/** "+12 −3" with success / destructive tones; nothing when unknown. */
export function LineCounts({ lines, className }: { lines: { added: number; deleted: number } | null; className?: string }) {
  // No line change (pure rename, mode change, empty file): nothing to show rather than "+0".
  if (!lines || (lines.added === 0 && lines.deleted === 0)) return null;
  return (
    <span className={cn('shrink-0 font-mono text-2xs tabular-nums', className)}>
      {lines.added > 0 ? <span className="text-success">+{lines.added}</span> : null}
      {lines.added > 0 && lines.deleted > 0 ? ' ' : null}
      {lines.deleted > 0 ? <span className="text-destructive">−{lines.deleted}</span> : null}
    </span>
  );
}

/** A thin message strip (banners above the list / diff). */
export function Banner({
  tone,
  testId,
  children,
  actions,
  role = 'status',
}: {
  tone: 'warning' | 'destructive' | 'info';
  testId?: string;
  children: ReactNode;
  actions?: ReactNode;
  role?: 'status' | 'alert';
}) {
  return (
    <div
      role={role}
      data-testid={testId}
      className={cn(
        'flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs',
        tone === 'warning' && 'border-warning/25 bg-warning/8 text-foreground/90',
        tone === 'destructive' && 'border-destructive/25 bg-destructive/8 text-foreground/90',
        tone === 'info' && 'border-border-subtle bg-surface-2 text-muted-foreground',
      )}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
    </div>
  );
}
