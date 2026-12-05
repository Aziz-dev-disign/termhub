import type { ComponentProps } from 'react';

import { cn } from '@renderer/lib/utils';

/** Keyboard shortcut hint, e.g. <Kbd>⌘,</Kbd>. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'inline-flex h-4 min-w-4 items-center justify-center rounded-xs border border-border bg-surface-2 px-1 font-sans text-2xs font-medium text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}
