import { useState } from 'react';
import { AlertTriangle, Info, Loader2, Square } from 'lucide-react';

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
import { errorMessage, type AppError } from '@renderer/lib/app-error';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

export type StopTarget =
  /** A TermHub session: `sessions.stop` (metadata kept, status process_exited). */
  | { kind: 'linked'; sessionId: string; name: string; tmuxSessionName: string }
  /** An unlinked managed tmux session: `terminal.killSession`. */
  | { kind: 'unlinked'; tmuxSessionName: string };

interface StopSessionDialogProps {
  target: StopTarget;
  /** Process running in the pane, when known (shown to make the impact concrete). */
  currentCommand: string | null;
  onClose: () => void;
}

/**
 * Explicit, destructive stop of a managed tmux session (CLAUDE.md §5.9):
 * nothing happens until "Stop session" is clicked. Initial focus lands on
 * Cancel so Enter does not stop the session by accident.
 */
export function StopSessionDialog({ target, currentCommand, onClose }: StopSessionDialogProps) {
  const killSession = useTerminalStore((s) => s.killSession);
  const stop = useSessionsStore((s) => s.stop);
  const sessionName = target.tmuxSessionName;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const m = useMessages();
  const language = useLanguage();
  const t = m.workspace.stop;

  const onConfirm = async (): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    let failure: AppError | null;
    if (target.kind === 'linked') {
      const result = await stop(target.sessionId);
      failure = result.ok ? null : result.error;
    } else {
      failure = await killSession(sessionName);
    }
    setSubmitting(false);
    if (failure) setError(failure);
    else onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogContent data-testid="stop-session-dialog">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>
            {t.description}
            {target.kind === 'linked' ? t.descriptionLinked : null}
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-border-subtle bg-background/60 px-3 py-2.5">
          {target.kind === 'linked' ? (
            <p className="truncate text-base font-medium" title={target.name}>
              {target.name}
            </p>
          ) : null}
          <p
            className={
              target.kind === 'linked'
                ? 'truncate font-mono text-xs text-muted-foreground select-text'
                : 'truncate font-mono text-sm select-text'
            }
            title={sessionName}
          >
            {sessionName}
          </p>
          {currentCommand ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {t.running} <span className="font-mono text-foreground/85">{currentCommand}</span>
            </p>
          ) : null}
        </div>

        <ul className="grid gap-1.5 text-sm text-muted-foreground">
          <li className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            <span>
              <span className="font-medium text-foreground/90">{t.cannotUndo}</span>
              {t.cannotUndoDetail}
            </span>
          </li>
          <li className="flex gap-2">
            <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
            <span>{t.othersUnaffected}</span>
          </li>
        </ul>

        {error ? (
          <div
            role="alert"
            data-testid="stop-session-error"
            data-error-code={error.code}
            className="rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm break-words select-text"
          >
            {errorMessage(error, language)}
          </div>
        ) : null}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" autoFocus disabled={submitting} data-testid="stop-session-cancel">
              {m.common.cancel}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            data-testid="stop-session-confirm"
            disabled={submitting}
            onClick={() => void onConfirm()}
          >
            {submitting ? <Loader2 className="animate-spin" /> : <Square />}
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
