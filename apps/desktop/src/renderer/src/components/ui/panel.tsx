import type { ComponentProps, ReactNode } from 'react';

import { cn } from '@renderer/lib/utils';

/** Bordered surface used to group related content (shadcn "Card", compact). */
export function Panel({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      data-slot="panel"
      className={cn('overflow-hidden rounded-lg border border-border bg-surface', className)}
      {...props}
    />
  );
}

export type PanelHeaderProps = Omit<ComponentProps<'header'>, 'title'> & {
  title: ReactNode;
  description?: ReactNode;
  /** Right-aligned content (badge, action). */
  aside?: ReactNode;
};

export function PanelHeader({ title, description, aside, className, ...props }: PanelHeaderProps) {
  return (
    <header
      data-slot="panel-header"
      className={cn(
        'flex items-start justify-between gap-3 border-b border-border-subtle px-4 py-3',
        className,
      )}
      {...props}
    >
      <div className="min-w-0">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description ? <p className="mt-0.5 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {aside ? <div className="flex shrink-0 items-center gap-2">{aside}</div> : null}
    </header>
  );
}

export function PanelContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="panel-content" className={cn('px-4 py-3', className)} {...props} />;
}
