import type { ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@renderer/lib/utils';

const iconButtonVariants = cva(
  "app-no-drag inline-flex shrink-0 items-center justify-center rounded-sm transition-colors outline-none select-none disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 focus-visible:ring-2 focus-visible:ring-ring/60",
  {
    variants: {
      variant: {
        ghost: 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
        destructive: 'text-destructive hover:bg-destructive/15',
      },
      size: {
        sm: "size-5 [&_svg:not([class*='size-'])]:size-3",
        default: "size-6 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "size-7 [&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: { variant: 'ghost', size: 'default' },
  },
);

/** Square, icon-only button. `label` is required: it becomes aria-label and title. */
export type IconButtonProps = Omit<ComponentProps<'button'>, 'aria-label'> &
  VariantProps<typeof iconButtonVariants> & { label: string };

export function IconButton({
  className,
  variant,
  size,
  label,
  title,
  type = 'button',
  ...props
}: IconButtonProps) {
  return (
    <button
      data-slot="icon-button"
      type={type}
      aria-label={label}
      title={title ?? label}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
