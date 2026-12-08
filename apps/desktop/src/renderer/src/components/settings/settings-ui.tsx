import type { ReactNode } from 'react';

import { Badge } from '@renderer/components/ui/badge';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';

/** Label / value row of a Settings definition list. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[150px_minmax(0,1fr)] items-baseline gap-4 border-b border-border-subtle/70 py-2 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

export function Mono({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <span data-testid={testId} className="font-mono text-sm break-all text-foreground/90 select-text">
      {children}
    </span>
  );
}

export function StateBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <Badge variant={ok ? 'success' : 'destructive'}>
      <StatusIndicator state={ok ? 'running' : 'error'} />
      {label}
    </Badge>
  );
}
