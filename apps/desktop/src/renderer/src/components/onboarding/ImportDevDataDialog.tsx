import { AlertTriangle, CheckCircle2, DatabaseBackup, Loader2 } from 'lucide-react';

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
  canRetryImport,
  describeImportError,
  formatImportCounts,
  importSuccessText,
} from '@renderer/lib/onboarding';
import { useOnboardingStore } from '@renderer/stores/onboarding-store';

/**
 * Phase 10: one-time offer, on the first launch of the installed app, to copy
 * the development build's projects and sessions into its empty database.
 * Main decides whether it is possible and does the copy; the source is never
 * modified. "Not now" is remembered for this launch only.
 */
export function ImportDevDataDialog() {
  const offer = useOnboardingStore((s) => s.importOffer);
  const skip = useOnboardingStore((s) => s.skipImport);
  const confirm = useOnboardingStore((s) => s.confirmImport);
  const closeResult = useOnboardingStore((s) => s.closeImportResult);

  if (offer.phase === 'hidden') return null;
  const running = offer.phase === 'running';
  const done = offer.phase === 'done';
  const retryable = offer.phase !== 'error' || canRetryImport(offer.error);

  const onOpenChange = (open: boolean): void => {
    if (open || running) return;
    if (done) closeResult();
    else skip();
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent data-testid="import-dev-data-dialog" showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle>Import your projects and sessions from the development version?</DialogTitle>
          <DialogDescription>
            {done
              ? 'Your projects and sessions are now in this app.'
              : `Found in the development version: ${formatImportCounts(offer.counts)}.`}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div
            role="status"
            data-testid="import-dev-data-result"
            data-projects={offer.imported.projects}
            data-sessions={offer.imported.sessions}
            className="grid gap-1.5 rounded-md border border-success/35 bg-success/8 px-3 py-2 text-sm"
          >
            <span className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
              {importSuccessText(offer.imported)}
            </span>
            <span className="pl-5.5 text-xs text-muted-foreground">
              tmux sessions that are still running re-attach; the others are listed as interrupted.
            </span>
          </div>
        ) : (
          <ul className="grid list-disc gap-1.5 pl-5 text-sm text-foreground/85">
            <li>The development database is copied; it is not modified or moved.</li>
            <li>This app has no project yet, so nothing here is replaced.</li>
            <li>Sessions still running in tmux re-attach after the import. No command or agent is started.</li>
          </ul>
        )}

        {offer.phase === 'error' ? (
          <div
            role="alert"
            data-testid="import-dev-data-error"
            data-error-code={offer.error.code}
            className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            <span className="min-w-0 break-words select-text">{describeImportError(offer.error)}</span>
          </div>
        ) : null}

        <DialogFooter>
          {done ? (
            <Button data-testid="import-dev-data-close" autoFocus onClick={closeResult}>
              Done
            </Button>
          ) : (
            <>
              <Button variant="ghost" data-testid="import-dev-data-skip" disabled={running} onClick={skip}>
                {offer.phase === 'error' && !retryable ? 'Close' : 'Not now'}
              </Button>
              {retryable ? (
                <Button data-testid="import-dev-data-confirm" autoFocus disabled={running} onClick={() => void confirm()}>
                  {running ? <Loader2 className="animate-spin" /> : <DatabaseBackup />}
                  {running ? 'Importing…' : offer.phase === 'error' ? 'Try again' : 'Import'}
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
