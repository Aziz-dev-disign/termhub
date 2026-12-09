import { useMemo } from 'react';
import { layoutPanes, paneTargetKey, type PaneTarget } from '@termhub/shared/constants';
import { Plus, SquareTerminal } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { Button } from '@renderer/components/ui/button';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { pickerEntries } from '@renderer/lib/session-picker';
import { SESSION_STATUS_META } from '@renderer/lib/session-status';
import { useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useEngineStatus } from '@renderer/stores/system-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

/**
 * Empty pane: pick an EXISTING session not shown elsewhere, or create one
 * (the created session opens in this pane). Never starts anything by itself.
 */
export function PaneSessionPicker({ paneId }: { paneId: string }) {
  const sessions = useSessionsStore((s) => s.sessions);
  const unlinked = useSessionsStore((s) => s.unlinked);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const projects = useProjectsStore((s) => s.projects);
  const tabs = useWorkspaceStore((s) => s.tabs);
  const engine = useEngineStatus();
  const m = useMessages();
  const t = m.workspace.picker;

  const shownKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const tab of tabs) {
      for (const pane of layoutPanes(tab.root)) {
        const key = paneTargetKey(pane.target);
        if (key !== null) keys.add(key);
      }
    }
    return keys;
  }, [tabs]);
  const entries = useMemo(() => pickerEntries(sessions, unlinked, shownKeys), [sessions, unlinked, shownKeys]);
  const projectName = (id: string): string | null => projects.find((p) => p.id === id)?.name ?? null;

  const open = (target: PaneTarget): void => {
    const workspace = useWorkspaceStore.getState();
    workspace.activatePane(paneId);
    void workspace.openSession(target, { placement: 'active-pane' });
  };
  const canCreate = engine.state === 'ok' && databaseAvailable && projects.length > 0;

  return (
    <div data-testid="pane-session-picker" className="flex h-full min-h-0 flex-col items-center overflow-y-auto p-6">
      <div className="my-auto flex w-full max-w-sm flex-col gap-3">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <SquareTerminal className="size-4 text-subtle-foreground" />
          <span>{t.title}</span>
        </div>
        {entries.length > 0 ? (
          <ul className="flex flex-col gap-0.5 rounded-md border border-border-subtle bg-surface/50 p-1" role="list">
            {entries.map((entry) => {
              if (entry.kind === 'session') {
                const { session, live } = entry;
                const meta = SESSION_STATUS_META[session.status];
                const statusLabel = m.sessions.status[session.status].label;
                const project = projectName(session.projectId);
                return (
                  <li key={session.id}>
                    <button
                      type="button"
                      data-testid="pane-session-picker-item"
                      data-session-id={session.id}
                      data-live={live ? 'true' : 'false'}
                      onClick={() => open({ kind: 'session', sessionId: session.id })}
                      className="flex h-8 w-full min-w-0 items-center gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring/60"
                      title={`${session.name} — ${statusLabel}`}
                    >
                      <StatusIndicator state={meta.indicator} label={statusLabel} />
                      <SessionAgent agentType={session.agentType} />
                      <span className={live ? 'min-w-0 truncate' : 'min-w-0 truncate text-muted-foreground'}>
                        {session.name}
                      </span>
                      {project ? (
                        <span className="ml-auto shrink-0 truncate pl-2 text-xs text-subtle-foreground">{project}</span>
                      ) : null}
                    </button>
                  </li>
                );
              }
              return (
                <li key={entry.info.name}>
                  <button
                    type="button"
                    data-testid="pane-session-picker-item"
                    data-tmux-name={entry.info.name}
                    data-live="true"
                    onClick={() => open({ kind: 'unlinked', tmuxName: entry.info.name })}
                    className="flex h-8 w-full min-w-0 items-center gap-2 rounded-sm px-2 text-left text-sm outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring/60"
                    title={t.unlinkedTitle(entry.info.name)}
                  >
                    <StatusIndicator state="detached" label={t.unlinked} />
                    <span className="min-w-0 truncate font-mono text-xs">{entry.info.name}</span>
                    <span className="ml-auto shrink-0 pl-2 text-xs text-subtle-foreground">{t.unlinked}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-subtle-foreground">{t.noOther}</p>
        )}
        <Button
          variant={entries.length > 0 ? 'outline' : 'default'}
          data-testid="pane-session-picker-new"
          disabled={!canCreate}
          title={projects.length === 0 ? m.workspace.empty.addProjectFirst : t.newTitle}
          onClick={() => useWorkspaceStore.getState().startCreateInPane(paneId)}
          className="self-start"
        >
          <Plus />
          {t.newSession}
        </Button>
      </div>
    </div>
  );
}
