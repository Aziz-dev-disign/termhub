// Adapted from shadcn/ui (new-york, Tailwind v4), compact sizing.
import type { ComponentProps } from 'react';

import { cn } from '@renderer/lib/utils';

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      type={type}
      spellCheck={false}
      autoComplete="off"
      className={cn(
        'app-no-drag h-7 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-base text-foreground outline-none transition-colors select-text placeholder:text-subtle-foreground',
        'focus-visible:border-primary/70 focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50',
        'aria-invalid:border-destructive/70 aria-invalid:ring-destructive/20',
        className,
      )}
      {...props}
    />
  );
}
