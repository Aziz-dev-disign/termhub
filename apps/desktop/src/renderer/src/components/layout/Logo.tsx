import { cn } from '@renderer/lib/utils';

/** TermHub mark: a prompt chevron and cursor on an accent tile, plus the wordmark. */
export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <svg viewBox="0 0 20 20" className="size-[18px] shrink-0" aria-hidden>
        <rect width="20" height="20" rx="5" fill="var(--th-accent)" />
        <path
          d="M5.5 6.5 9 10l-3.5 3.5"
          fill="none"
          stroke="var(--th-accent-fg)"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="10.5" y="12.4" width="4.5" height="1.9" rx="0.95" fill="var(--th-accent-fg)" />
      </svg>
      <span className="text-base font-semibold tracking-[-0.01em] text-foreground">TermHub</span>
    </div>
  );
}
