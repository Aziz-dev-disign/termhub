import { useState } from 'react';
import type { TermHubSession } from '@termhub/shared';
import { AlertTriangle, Info, Loader2, Trash2 } from 'lucide-react';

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
import { isLiveSession } from '@renderer/lib/session-status';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { SessionStatusBadge } from '../SessionStatusBadge';
import { DialogError, SessionSummary } from './form';
import { useMessages } from '@renderer/stores/language-store';

/**
 * Deletes a session's METADATA only. A live session cannot be deleted (stop
 * it first): the button is disabled up front from the known status, and Main
 * re-checks (SESSION_IS_LIVE) after reconciling. Nothing is killed here.
 */
export function DeleteSessionDialog({
  session,
  initialError = null,
  onClose,
}: {
  session: TermHubSession;
  /** A deletion without confirmation (Settings > General) failed: shown at once. */
  initialError?: AppError | null;
  onClose: () => void;
}) {
  const remove = useSessionsStore((s) => s.remove);
  const openDialog = useSessionsStore((s) => s.openDialog);
  const [error, setError] = useState<AppError | null>(initialError);
  const [submitting, setSubmitting] = useState(false);

  const live = isLiveSession(session) || error?.code === 'SESSION_IS_LIVE';
  const canConfirm = !submitting && !live;
  const m = useMessages();
  const t = m.sessions.delete;

  const onConfirm = async (): Promise<void> => {
    if (!canConfirm) return;
    setSubmitting(true);
    setError(null);
    const result = await remove(session.id);
    setSubmitting(false);
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogContent data-testid="delete-session-dialog">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>

        <SessionSummary
          name={session.name}
          detail={session.workingDirectory}
          aside={<SessionStatusBadge status={session.status} testId="delete-session-status" />}
        />

        {live ? (
          <div
            role="alert"
            data-testid="delete-session-error"
            data-error-code="SESSION_IS_LIVE"
            className="grid gap-2 rounded-md border border-warning/35 bg-warning/8 px-3 py-2.5 text-sm"
          >
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span>
                <span className="font-medium text-foreground">{t.stopFirst}</span>
                {t.stillRunning}
              </span>
            </p>
            <Button
              variant="outline"
              size="sm"
              className="ml-5.5 w-fit"
              onClick={() => openDialog({ kind: 'stop', sessionId: session.id })}
            >
              {t.stopSession}
            </Button>
          </div>
        ) : (
          <>
            <p className="flex gap-2 text-sm text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
              <span>{t.filesUntouched}</span>
            </p>
            {error ? <DialogError testId="delete-session-error" error={error} /> : null}
          </>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" autoFocus disabled={submitting}>
              {live ? m.common.close : m.common.cancel}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            data-testid="delete-session-confirm"
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
          >
            {submitting ? <Loader2 className="animate-spin" /> : <Trash2 />}
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
