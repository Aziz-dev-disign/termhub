import markUrl from '@renderer/assets/termhub-mark.png';
import { cn } from '@renderer/lib/utils';

/** TermHub brand: the app icon mark plus the two-tone wordmark ("Term" + accent "Hub"). */
export function Logo({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2', className)} data-testid="app-logo">
      <img src={markUrl} alt="" aria-hidden draggable={false} className="size-[22px] shrink-0 select-none" />
      <span className="text-base font-bold tracking-[-0.02em] text-foreground">
        Term<span className="text-primary">Hub</span>
      </span>
    </div>
  );
}
