import { useId, useState } from 'react';
import type { TermHubSession } from '@termhub/shared';
import { Info, Loader2, RotateCcw } from 'lucide-react';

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
import type { AppError } from '@renderer/lib/app-error';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { SessionStatusBadge } from '../SessionStatusBadge';
import { DialogError, SessionSummary } from './form';

/**
 * Explicit relaunch of a non-live session in a NEW tmux session (never
 * automatic). The previous process and its memory are gone: this starts a
 * fresh login shell in the working directory. The startup command is typed
 * again only if the user ticks the box (unchecked by default).
 */
export function RestartSessionDialog({ session, onClose }: { session: TermHubSession; onClose: () => void }) {
  const restart = useSessionsStore((s) => s.restart);
  const [runCommand, setRunCommand] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const checkboxId = useId();
  const command = session.startup.mode === 'command' ? session.startup.command : null;

  const onConfirm = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const result = await restart(session.id, command !== null && runCommand);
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

        {command !== null ? (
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
