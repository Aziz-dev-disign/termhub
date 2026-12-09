import type { ReactNode } from 'react';

import { Badge } from '@renderer/components/ui/badge';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { cn } from '@renderer/lib/utils';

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

/** On/off switch (same look as the Terminal Art toggle). */
export function Switch({
  checked,
  onChange,
  label,
  testId,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50',
        checked ? 'bg-primary' : 'bg-surface-3',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform',
          checked && 'translate-x-4',
        )}
      />
    </button>
  );
}

/** Label / control row of an editable Settings form, with an optional hint under the control. */
export function Field({
  label,
  hint,
  children,
  testId,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="grid grid-cols-[150px_minmax(0,1fr)] items-start gap-4 border-b border-border-subtle/70 py-2 last:border-b-0"
    >
      <div className="pt-1 text-sm text-muted-foreground">{label}</div>
      <div className="min-w-0">
        {children}
        {hint ? <div className="mt-1 text-xs text-subtle-foreground">{hint}</div> : null}
      </div>
    </div>
  );
}
