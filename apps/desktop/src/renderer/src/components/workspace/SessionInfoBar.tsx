import { useState, type ReactNode } from 'react';
import { copyText } from '@renderer/lib/clipboard';
import type { TmuxSessionDetails } from '@termhub/shared';
import { Activity, Check, Copy, Folder, Hash, History, Maximize2, RotateCcw, ScanSearch, Square, SquareTerminal, Unplug } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { Separator } from '@renderer/components/ui/separator';
import { StatusIndicator, type IndicatorState } from '@renderer/components/ui/status-indicator';
import { SessionStatusBadge } from '@renderer/components/sessions/SessionStatusBadge';
import { useSessionDetails } from '@renderer/hooks/use-session-details';
import type { PaneSession } from '@renderer/hooks/use-shown-session';
import { formatDateTime } from '@renderer/lib/i18n/format';
import type { Messages } from '@renderer/lib/i18n/messages';
import type { PaneViewState } from '@renderer/lib/pane-state';
import type { Language } from '@termhub/shared/language';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { StopSessionDialog, type StopTarget } from './StopSessionDialog';

/** `terminal-status` badge of the ACTIVE pane (`data-status` keeps the Phase 3 values). Labels: `m.workspace.clientStatus`. */
const STATUS: Record<
  PaneViewState | 'idle',
  {
    variant: 'success' | 'default' | 'secondary' | 'warning' | 'destructive';
    indicator: IndicatorState;
  }
> = {
  idle: { variant: 'secondary', indicator: 'neutral' },
  empty: { variant: 'secondary', indicator: 'neutral' },
  attaching: { variant: 'default', indicator: 'pending' },
  attached: { variant: 'success', indicator: 'running' },
  detached: { variant: 'secondary', indicator: 'detached' },
  exited: { variant: 'warning', indicator: 'detached' },
  ended: { variant: 'secondary', indicator: 'neutral' },
  error: { variant: 'destructive', indicator: 'error' },
};

