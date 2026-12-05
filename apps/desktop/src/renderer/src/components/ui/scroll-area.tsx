import type { ComponentProps } from 'react';

import { cn } from '@renderer/lib/utils';

/** CSS-only scroll container (thin scrollbar shown on hover, see `scroll-area` utility). */
export function ScrollArea({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="scroll-area" className={cn('scroll-area min-h-0', className)} {...props} />;
}
