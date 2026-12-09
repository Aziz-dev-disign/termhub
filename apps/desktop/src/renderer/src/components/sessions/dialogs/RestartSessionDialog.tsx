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
  findAgent,
  isAgentSession,
  supportsLaunchMode,
  type RestartAgentAction,
} from '@renderer/lib/agents';
import type { AppError } from '@renderer/lib/app-error';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { cn } from '@renderer/lib/utils';
import { useAgentsStore } from '@renderer/stores/agents-store';
import { useMessages } from '@renderer/stores/language-store';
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
  const m = useMessages();
  const t = m.sessions.restart;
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
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>
            {t.description}
            {agentSession ? t.chooseAgent(AGENT_LABEL[session.agentType]) : ''}
          </DialogDescription>
        </DialogHeader>

        <SessionSummary
          name={session.name}
          detail={session.workingDirectory}
          aside={<SessionStatusBadge status={session.status} testId="restart-session-status" />}
        />

        <p className="flex gap-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
          <span>{t.memoryLost}</span>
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
              {t.runStartupCommand}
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
              {m.common.cancel}
            </Button>
          </DialogClose>
          <Button data-testid="restart-session-confirm" disabled={submitting} onClick={() => void onConfirm()}>
            {submitting ? <Loader2 className="animate-spin" /> : <RotateCcw />}
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The stored startup configuration was unreadable: the restart runs a plain shell, never a guessed command. */
export function StartupUnreadableNotice({ className }: { className?: string }) {
  const m = useMessages();
  return (
    <p
      data-testid="startup-unreadable-notice"
      className={cn(
        'flex gap-2 rounded-md border border-warning/35 bg-warning/8 px-3 py-2 text-xs text-foreground/85',
        className,
      )}
    >
      <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
      <span>{m.sessions.restart.startupUnreadable}</span>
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

  const m = useMessages();
  const t = m.sessions.restart;
  const name = AGENT_LABEL[session.agentType];
  const info: AgentInfo | null = findAgent(agents, session.agentType);
  /** Unknown detection (not loaded): Main validates anyway, nothing is disabled up front. */
  const unavailable = info !== null && info.status !== 'available';
  const unsupported = (mode: 'continue-last' | 'resume' | 'picker'): string | null =>
    info !== null && info.status === 'available' && !supportsLaunchMode(info.capabilities, mode)
      ? t.unsupported(name)
      : null;
  const notAvailable = unavailable ? t.notAvailable(name) : null;

  const options: ActionOption[] = [
    {
      action: 'resume',
      label: t.actions.resume,
      hint: session.externalSessionId ?? '',
      disabledReason:
        notAvailable ??
        (session.externalSessionId === null
          ? t.actions.noRecordedId
          : unsupported('resume')),
    },
    {
      action: 'continue-last',
      label: t.actions.continueLast,
      hint: t.actions.continueLastHint(name),
      disabledReason: notAvailable ?? unsupported('continue-last'),
    },
    {
      action: 'picker',
      label: t.actions.picker,
      hint: t.actions.pickerHint(name),
      disabledReason: notAvailable ?? unsupported('picker'),
    },
    {
      action: 'new',
      label: t.actions.new,
      hint: t.actions.newHint(name),
      disabledReason: notAvailable,
    },
    {
      action: 'none',
      label: t.actions.none,
      hint: t.actions.noneHint(name),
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
            {m.agents.status[info.status]}
            {info.reason ? `: ${info.reason}` : ''}
            {t.onlyShell}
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
                    <span className="ml-1.5 text-2xs text-subtle-foreground">{t.defaultTag}</span>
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
