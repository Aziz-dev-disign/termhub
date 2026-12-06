import type { ComponentProps } from 'react';

import { cn } from '@renderer/lib/utils';

/**
 * Visual states. The first five are the session states of CDC §5.4; the
 * others cover non-session indicators (engine, database, transient work).
 */
export type IndicatorState =
  | 'running'
  | 'detached'
  | 'process_exited'
  | 'recovery_required'
  | 'error'
  | 'pending'
  | 'neutral';

const DOT_CLASS: Record<IndicatorState, string> = {
  running: 'bg-success shadow-[0_0_0_3px_color-mix(in_srgb,var(--th-success)_18%,transparent)]',
  detached: 'border border-muted-foreground bg-transparent',
  process_exited: 'bg-muted-foreground/55',
  recovery_required: 'bg-warning ring-1 ring-warning/40 ring-offset-1 ring-offset-transparent',
  error: 'bg-destructive shadow-[0_0_0_3px_color-mix(in_srgb,var(--th-destructive)_18%,transparent)]',
  pending: 'bg-primary animate-pulse',
  neutral: 'bg-subtle-foreground',
};

export type StatusIndicatorProps = Omit<ComponentProps<'span'>, 'children'> & {
  state: IndicatorState;
  /** Accessible name; the dot itself is decorative when omitted. */
  label?: string;
};

/** Small status dot. Pair it with visible text whenever the state matters. */
export function StatusIndicator({ state, label, className, ...props }: StatusIndicatorProps) {
  return (
    <span
      data-slot="status-indicator"
      data-state={state}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn('inline-block size-1.5 shrink-0 rounded-full', DOT_CLASS[state], className)}
      {...props}
    />
  );
}
