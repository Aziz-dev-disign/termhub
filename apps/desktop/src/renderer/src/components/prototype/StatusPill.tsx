import { useTerminalStore } from '@renderer/stores/terminal-store';
import { cn } from '@renderer/lib/utils';

/** tmux engine status: version + socket, or the reason tmux is unusable. */
export function StatusPill() {
  const systemInfo = useTerminalStore((s) => s.systemInfo);
  const systemInfoError = useTerminalStore((s) => s.systemInfoError);

  let state: 'loading' | 'ok' | 'error' = 'loading';
  let label = 'Checking tmux…';
  let title: string | undefined;

  if (systemInfoError) {
    state = 'error';
    label = 'Engine unavailable';
    title = `${systemInfoError.code}: ${systemInfoError.message}`;
  } else if (systemInfo) {
    if (systemInfo.tmux.available) {
      state = 'ok';
      label = `tmux ${systemInfo.tmux.version} · socket ${systemInfo.socketName}`;
      title = systemInfo.tmux.path;
    } else {
      state = 'error';
      label = 'tmux unavailable';
      title = systemInfo.tmux.reason;
    }
  }

  return (
    <div
      data-testid="status-pill"
      data-status={state}
      title={title}
      className={cn(
        'flex max-w-[60%] items-center gap-2 rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
        state === 'ok' && 'border-success/25 bg-success/10 text-success',
        state === 'error' && 'border-destructive/30 bg-destructive/10 text-destructive',
        state === 'loading' && 'border-border bg-surface-2 text-muted-foreground',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          state === 'ok' && 'bg-success',
          state === 'error' && 'bg-destructive',
          state === 'loading' && 'animate-pulse bg-muted-foreground',
        )}
      />
      <span className="truncate">{label}</span>
      {state === 'error' && title ? (
        <span className="truncate font-normal opacity-80">— {title}</span>
      ) : null}
    </div>
  );
}
