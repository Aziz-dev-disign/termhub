import { useMemo } from 'react';

import { SessionItem } from '@renderer/components/sessions/SessionItem';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { useSessionsStore } from '@renderer/stores/sessions-store';

/**
 * Sessions of an expanded sidebar project, inline under its row: status dot,
 * agent icon, name, status. Click shows the session in the active pane;
 * Click opens it in a new tab (Option-click: in the current pane).
 */
export function ProjectSessionsInline({ projectId }: { projectId: string }) {
  const all = useSessionsStore((s) => s.sessions);
  const loaded = useSessionsStore((s) => s.loaded);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);
  const sessions = useMemo(() => all.filter((x) => x.projectId === projectId), [all, projectId]);

  const onSelect = (sessionId: string, { newTab }: { newTab: boolean }): void =>
    void openInWorkspace({ kind: 'session', sessionId }, newTab);

  const notice = !loaded
    ? 'Loading…'
    : !databaseAvailable
      ? 'Database unavailable.'
      : sessions.length === 0
        ? 'No sessions yet.'
        : null;

  return (
    <div
      id={`project-sessions-${projectId}`}
      data-testid="project-sessions-inline"
      data-project-id={projectId}
      data-count={loaded ? sessions.length : undefined}
      role="group"
      aria-label="Sessions"
      className="pb-1"
    >
      {notice !== null ? (
        <p data-testid="project-sessions-inline-empty" className="py-1 pr-2 pl-8 text-xs text-subtle-foreground">
          {notice}
        </p>
      ) : (
        <ul className="space-y-px">
          {sessions.map((session) => (
            <li key={session.id}>
              <SessionItem
                session={session}
                active={session.id === activeSessionId}
                shortcutIndex={null}
                onSelect={onSelect}
                testId="project-session-item"
                nested
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
