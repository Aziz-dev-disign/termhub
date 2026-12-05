import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@renderer/lib/utils';

export type EmptyStateProps = Omit<ComponentProps<'div'>, 'title'> & {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Primary / secondary actions. */
  actions?: ReactNode;
  tone?: 'default' | 'warning' | 'destructive';
};

const ICON_TONE: Record<NonNullable<EmptyStateProps['tone']>, string> = {
  default: 'border-border bg-surface text-muted-foreground',
  warning: 'border-warning/30 bg-warning/8 text-warning',
  destructive: 'border-destructive/30 bg-destructive/8 text-destructive',
};

/** Centered message for views without content (never a placeholder for missing features). */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  tone = 'default',
  className,
  children,
  ...props
}: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn('flex h-full flex-col items-center justify-center gap-3 p-8 text-center', className)}
      {...props}
    >
      {icon ? (
        <div
          className={cn(
            'mb-1 flex size-10 items-center justify-center rounded-lg border [&_svg]:size-[18px]',
            ICON_TONE[tone],
          )}
        >
          {icon}
        </div>
      ) : null}
      <div className="max-w-sm space-y-1">
        <p className="text-lg font-medium tracking-tight">{title}</p>
        {description ? <div className="text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {children}
      {actions ? <div className="mt-1 flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
