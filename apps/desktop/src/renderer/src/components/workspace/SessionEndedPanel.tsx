import type { TerminalExitedEvent, TermHubSession } from '@termhub/shared';
import { AlertTriangle, CircleSlash, History, RotateCcw, Trash2 } from 'lucide-react';

import { StartupUnreadableNotice } from '@renderer/components/sessions/dialogs/RestartSessionDialog';
import { Button } from '@renderer/components/ui/button';
import { isAgentSession } from '@renderer/lib/agents';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { EmptyState } from '@renderer/components/ui/empty-state';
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

  const content = (() => {
    switch (session.status) {
      case 'recovery_required':
        return {
          tone: 'warning' as const,
          icon: <History />,
          title: 'Session lost',
          message:
            'This session was lost (Mac restart or tmux server stopped). The previous process and its memory state cannot be restored.',
        };
      case 'error':
        return {
          tone: 'destructive' as const,
          icon: <AlertTriangle />,
          title: 'Session error',
          message:
            'The last operation on this session failed, and its tmux session does not exist. You can try to restart it.',
        };
      default:
        return {
          tone: 'default' as const,
          icon: <CircleSlash />,
          title: 'Session ended',
          message: 'The process exited.',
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
              Exit code <span className="font-mono text-foreground/85">{exit.exitCode}</span>
              {exit.signal !== null ? (
                <>
                  {' '}
                  · signal <span className="font-mono text-foreground/85">{exit.signal}</span>
                </>
              ) : null}
            </p>
          ) : null}
          <p className="mt-2">
            Restarting opens a new shell in{' '}
            <span className="font-mono text-foreground/85 select-text">{session.workingDirectory}</span>
            {agent
              ? `; you choose whether ${agent} starts again.`
              : session.startup.mode === 'command'
                ? '; you choose whether the startup command runs again.'
                : '.'}
          </p>
          {session.startupUnreadable ? <StartupUnreadableNotice className="mt-2 text-left" /> : null}
          {agent ? (
            <p data-testid="session-ended-agent-hint" className="mt-1">
              The {agent} conversation itself may still be resumable from {agent}&apos;s own history: Restart… lets you
              ask {agent} to resume it
              {session.externalSessionId ? ' (TermHub recorded its conversation id)' : ''}. Whether it works depends on{' '}
              {agent}, not on TermHub.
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
            Restart…
          </Button>
          <Button variant="ghost" onClick={() => void requestDelete(session.id)}>
            <Trash2 />
            Delete…
          </Button>
        </>
      }
    />
  );
}
