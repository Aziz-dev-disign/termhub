import { useMemo, type ComponentProps, type ReactNode } from 'react';
import { History } from 'lucide-react';

import { GitStatusSegment } from '@renderer/components/git/GitStatusSegment';
import { StatusIndicator, type IndicatorState } from '@renderer/components/ui/status-indicator';
import { UpdatePill } from '@renderer/components/updates/UpdateNotice';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';
import { useEngineStatus, useDatabaseState, useSystemStore } from '@renderer/stores/system-store';
import { interruptedSessions } from '@renderer/lib/recovery';
import { isLiveSession } from '@renderer/lib/session-status';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';

/** Thin bottom bar: local engine, managed session count, Git (read-only), database, update notice, runtime. */
export function StatusBar() {
  return (
    <footer
      data-testid="status-bar"
      className="flex h-statusbar shrink-0 items-center gap-1 border-t border-border-subtle bg-surface px-2 text-xs text-muted-foreground"
    >
      <EngineItem />
      <SessionsCountItem />
      <InterruptedItem />
      <GitStatusSegment />
      <DatabaseItem />
      <div className="flex-1" />
      <UpdatePill />
      <RuntimeItem />
    </footer>
  );
}

function Item({
  className,
  interactive,
  ...props
}: ComponentProps<'button'> & { interactive?: boolean }) {
  return (
    <button
      type="button"
      tabIndex={interactive ? 0 : -1}
      className={cn(
        'flex h-[18px] min-w-0 items-center gap-1.5 rounded-xs px-1.5 whitespace-nowrap outline-none',
        interactive && 'hover:bg-surface-3 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60',
        !interactive && 'pointer-events-none',
        className,
      )}
      {...props}
    />
  );
}

/** Opens Settings > Diagnostics, where the full engine and database details live. */
function useOpenSettings(): () => void {
  const openSettings = useUiStore((s) => s.openSettings);
  return () => openSettings('diagnostics');
}

function EngineItem() {
  const engine = useEngineStatus();
  const openSettings = useOpenSettings();
  const m = useMessages();

  let indicator: IndicatorState = 'pending';
  let content: ReactNode = m.layout.statusBar.checkingTmux;
  let title: string | undefined;
  if (engine.state === 'ok') {
    indicator = 'running';
    content = (
      <>
        <span className="text-foreground/90">tmux {engine.version}</span>
        <span className="text-subtle-foreground">· {engine.socketName}</span>
      </>
    );
    title = m.layout.statusBar.engineTitle(engine.path, engine.socketName);
  } else if (engine.state === 'error') {
    indicator = 'error';
    content = (
      <>
        <span className="text-destructive">{m.layout.engine[engine.reason]}</span>
        <span className="max-w-[28ch] truncate text-subtle-foreground">— {engine.detail}</span>
      </>
    );
    title = engine.detail;
  }

  return (
    <Item
      interactive
      data-testid="status-pill"
      data-status={engine.state}
      title={title}
      onClick={openSettings}
    >
      <StatusIndicator state={indicator} />
      {content}
    </Item>
  );
}

function SessionsCountItem() {
  const count = useSessionsStore((s) => s.sessions.length);
  const live = useSessionsStore((s) => s.sessions.filter(isLiveSession).length);
  const unlinked = useSessionsStore((s) => s.unlinked.length);
  const loaded = useSessionsStore((s) => s.loaded);
  const m = useMessages();
  if (!loaded) return null;
  return (
    <Item
      data-testid="status-sessions-count"
      data-count={count}
      data-live={live}
      title={m.layout.statusBar.sessionsTitle(count, live, unlinked)}
    >
      <span className="font-mono text-foreground/90 tabular-nums">{count}</span>
      {m.layout.statusBar.sessionsWord(count)}
      {live > 0 ? <span className="text-subtle-foreground">· {m.layout.statusBar.live(live)}</span> : null}
    </Item>
  );
}

/** Phase 8: "N interrupted" badge; reopens the recovery panel. */
function InterruptedItem() {
  const sessions = useSessionsStore((s) => s.sessions);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const openPanel = useRecoveryStore((s) => s.openPanel);
  const count = useMemo(() => interruptedSessions(sessions).length, [sessions]);
  const m = useMessages();
  if (!databaseAvailable || count === 0) return null;
  return (
    <Item
      interactive
      data-testid="recovery-badge"
      data-count={count}
      title={m.layout.statusBar.interruptedTitle(count)}
      onClick={openPanel}
      className="text-warning"
    >
      <History className="size-3" />
      <span className="font-mono tabular-nums">{count}</span>
      {m.layout.statusBar.interrupted(count)}
    </Item>
  );
}

function DatabaseItem() {
  const state = useDatabaseState();
  const info = useSystemStore((s) => s.info);
  const openSettings = useOpenSettings();
  const m = useMessages();

  const title =
    info?.database.status === 'error'
      ? info.database.message
      : info?.database.status === 'ready'
        ? info.database.path
        : undefined;

  return (
    <Item interactive data-testid="status-db" data-status={state} title={title} onClick={openSettings}>
      <StatusIndicator state={state === 'ready' ? 'running' : state === 'error' ? 'error' : 'pending'} />
      {state === 'loading' ? m.layout.statusBar.databaseLoading : null}
      {state === 'ready' ? m.layout.statusBar.databaseReady : null}
      {state === 'error' ? <span className="text-destructive">{m.layout.statusBar.databaseError}</span> : null}
    </Item>
  );
}

function RuntimeItem() {
  const info = useSystemStore((s) => s.info);
  if (!info) return null;
  return (
    <Item title={`Node ${info.versions.node} · Chrome ${info.versions.chrome}`}>
      <span className="text-subtle-foreground">
        TermHub {info.appVersion} · Electron {info.versions.electron}
      </span>
    </Item>
  );
}