function formatRelative(epochMs: number, now: number, m: Messages['workspace']['activity'], language: Language): string {
  const seconds = Math.max(0, Math.round((now - epochMs) / 1000));
  if (seconds < 5) return m.justNow;
  if (seconds < 60) return m.secondsAgo(seconds);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return m.minutesAgo(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return m.hoursAgo(hours);
  return formatDateTime(language, epochMs, { month: 'short', day: 'numeric' });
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
  const m = useMessages();
  const language = useLanguage();
  const t = m.workspace.infoBar;
  return (
    <div
      data-testid="session-info"
      className="flex h-7 shrink-0 items-center gap-4 border-b border-border-subtle bg-background px-4 text-xs text-muted-foreground"
    >
      <DetailItem
        icon={<SquareTerminal />}
        label={t.currentCommand}
        testId="session-info-command"
        className="max-w-[12rem] shrink-0"
      >
        {details ? details.paneCurrentCommand || placeholder : placeholder}
      </DetailItem>
      <DetailItem
        icon={<Folder />}
        label={details ? t.workingDirectoryIs(details.paneCurrentPath) : t.workingDirectory}
        testId="session-info-cwd"
        className="flex-1"
      >
        {details?.paneCurrentPath || placeholder}
      </DetailItem>
      <DetailItem icon={<Hash />} label={t.panePid} testId="session-info-pid" className="shrink-0">
        {details ? String(details.panePid) : placeholder}
      </DetailItem>
      <DetailItem icon={<Maximize2 />} label={t.paneSize} className="shrink-0">
        {details ? `${details.width}×${details.height}` : placeholder}
      </DetailItem>
      <DetailItem
        icon={<Activity />}
        label={details ? t.lastActivityAt(formatDateTime(language, details.activityAt)) : t.lastActivity}
        testId="session-info-activity"
        className="shrink-0"
      >
        {details ? formatRelative(details.activityAt, Date.now(), m.workspace.activity, language) : placeholder}
      </DetailItem>
      {details?.paneDead ? (
        <Badge variant="warning" data-testid="session-info-pane-dead">
          {t.processExited}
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
  const m = useMessages();
  const copy = (): void => {
    // Copy refused (rare): the id stays selectable in the tooltip / text.
    if (!copyText(id)) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
      data-testid="session-info-external-id"
      data-external-id={id}
      onClick={copy}
      title={m.workspace.infoBar.conversationIdTitle(id)}
      aria-label={copied ? m.workspace.infoBar.conversationIdCopied : m.workspace.infoBar.copyConversationId(id)}
      className="app-no-drag flex max-w-[11rem] min-w-0 shrink items-center gap-1 rounded-sm px-1 py-px font-mono text-2xs text-subtle-foreground outline-none hover:bg-surface-3 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3 [&_svg]:shrink-0"
    >
      <span className="min-w-0 truncate">{id}</span>
      {copied ? <Check className="text-success" /> : <Copy />}
    </button>
  );
}

/** Header of the Workspace: the ACTIVE pane's session, client status, detach / re-attach / stop. */
export function SessionInfoBar({ pane }: { pane: PaneSession | null }) {
  const attachPane = useWorkspaceStore((s) => s.attachPane);
  const detachPane = useWorkspaceStore((s) => s.detachPane);
  const record = pane?.record ?? null;
  const unlinked = pane?.unlinked ?? null;
  const tmuxName = pane?.tmuxName ?? null;
  const currentClient = pane?.client?.client ?? null;
  const busy = pane?.client?.busy ?? false;
  const projectName = useProjectsStore((s) =>
    record ? (s.projects.find((p) => p.id === record.projectId)?.name ?? null) : null,
  );

  const { details } = useSessionDetails(currentClient?.sessionName ?? null, currentClient?.clientId ?? null);
  const [stopOpen, setStopOpen] = useState(false);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const toggleInspector = useUiStore((s) => s.toggleInspector);
  const historyOpen = useUiStore((s) => s.historyOpen);
  const toggleHistory = useUiStore((s) => s.toggleHistory);
  const m = useMessages();
  const t = m.workspace.infoBar;

  /** `data-status` values of Phase 3/4: idle without a pane or for an empty pane. */
  const status: PaneViewState | 'idle' = !pane || pane.state === 'empty' ? 'idle' : pane.state;
  /** The shown tmux session still exists (per the latest listing). */
  const exists = pane?.live === true;
  const meta = STATUS[status];
  const attaching = status === 'attaching';
  const canReattach = !currentClient && exists && tmuxName !== null && !attaching;
  const canStop = exists && tmuxName !== null && !attaching;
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
            {m.workspace.clientStatus[status]}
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
                title={t.tmuxSessionTitle(record.tmuxSessionName)}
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
                  <Badge variant="outline" title={t.unlinkedTitle}>
                    {t.unlinked}
                  </Badge>
                  <Separator orientation="vertical" className="h-3.5" />
                  <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground">
                    {t.windows(unlinked.windows)} · {t.clients(unlinked.attachedClients)}
                  </span>
                </>
              ) : null}
            </>
          ) : (
            <span className="text-sm text-muted-foreground">{pane ? t.emptyPane : t.noSessionSelected}</span>
          )}
        </div>

        {record?.agentType === 'shell' ? (
          <Button
            variant={historyOpen ? 'secondary' : 'outline'}
            size="sm"
            data-testid="session-history"
            aria-pressed={historyOpen}
            onClick={toggleHistory}
            title={m.shellHistory.toggleTitle}
          >
            <History />
            {m.shellHistory.toggle}
          </Button>
        ) : null}
        {record ? (
          <Button
            variant={inspectorOpen ? 'secondary' : 'outline'}
            size="sm"
            data-testid="session-inspect"
            aria-pressed={inspectorOpen}
            onClick={toggleInspector}
            title={m.inspector.toggleTitle}
          >
            <ScanSearch />
            {m.inspector.toggle}
          </Button>
        ) : null}
        {currentClient ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="detach-btn"
            disabled={busy}
            onClick={() => void detachPane(pane?.paneId)}
            title={t.detachTitle}
          >
            <Unplug />
            {t.detach}
          </Button>
        ) : null}
        {canReattach && tmuxName ? (
          <Button
            variant="outline"
            size="sm"
            data-testid="reattach-btn"
            disabled={busy}
            onClick={() => void attachPane(pane?.paneId)}
            title={t.reattachTitle(record?.name ?? tmuxName)}
          >
            <RotateCcw />
            {t.reattach}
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
            title={t.stopTitle}
          >
            <Square />
            {t.stopSession}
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
