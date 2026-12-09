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
  summarizeOutcomes,
  type GroupedRestartOutcome,
  type GroupedRestartPlanItem,
} from '@renderer/lib/recovery';
import { errorMessage } from '@renderer/lib/app-error';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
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
  const m = useMessages();
  const t = m.recovery.restartAll;
  const restartCount = useMemo(() => plan.filter((item) => item.action === 'restart').length, [plan]);

  return (
    <Dialog open onOpenChange={(open) => (open || running ? undefined : close())}>
      <DialogContent data-testid="recovery-restart-all-dialog" className="sm:max-w-lg" showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle>
            {state.phase === 'done' ? t.titleDone : t.title}
          </DialogTitle>
          <DialogDescription>
            {state.phase === 'done'
              ? t.descriptionDone
              : t.description}
          </DialogDescription>
        </DialogHeader>

        {state.phase === 'done' ? (
          <ResultView outcomes={state.outcomes} />
        ) : (
          <>
            <p className="flex gap-2 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
              <span>
                {t.infoBefore}
                <span className="text-foreground/90">{t.infoNot}</span>
                {t.infoAfter}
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
                      {item.action === 'restart' ? t.newLoginShell : t.skipped(m.recovery.skipReason[item.reason])}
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
              {m.common.close}
            </Button>
          ) : (
            <>
              <Button variant="ghost" autoFocus disabled={running} onClick={close}>
                {m.common.cancel}
              </Button>
              <Button
                data-testid="recovery-restart-all-confirm"
                disabled={running || restartCount === 0}
                onClick={() => void run(plan)}
              >
                {running ? <Loader2 className="animate-spin" /> : <RotateCcw />}
                {running
                  ? t.restarting(Math.min(state.done + 1, state.total), state.total)
                  : t.confirm(restartCount)}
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
  const m = useMessages();
  const language = useLanguage();
  const t = m.recovery.restartAll;
  return (
    <div
      data-testid="recovery-result"
      data-restarted={summary.restarted}
      data-skipped={summary.skipped}
      data-failed={summary.failed}
      className="grid gap-2"
    >
      <p className="text-sm text-foreground/90">
        {t.summary(summary.restarted, summary.skipped, summary.failed)}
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
                  ? t.started
                  : o.outcome === 'skipped'
                    ? `${t.skipped(m.recovery.skipReason[o.reason])}${o.message ? ` (${o.message})` : ''}`
                    : `${o.code}: ${errorMessage(o, language)}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {summary.skipped + summary.failed > 0 ? (
        <p className="flex gap-2 text-xs text-muted-foreground">
          <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
          <span>{t.notRestarted}</span>
        </p>
      ) : null}
    </div>
  );
}
