import type { ComponentType, ReactNode } from 'react';

import { Badge } from '@renderer/components/ui/badge';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { handleRadioGroupKeyDown } from '@renderer/lib/roving-radio';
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
        checked ? 'bg-primary' : 'bg-(--th-switch-track)',
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 size-4 rounded-full bg-(--th-switch-thumb) shadow-(--th-switch-thumb-shadow) transition-transform',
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

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ComponentType<{ className?: string }>;
}

/**
 * Compact segmented control (a WAI-ARIA radio group with roving tabindex):
 * one option is always selected; arrows move and select.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
  testId,
  optionTestId,
  disabled,
}: {
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (value: T) => void;
  label: string;
  testId?: string;
  optionTestId?: string;
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      data-value={value}
      onKeyDown={handleRadioGroupKeyDown}
      className="inline-flex h-7 items-center gap-0.5 rounded-md border border-border bg-background p-0.5"
    >
      {options.map((option) => {
        const checked = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={disabled}
            data-testid={optionTestId}
            data-value={option.value}
            data-selected={checked ? 'true' : 'false'}
            onClick={() => {
              if (!checked) onChange(option.value);
            }}
            className={cn(
              'inline-flex h-full items-center gap-1.5 rounded-[4px] px-2.5 text-sm outline-none transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50',
              checked
                ? 'bg-surface-4 font-medium text-foreground shadow-[inset_0_0_0_1px_var(--th-border-strong)]'
                : 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
            )}
          >
            {Icon ? <Icon className={cn('size-3.5 shrink-0', checked && 'text-primary')} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
