import { useState, type ReactNode } from 'react';
import type { TmuxSessionDetails } from '@termhub/shared';
import { Activity, Check, Copy, Folder, Hash, Maximize2, RotateCcw, Square, SquareTerminal, Unplug } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { Separator } from '@renderer/components/ui/separator';
import { StatusIndicator, type IndicatorState } from '@renderer/components/ui/status-indicator';
import { SessionStatusBadge } from '@renderer/components/sessions/SessionStatusBadge';
import { useSessionDetails } from '@renderer/hooks/use-session-details';
import type { ShownSession } from '@renderer/hooks/use-shown-session';
import { isLiveSession } from '@renderer/lib/session-status';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useTerminalStore, type TerminalStatus } from '@renderer/stores/terminal-store';

import { StopSessionDialog, type StopTarget } from './StopSessionDialog';

const STATUS: Record<
  TerminalStatus,
  {
    label: string;
    variant: 'success' | 'default' | 'secondary' | 'warning' | 'destructive';
    indicator: IndicatorState;
  }
> = {
  idle: { label: 'No client', variant: 'secondary', indicator: 'neutral' },
  attaching: { label: 'Attaching', variant: 'default', indicator: 'pending' },
  attached: { label: 'Attached', variant: 'success', indicator: 'running' },
  detached: { label: 'Detached', variant: 'secondary', indicator: 'detached' },
  exited: { label: 'Disconnected', variant: 'warning', indicator: 'detached' },
  ended: { label: 'Session ended', variant: 'secondary', indicator: 'neutral' },
  error: { label: 'Error', variant: 'destructive', indicator: 'error' },
};

function formatRelative(epochMs: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - epochMs) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(epochMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function DetailItem({
  icon,
  label,
  testId,
  className,
  children,
}: {
  icon: ReactNode;
  label: string;
  testId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`flex min-w-0 items-center gap-1.5 [&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:text-subtle-foreground ${className ?? ''}`}
      title={label}
    >
      {icon}
      <span data-testid={testId} className="min-w-0 truncate font-mono text-foreground/80 select-text">
        {children}
      </span>
    </span>
  );
}

/** Live details of the attached session; always rendered with the terminal so it never resizes it. */
function SessionDetailsRow({ details }: { details: TmuxSessionDetails | null }) {
  const placeholder = '—';
  return (
    <div
      data-testid="session-info"
      className="flex h-7 shrink-0 items-center gap-4 border-b border-border-subtle bg-background px-4 text-xs text-muted-foreground"
    >
      <DetailItem
        icon={<SquareTerminal />}
        label="Current command"
        testId="session-info-command"
        className="max-w-[12rem] shrink-0"
      >
        {details ? details.paneCurrentCommand || placeholder : placeholder}
      </DetailItem>
      <DetailItem
        icon={<Folder />}
        label={details ? `Working directory: ${details.paneCurrentPath}` : 'Working directory'}
        testId="session-info-cwd"
        className="flex-1"
      >
        {details?.paneCurrentPath || placeholder}
      </DetailItem>
      <DetailItem icon={<Hash />} label="Pane process id" testId="session-info-pid" className="shrink-0">
        {details ? String(details.panePid) : placeholder}
      </DetailItem>
      <DetailItem icon={<Maximize2 />} label="Pane size (columns × rows)" className="shrink-0">
        {details ? `${details.width}×${details.height}` : placeholder}
      </DetailItem>
      <DetailItem
        icon={<Activity />}
        label={details ? `Last activity: ${new Date(details.activityAt).toLocaleString()}` : 'Last activity'}
        testId="session-info-activity"
        className="shrink-0"
      >
        {details ? formatRelative(details.activityAt, Date.now()) : placeholder}
      </DetailItem>
      {details?.paneDead ? (
        <Badge variant="warning" data-testid="session-info-pane-dead">
          Process exited
        </Badge>
      ) : null}
    </div>
  );
}

/**
 * The agent conversation id recorded by TermHub (copyable). Shown only when
 * known: TermHub never guesses it.
 */
function ExternalSessionId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard
      .writeText(id)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {
        // Clipboard refused (rare): the id stays selectable in the tooltip / text.
      });
  };
  return (
    <button
      type="button"
      data-testid="session-info-external-id"
      data-external-id={id}
      onClick={copy}
      title={`Agent conversation id: ${id}\nClick to copy`}
      aria-label={copied ? 'Conversation id copied' : `Copy agent conversation id ${id}`}
      className="app-no-drag flex max-w-[11rem] min-w-0 shrink items-center gap-1 rounded-sm px-1 py-px font-mono text-2xs text-subtle-foreground outline-none hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3 [&_svg]:shrink-0"
    >
      <span className="min-w-0 truncate">{id}</span>
      {copied ? <Check className="text-success" /> : <Copy />}
    </button>
  );
}

