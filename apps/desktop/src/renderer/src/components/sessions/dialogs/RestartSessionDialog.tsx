import { useEffect, useId, useState } from 'react';
import type { AgentInfo, TermHubSession } from '@termhub/shared';
import { AlertTriangle, Info, Loader2, RotateCcw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import {
  AGENT_STATUS_LABEL,
  findAgent,
  isAgentSession,
  supportsLaunchMode,
  type RestartAgentAction,
} from '@renderer/lib/agents';
import type { AppError } from '@renderer/lib/app-error';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { cn } from '@renderer/lib/utils';
import { useAgentsStore } from '@renderer/stores/agents-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { SessionStatusBadge } from '../SessionStatusBadge';
import { DialogError, SessionSummary } from './form';

/**
 * Explicit relaunch of a non-live session in a NEW tmux session (never
 * automatic). The previous process and its memory are gone: this starts a
 * fresh login shell in the working directory. The startup command is typed
 * again only if the user ticks the box (unchecked by default). For an agent
 * session the user chooses what happens with the agent; the default is the
 * shell only (an agent is never started without an explicit choice).
 */
export function RestartSessionDialog({
  session,
  initialAgentAction,
  onClose,
}: {
  session: TermHubSession;
  /** Preselected agent choice (e.g. the recovery panel's "Resume conversation"); falls back to none if unavailable. */
  initialAgentAction?: RestartAgentAction;
  onClose: () => void;
}) {
  const restart = useSessionsStore((s) => s.restart);
  const [runCommand, setRunCommand] = useState(false);
  const agentSession = isAgentSession(session.agentType);
  const [agentAction, setAgentAction] = useState<RestartAgentAction>(
    agentSession ? (initialAgentAction ?? 'none') : 'none',
  );
  const [error, setError] = useState<AppError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const checkboxId = useId();
  const command = session.startup.mode === 'command' ? session.startup.command : null;

  const onConfirm = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const result = await restart(
      session.id,
      agentSession
        ? { runStartupCommand: false, agentAction }
        : { runStartupCommand: command !== null && runCommand },
    );
    setSubmitting(false);
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogContent data-testid="restart-session-dialog">
        <DialogHeader>
          <DialogTitle>Restart this session?</DialogTitle>
          <DialogDescription>
            A new tmux session with a fresh login shell starts in the working directory.
            {agentSession ? ` Choose whether ${AGENT_LABEL[session.agentType]} starts in it.` : ''}
          </DialogDescription>
        </DialogHeader>

        <SessionSummary
          name={session.name}
          detail={session.workingDirectory}
          aside={<SessionStatusBadge status={session.status} testId="restart-session-status" />}
        />

        <p className="flex gap-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
          <span>
            The previous process and its memory state cannot be restored. Anything that was running must be
            started again.
          </span>
        </p>

        {session.startupUnreadable ? <StartupUnreadableNotice /> : null}

        {agentSession ? (
          <AgentActionChoice session={session} value={agentAction} onChange={setAgentAction} />
        ) : null}

        {!agentSession && command !== null ? (
          <label
            htmlFor={checkboxId}
            className="grid gap-1.5 rounded-md border border-border-subtle bg-background/60 px-3 py-2.5 text-sm"
          >
            <span className="flex items-center gap-2 text-foreground/90">
              <input
                id={checkboxId}
                type="checkbox"
                data-testid="restart-session-run-command"
                checked={runCommand}
                onChange={(event) => setRunCommand(event.target.checked)}
                className="size-3.5 accent-[var(--th-accent)]"
              />
              Also run the startup command
            </span>
            <code className="block truncate pl-5.5 font-mono text-xs text-foreground/80 select-text" title={command}>
              {command}
            </code>
          </label>
        ) : null}

        {error ? <DialogError testId="restart-session-error" error={error} /> : null}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" autoFocus disabled={submitting}>
              Cancel
            </Button>
          </DialogClose>
          <Button data-testid="restart-session-confirm" disabled={submitting} onClick={() => void onConfirm()}>
            {submitting ? <Loader2 className="animate-spin" /> : <RotateCcw />}
            Restart
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The stored startup configuration was unreadable: the restart runs a plain shell, never a guessed command. */
export function StartupUnreadableNotice({ className }: { className?: string }) {
  return (
    <p
      data-testid="startup-unreadable-notice"
      className={cn(
        'flex gap-2 rounded-md border border-warning/35 bg-warning/8 px-3 py-2 text-xs text-foreground/85',
        className,
      )}
    >
      <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
      <span>
        The saved startup settings of this session could not be read. A restart runs a plain login shell; no startup
        command is run.
      </span>
    </p>
  );
}

interface ActionOption {
  action: RestartAgentAction;
  label: string;
  hint: string;
  /** Why the option cannot be chosen, or null. */
  disabledReason: string | null;
}

/** Radios of what a restart does with the agent (agent sessions only). */
function AgentActionChoice({
  session,
  value,
  onChange,
}: {
  session: TermHubSession;
  value: RestartAgentAction;
  onChange: (action: RestartAgentAction) => void;
}) {
  const agents = useAgentsStore((s) => s.agents);
  const loadAgents = useAgentsStore((s) => s.load);
  const labelId = useId();

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  const name = AGENT_LABEL[session.agentType];
  const info: AgentInfo | null = findAgent(agents, session.agentType);
  /** Unknown detection (not loaded): Main validates anyway, nothing is disabled up front. */
  const unavailable = info !== null && info.status !== 'available';
  const unsupported = (mode: 'continue-last' | 'resume' | 'picker'): string | null =>
    info !== null && info.status === 'available' && !supportsLaunchMode(info.capabilities, mode)
      ? `Not supported by this ${name} version.`
      : null;
  const notAvailable = unavailable ? `${name} is not available.` : null;

  const options: ActionOption[] = [
    {
      action: 'resume',
      label: 'Resume the recorded conversation',
      hint: session.externalSessionId ?? '',
      disabledReason:
        notAvailable ??
        (session.externalSessionId === null
          ? 'No conversation id was recorded for this session. Use "Continue the most recent" or "Pick a conversation".'
          : unsupported('resume')),
    },
    {
      action: 'continue-last',
      label: 'Continue the most recent conversation',
      hint: `${name}'s most recent conversation in this directory`,
      disabledReason: notAvailable ?? unsupported('continue-last'),
    },
    {
      action: 'picker',
      label: 'Pick a conversation',
      hint: `${name}'s own conversation picker`,
      disabledReason: notAvailable ?? unsupported('picker'),
    },
    {
      action: 'new',
      label: 'Start a new conversation',
      hint: `A fresh ${name} conversation`,
      disabledReason: notAvailable,
    },
    {
      action: 'none',
      label: 'Shell only',
      hint: `Do not start ${name}; you can start it yourself`,
      disabledReason: null,
    },
  ];

  const selectedDisabled = options.find((o) => o.action === value)?.disabledReason != null;
  useEffect(() => {
    // Detection changed under the selection (e.g. the agent disappeared): back to the safe default.
    if (selectedDisabled) onChange('none');
  }, [selectedDisabled, onChange]);

  return (
    <div className="grid gap-1.5">
      <span id={labelId} className="text-sm font-medium text-foreground/90">
        {name}
      </span>
      {unavailable && info ? (
        <p
          data-testid="restart-agent-unavailable"
          className="flex gap-2 rounded-md border border-warning/35 bg-warning/8 px-3 py-2 text-xs text-foreground/85"
        >
          <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 break-words select-text">
            {AGENT_STATUS_LABEL[info.status]}
            {info.reason ? `: ${info.reason}` : ''}. Only the shell can be started.
          </span>
        </p>
      ) : null}
      <div role="radiogroup" aria-labelledby={labelId} className="grid gap-1">
        {options.map((option) => {
          const disabled = option.disabledReason !== null;
          const checked = value === option.action;
          return (
            <label
              key={option.action}
              className={cn(
                'flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 transition-colors',
                checked ? 'border-primary/60 bg-primary/8' : 'border-border hover:border-border-strong',
                disabled && 'cursor-not-allowed hover:border-border',
              )}
            >
              <input
                type="radio"
                name="restart-agent-action"
                data-testid={`restart-agent-${option.action}`}
                checked={checked}
                disabled={disabled}
                onChange={() => onChange(option.action)}
                className="mt-0.5 size-3.5 shrink-0 accent-[var(--th-accent)]"
              />
              <span className="min-w-0">
                <span className={cn('block text-sm text-foreground/90', disabled && 'text-muted-foreground')}>
                  {option.label}
                  {option.action === 'none' ? (
                    <span className="ml-1.5 text-2xs text-subtle-foreground">default</span>
                  ) : null}
                </span>
                {disabled ? (
                  <span
                    data-testid={`restart-agent-${option.action}-reason`}
                    className="block text-2xs text-muted-foreground"
                  >
                    {option.disabledReason}
                  </span>
                ) : option.hint ? (
                  <span
                    className={cn(
                      'block truncate text-2xs text-muted-foreground',
                      option.action === 'resume' && 'font-mono select-text',
                    )}
                    title={option.hint}
                  >
                    {option.hint}
                  </span>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
