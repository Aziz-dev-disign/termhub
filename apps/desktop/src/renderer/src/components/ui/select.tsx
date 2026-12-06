import type { ComponentProps } from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@renderer/lib/utils';

/** Native <select> styled like Input (keyboard, typeahead and a11y come from the platform). */
export function NativeSelect({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <div className="relative">
      <select
        data-slot="select"
        className={cn(
          'app-no-drag h-7 w-full min-w-0 appearance-none rounded-md border border-input bg-background pr-7 pl-2.5 text-base text-foreground outline-none transition-colors',
          'focus-visible:border-primary/70 focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}