/** Header of the Workspace: shown session, client status, detach / re-attach / stop. */
export function SessionInfoBar({ shown }: { shown: ShownSession }) {
  const status = useTerminalStore((s) => s.status);
  const currentClient = useTerminalStore((s) => s.currentClient);
  const busy = useTerminalStore((s) => s.busy);
  const detach = useTerminalStore((s) => s.detach);
  const attach = useTerminalStore((s) => s.attach);
  const projectName = useProjectsStore((s) =>
    shown.record ? (s.projects.find((p) => p.id === shown.record?.projectId)?.name ?? null) : null,
  );

  const { details } = useSessionDetails(currentClient?.sessionName ?? null, currentClient?.clientId ?? null);
  const [stopOpen, setStopOpen] = useState(false);

  const { record, unlinked, tmuxName } = shown;
  /** The shown tmux session still exists (per the latest listing). */
  const exists = record ? isLiveSession(record) : unlinked !== null;
  const meta = STATUS[status];
  const canReattach = !currentClient && exists && tmuxName !== null && status !== 'attaching';
  const canStop = exists && tmuxName !== null && status !== 'attaching';
  const stopTarget: StopTarget | null = !tmuxName
    ? null
    : record
      ? { kind: 'linked', sessionId: record.id, name: record.name, tmuxSessionName: record.tmuxSessionName }
      : { kind: 'unlinked', tmuxSessionName: tmuxName };

  return (
    <>
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-3 border-b border-border-subtle bg-background pr-2.5 pl-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Badge variant={meta.variant} data-testid="terminal-status" data-status={status}>
            <StatusIndicator state={meta.indicator} />
            {meta.label}
          </Badge>
          {record ? (
            <>
              <span
                data-testid="session-info-name"
                className="app-no-drag max-w-[16rem] shrink-0 truncate text-sm font-medium text-foreground/90 select-text"
                title={record.name}
              >
                {record.name}
              </span>
              <SessionStatusBadge status={record.status} compact testId="session-info-status" />
              <SessionAgent agentType={record.agentType} label />
              {projectName ? (
                <span data-testid="session-info-project" className="shrink-0 truncate text-xs text-muted-foreground">
                  {projectName}
                </span>
              ) : null}
              <Separator orientation="vertical" className="h-3.5" />
              <span
                data-testid="session-info-tmux"
                className="app-no-drag min-w-0 shrink-[3] truncate font-mono text-2xs text-subtle-foreground select-text"
                title={`tmux session ${record.tmuxSessionName}`}
              >
                {record.tmuxSessionName}
              </span>
              {record.externalSessionId ? <ExternalSessionId id={record.externalSessionId} /> : null}
            </>
          ) : tmuxName ? (
            <>
              <span
                data-testid="session-info-tmux"
                className="app-no-drag min-w-0 truncate font-mono text-sm text-foreground/90 select-text"
              >
                {tmuxName}
              </span>
              {unlinked ? (
                <>
                  <Badge variant="outline" title="Managed tmux session that belongs to no project">
                    Unlinked
                  </Badge>
                  <Separator orientation="vertical" className="h-3.5" />
                  <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
                    {unlinked.windows} {unlinked.windows === 1 ? 'window' : 'windows'} ·{' '}
                    {unlinked.attachedClients} {unlinked.attachedClients === 1 ? 'client' : 'clients'}
                  </span>
                </>
              ) : null}
            </>
          ) : (
            <span className="text-sm text-muted-foreground">No session selected</span>
          )}
        </div>

        {currentClient ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="detach-btn"
            disabled={busy}
            onClick={() => void detach()}
            title="Detach this view. The tmux session keeps running."
          >
            <Unplug />
            Detach
          </Button>
        ) : null}
        {canReattach && tmuxName ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="reattach-btn"
            disabled={busy}
            onClick={() => void attach(tmuxName)}
            title={`Attach a new view to ${record?.name ?? tmuxName}`}
          >
            <RotateCcw />
            Re-attach
          </Button>
        ) : null}
        {canStop ? (
          <Button
            variant="ghost"
            size="sm"
            data-testid="stop-session-btn"
            className="text-destructive hover:bg-destructive/12 hover:text-destructive"
            disabled={busy}
            onClick={() => setStopOpen(true)}
            title="Stop the tmux session and its processes"
          >
            <Square />
            Stop session…
          </Button>
        ) : null}
      </header>
      {currentClient ? <SessionDetailsRow details={details} /> : null}
      {stopOpen && stopTarget ? (
        <StopSessionDialog
          target={stopTarget}
          currentCommand={details?.paneCurrentCommand ?? null}
          onClose={() => setStopOpen(false)}
        />
      ) : null}
    </>
  );
}
