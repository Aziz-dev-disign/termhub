import type { TerminalExitedEvent, TermHubSession } from '@termhub/shared';
import { AlertTriangle, CircleSlash, History, RotateCcw, Trash2 } from 'lucide-react';

import { StartupUnreadableNotice } from '@renderer/components/sessions/dialogs/RestartSessionDialog';
import { Button } from '@renderer/components/ui/button';
import { isAgentSession } from '@renderer/lib/agents';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { useMessages } from '@renderer/stores/language-store';
import { useEngineStatus } from '@renderer/stores/system-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

/**
 * A selected session whose tmux session no longer exists. Honest about what
 * happened and what is possible: a restart starts a NEW shell; the previous
 * process and its memory are never restored. Never restarts on its own.
 */
export function SessionEndedPanel({
  session,
  lastExit = null,
}: {
  session: TermHubSession;
  /** Exit seen by the pane's client, if it was attached when the session ended. */
  lastExit?: TerminalExitedEvent | null;
}) {
  const openDialog = useSessionsStore((s) => s.openDialog);
  const requestDelete = useSessionsStore((s) => s.requestDelete);
  const exit = lastExit?.sessionName === session.tmuxSessionName ? lastExit : null;
  const engine = useEngineStatus();
  const agent = isAgentSession(session.agentType) ? AGENT_LABEL[session.agentType] : null;
  const m = useMessages();
  const t = m.workspace.ended;

  const content = (() => {
    switch (session.status) {
      case 'recovery_required':
        return {
          tone: 'warning' as const,
          icon: <History />,
          title: t.lostTitle,
          message: t.lostMessage,
        };
      case 'error':
        return {
          tone: 'destructive' as const,
          icon: <AlertTriangle />,
          title: t.errorTitle,
          message: t.errorMessage,
        };
      default:
        return {
          tone: 'default' as const,
          icon: <CircleSlash />,
          title: t.endedTitle,
          message: t.endedMessage,
        };
    }
  })();

  return (
    <EmptyState
      data-testid="session-ended-panel"
      data-status={session.status}
      data-session-id={session.id}
      tone={content.tone}
      icon={content.icon}
      title={content.title}
      description={
        <>
          <p data-testid="session-ended-message">{content.message}</p>
          {exit ? (
            <p className="mt-1">
              {t.exitCode} <span className="font-mono text-foreground/85">{exit.exitCode}</span>
              {exit.signal !== null ? (
                <>
                  {' '}
                  · {m.workspace.empty.signal} <span className="font-mono text-foreground/85">{exit.signal}</span>
                </>
              ) : null}
            </p>
          ) : null}
          <p className="mt-2">
            {t.restartOpensIn}
            <span className="font-mono text-foreground/85 select-text">{session.workingDirectory}</span>
            {agent
              ? t.chooseAgent(agent)
              : session.startup.mode === 'command'
                ? t.chooseCommand
                : t.period}
          </p>
          {session.startupUnreadable ? <StartupUnreadableNotice className="mt-2 text-left" /> : null}
          {agent ? (
            <p data-testid="session-ended-agent-hint" className="mt-1">
              {t.agentHint(agent, session.externalSessionId !== null)}
            </p>
          ) : null}
        </>
      }
      actions={
        <>
          <Button
            data-testid="session-restart-btn"
            disabled={engine.state !== 'ok'}
            onClick={() => openDialog({ kind: 'restart', sessionId: session.id })}
          >
            <RotateCcw />
            {t.restart}
          </Button>
          <Button variant="ghost" onClick={() => void requestDelete(session.id)}>
            <Trash2 />
            {t.delete}
          </Button>
        </>
      }
    />
  );
}
