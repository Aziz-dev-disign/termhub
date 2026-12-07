import { useMemo, useState } from 'react';
import { AlertTriangle, Check, CircleSlash, Info, Loader2, RotateCcw, X } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import {
  planGroupedRestart,
  SKIP_REASON_LABEL,
  summarizeOutcomes,
  type GroupedRestartOutcome,
  type GroupedRestartPlanItem,
} from '@renderer/lib/recovery';
import { cn } from '@renderer/lib/utils';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

/**
 * Confirmation, progress and result of "Restart all as plain shells". The
 * plan is frozen when the dialog opens: what the user confirmed is exactly
 * what runs (a login shell per session; never the startup command, never an
 * agent).
 */
export function RestartAllDialog() {
  const state = useRecoveryStore((s) => s.groupedRestart);
  const close = useRecoveryStore((s) => s.closeGroupedRestart);
  const run = useRecoveryStore((s) => s.runGroupedRestart);
  const sessions = useSessionsStore((s) => s.sessions);
  const projects = useProjectsStore((s) => s.projects);
  // Frozen at open time (the listing keeps refreshing underneath).
  const [plan] = useState<GroupedRestartPlanItem[]>(() => planGroupedRestart(sessions, projects));
  const running = state.phase === 'running';
  const restartCount = useMemo(() => plan.filter((item) => item.action === 'restart').length, [plan]);

  return (
    <Dialog open onOpenChange={(open) => (open || running ? undefined : close())}>
      <DialogContent data-testid="recovery-restart-all-dialog" className="sm:max-w-lg" showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle>
            {state.phase === 'done' ? 'Restart finished' : 'Restart all as plain shells?'}
          </DialogTitle>
          <DialogDescription>
            {state.phase === 'done'
              ? 'Each session was handled independently.'
              : 'Each interrupted session gets a new login shell in its working directory.'}
          </DialogDescription>
        </DialogHeader>

        {state.phase === 'done' ? (
          <ResultView outcomes={state.outcomes} />
        ) : (
          <>
            <p className="flex gap-2 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
              <span>
                The custom startup commands are <span className="text-foreground/90">not</span> run and no agent is
                started. Previous processes and their memory state cannot be restored.
              </span>
            </p>
            <ul className="max-h-64 divide-y divide-border-subtle/70 overflow-y-auto rounded-md border border-border-subtle bg-background/60">
              {plan.map((item) => (
                <li
                  key={item.session.id}
                  data-testid="recovery-plan-item"
                  data-session-id={item.session.id}
                  data-action={item.action}
                  className="grid gap-0.5 px-3 py-2"
                >
                  <span className="flex items-center gap-2 text-sm">
                    {item.action === 'restart' ? (
                      <RotateCcw className="size-3 shrink-0 text-primary" />
                    ) : (
                      <CircleSlash className="size-3 shrink-0 text-warning" />
                    )}
                    <span className="min-w-0 truncate text-foreground/90">{item.session.name}</span>
                    <span className="ml-auto shrink-0 text-2xs text-muted-foreground">
                      {item.action === 'restart' ? 'New login shell' : `Skipped: ${SKIP_REASON_LABEL[item.reason]}`}
                    </span>
                  </span>
                  <span
                    className="truncate pl-5 font-mono text-2xs text-subtle-foreground select-text"
                    title={item.session.workingDirectory}
                  >
                    {item.session.workingDirectory}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        <DialogFooter>
          {state.phase === 'done' ? (
            <Button autoFocus onClick={close}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="ghost" autoFocus disabled={running} onClick={close}>
                Cancel
              </Button>
              <Button
                data-testid="recovery-restart-all-confirm"
                disabled={running || restartCount === 0}
                onClick={() => void run(plan)}
              >
                {running ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                {running
                  ? `Restarting ${Math.min(state.done + 1, state.total)} of ${state.total}…`
                  : `Restart ${restartCount} as plain ${restartCount === 1 ? 'shell' : 'shells'}`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResultView({ outcomes }: { outcomes: readonly GroupedRestartOutcome[] }) {
  const summary = summarizeOutcomes(outcomes);
  return (
    <div
      data-testid="recovery-result"
      data-restarted={summary.restarted}
      data-skipped={summary.skipped}
      data-failed={summary.failed}
      className="grid gap-2"
    >
      <p className="text-sm text-foreground/90">
        {summary.restarted} restarted · {summary.skipped} skipped · {summary.failed} failed
      </p>
      <ul className="max-h-64 divide-y divide-border-subtle/70 overflow-y-auto rounded-md border border-border-subtle bg-background/60">
        {outcomes.map((o) => (
          <li
            key={o.sessionId}
            data-testid="recovery-result-item"
            data-session-id={o.sessionId}
            data-outcome={o.outcome}
            className="flex items-start gap-2 px-3 py-2 text-sm"
          >
            {o.outcome === 'restarted' ? (
              <Check className="mt-0.5 size-3.5 shrink-0 text-success" />
            ) : o.outcome === 'skipped' ? (
              <CircleSlash className="mt-0.5 size-3.5 shrink-0 text-warning" />
            ) : (
              <X className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-foreground/90">{o.name}</span>
              <span
                className={cn(
                  'block text-2xs break-words select-text',
                  o.outcome === 'failed' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {o.outcome === 'restarted'
                  ? 'New login shell started'
                  : o.outcome === 'skipped'
                    ? `Skipped: ${SKIP_REASON_LABEL[o.reason]}${o.message ? ` (${o.message})` : ''}`
                    : `${o.code}: ${o.message}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {summary.skipped + summary.failed > 0 ? (
        <p className="flex gap-2 text-xs text-muted-foreground">
          <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
          <span>Sessions not restarted stay in the list; you can restart, relocate or delete them individually.</span>
        </p>
      ) : null}
    </div>
  );
}
