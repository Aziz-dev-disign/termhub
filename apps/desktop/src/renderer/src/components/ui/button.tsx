// Adapted from shadcn/ui (new-york, Tailwind v4). Sizes tightened for
// TermHub's compact UI. `asChild` is intentionally omitted (no Radix Slot dep).
import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@renderer/lib/utils';

const buttonVariants = cva(
  "app-no-drag inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-colors outline-none select-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5 focus-visible:ring-2 focus-visible:ring-ring/60",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        destructive: 'bg-destructive/90 text-white hover:bg-destructive',
        outline:
          'border border-border-strong bg-transparent text-foreground hover:bg-accent hover:border-border-strong',
        secondary: 'bg-surface-2 text-secondary-foreground hover:bg-surface-3',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-7 px-3 has-[>svg]:px-2.5',
        sm: 'h-6 gap-1 rounded-sm px-2 text-xs has-[>svg]:px-1.5',
        lg: 'h-8 px-4 has-[>svg]:px-3.5',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export type ButtonProps = ComponentProps<'button'> & VariantProps<typeof buttonVariants>;

function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
