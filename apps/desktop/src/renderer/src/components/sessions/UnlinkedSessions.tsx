import type { TmuxSessionInfo } from '@termhub/shared';
import { Link2, Square } from 'lucide-react';

import { IconButton } from '@renderer/components/ui/icon-button';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { useShownSession } from '@renderer/hooks/use-shown-session';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { shortSessionId } from '@renderer/lib/tmux-names';
import { cn } from '@renderer/lib/utils';
import { openTargetPhrase } from '@renderer/lib/workspace-preferences';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';

const SECTION_HEADING = 'text-2xs font-semibold tracking-[0.06em] text-subtle-foreground uppercase';

/**
 * Managed (`termhub_`) tmux sessions without a TermHub record: attach, adopt
 * into a project, or stop (confirmed). Never deleted automatically. Rendered
 * only when there is at least one.
 */
export function UnlinkedSessions() {
  const unlinked = useSessionsStore((s) => s.unlinked);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const hasProjects = useProjectsStore((s) => s.projects.length > 0);
  const openDialog = useSessionsStore((s) => s.openDialog);
  const shownUnlinkedName = useShownSession().unlinked?.name ?? null;

  if (unlinked.length === 0) return null;

  const adoptDisabledReason = !databaseAvailable
    ? 'The database is unavailable: sessions cannot be linked to a project.'
    : !hasProjects
      ? 'Add a project first.'
      : null;

  return (
    <div data-testid="unlinked-sessions" role="group" aria-labelledby="sidebar-unlinked-heading" className="mt-3">
      <p
        id="sidebar-unlinked-heading"
        className={`px-2.5 pb-1 ${SECTION_HEADING}`}
        title="TermHub-managed tmux sessions that belong to no project (e.g. created by an earlier version, or whose record was deleted). They are never deleted automatically."
      >
        Unlinked
        <span className="ml-1.5 font-mono font-normal tracking-normal tabular-nums">{unlinked.length}</span>
      </p>
      <ul className="space-y-px">
        {unlinked.map((session) => (
          <li key={session.name}>
            <UnlinkedItem
              session={session}
              active={shownUnlinkedName === session.name}
              adoptDisabledReason={adoptDisabledReason}
              onAttach={(optionHeld) => void openInWorkspace({ kind: 'unlinked', tmuxName: session.name }, optionHeld)}
              onAdopt={() => openDialog({ kind: 'adopt', sessionName: session.name })}
              onStop={() => openDialog({ kind: 'stop-unlinked', sessionName: session.name })}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

interface UnlinkedItemProps {
  session: TmuxSessionInfo;
  active: boolean;
  adoptDisabledReason: string | null;
  /** `optionHeld`: ⌥-click (opens the other way than Settings > Workspace & Sessions > Open sessions in). */
  onAttach: (optionHeld: boolean) => void;
  onAdopt: () => void;
  onStop: () => void;
}

function UnlinkedItem({ session, active, adoptDisabledReason, onAttach, onAdopt, onStop }: UnlinkedItemProps) {
  const attached = session.attachedClients > 0;
  const openSessionIn = useWorkspacePreferencesStore((s) => s.preferences.openSessionIn);
  return (
    <div
      data-testid="unlinked-session-item"
      data-tmux-name={session.name}
      data-active={active ? 'true' : 'false'}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'group relative flex h-8 items-center rounded-md transition-colors',
        active ? 'bg-primary/12' : 'hover:bg-surface-3',
      )}
    >
      {active ? (
        <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-primary" />
      ) : null}
      <button
        type="button"
        title={`${session.name}\nClick to attach ${openTargetPhrase(openSessionIn, false)} (⌥-click: ${openTargetPhrase(openSessionIn, true)})`}
        onClick={(event) => onAttach(event.altKey)}
        className="app-no-drag flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-md pr-14 pl-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <StatusIndicator
          state={attached ? 'running' : 'detached'}
          label={attached ? 'Client attached' : 'No client attached'}
        />
        <span className="min-w-0 flex-1 truncate font-mono text-sm text-foreground/80">
          {shortSessionId(session.name)}
        </span>
      </button>
      <div
        className={cn(
          'absolute right-1 flex items-center gap-0.5 transition-opacity',
          'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
        )}
      >
        <IconButton
          label={adoptDisabledReason ?? 'Add to a project…'}
          data-testid="unlinked-adopt"
          disabled={adoptDisabledReason !== null}
          onClick={onAdopt}
        >
          <Link2 />
        </IconButton>
        <IconButton label="Stop this tmux session…" variant="destructive" data-testid="unlinked-stop" onClick={onStop}>
          <Square />
        </IconButton>
      </div>
    </div>
  );
}
