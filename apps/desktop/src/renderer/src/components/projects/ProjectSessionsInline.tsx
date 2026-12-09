import { useMemo } from 'react';

import { SessionItem } from '@renderer/components/sessions/SessionItem';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useMessages } from '@renderer/stores/language-store';

/**
 * Sessions of an expanded sidebar project, inline under its row: status dot,
 * agent icon, name, status. A click opens it as Settings > Workspace &
 * Sessions > Open sessions in says (a new tab by default); ⌥-click the other way.
 */
export function ProjectSessionsInline({ projectId }: { projectId: string }) {
  const t = useMessages().projects.inline;
  const all = useSessionsStore((s) => s.sessions);
  const loaded = useSessionsStore((s) => s.loaded);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);
  const sessions = useMemo(() => all.filter((x) => x.projectId === projectId), [all, projectId]);

  const onSelect = (sessionId: string, { optionHeld }: { optionHeld: boolean }): void =>
    void openInWorkspace({ kind: 'session', sessionId }, optionHeld);

  const notice = !loaded
    ? t.loading
    : !databaseAvailable
      ? t.databaseUnavailable
      : sessions.length === 0
        ? t.empty
        : null;

  return (
    <div
      id={`project-sessions-${projectId}`}
      data-testid="project-sessions-inline"
      data-project-id={projectId}
      data-count={loaded ? sessions.length : undefined}
      role="group"
      aria-label={t.label}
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
