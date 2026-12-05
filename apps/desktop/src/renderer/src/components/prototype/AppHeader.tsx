import { StatusPill } from './StatusPill';

export function AppHeader() {
  return (
    <header className="flex h-10 shrink-0 items-center justify-between border-b border-sidebar-border bg-sidebar px-3">
      <div className="flex items-center gap-2">
        <span aria-hidden className="flex size-5 items-center justify-center rounded-md bg-primary/15 font-mono text-[11px] font-bold text-primary">
          &gt;_
        </span>
        <span className="text-[13px] font-semibold tracking-tight">TermHub</span>
        <span className="rounded bg-surface-2 px-1.5 py-px text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          prototype
        </span>
      </div>
      <StatusPill />
    </header>
  );
}
