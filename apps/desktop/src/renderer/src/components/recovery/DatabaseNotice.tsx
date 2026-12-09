import { useState } from 'react';
import type { DatabaseStatus } from '@termhub/shared';
import { AlertTriangle, ArchiveRestore, CheckCircle2, Info, Loader2, X } from 'lucide-react';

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
import { IconButton } from '@renderer/components/ui/icon-button';
import { errorMessage } from '@renderer/lib/app-error';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useUiStore } from '@renderer/stores/ui-store';

type DatabaseError = Extract<DatabaseStatus, { status: 'error' }>;

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || path;
}

/**
 * Phase 8: explanation of an unreadable database and, only when Main says a
 * new file would fix it (`recoverable`), the explicit "set aside" recovery.
 * `showPath` adds the file path and message (Settings already lists them).
 */
export function DatabaseErrorDetails({ database, showPath }: { database: DatabaseError; showPath: boolean }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const m = useMessages();
  return (
    <div data-testid="database-error" data-recoverable={database.recoverable ? 'true' : 'false'} className="grid gap-2">
      {showPath ? (
        <div className="grid gap-0.5 text-xs">
          <span className="font-mono break-all text-foreground/85 select-text">{database.path}</span>
          <span className="break-words text-destructive select-text">{database.message}</span>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {m.recovery.database.keepsWorking}
      </p>
      {database.recoverable ? (
        <>
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            data-testid="database-recover-btn"
            onClick={() => setConfirmOpen(true)}
          >
            <ArchiveRestore />
            {m.recovery.database.setAside}
          </Button>
          {confirmOpen ? <RecoverDatabaseDialog database={database} onClose={() => setConfirmOpen(false)} /> : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {m.recovery.database.notRecoverable}
        </p>
      )}
    </div>
  );
}

function RecoverDatabaseDialog({ database, onClose }: { database: DatabaseError; onClose: () => void }) {
  const state = useRecoveryStore((s) => s.databaseRecovery);
  const recover = useRecoveryStore((s) => s.recoverDatabase);
  const resetError = useRecoveryStore((s) => s.resetDatabaseRecoveryError);
  const running = state.phase === 'running';
  const name = fileName(database.path);
  const m = useMessages();
  const language = useLanguage();
  const t = m.recovery.database;

  const close = (): void => {
    if (running) return;
    resetError();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent data-testid="database-recover-dialog" showCloseButton={!running}>
        <DialogHeader>
          <DialogTitle>{t.dialogTitle}</DialogTitle>
          <DialogDescription>{t.dialogDescription}</DialogDescription>
        </DialogHeader>
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-foreground/85">
          <li>
            <span className="font-mono text-xs break-all select-text">{name}</span>
            {t.andIts}
            <span className="font-mono text-xs">-wal</span> / <span className="font-mono text-xs">-shm</span>
            {t.filesRenamed}
            <span className="font-mono text-xs break-all">{name}.corrupt-&lt;date&gt;</span>
            {t.inSameFolder}
          </li>
          <li>{t.oldRecords}</li>
          <li>{t.tmuxUntouched}</li>
        </ul>
        {state.phase === 'error' ? (
          <div
            role="alert"
            data-testid="database-recover-error"
            data-error-code={state.error.code}
            className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            <span className="min-w-0 break-words select-text">
              {state.error.code === 'DATABASE_NOT_RECOVERABLE'
                ? t.refused(errorMessage(state.error, language))
                : t.failed(errorMessage(state.error, language))}
            </span>
          </div>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" autoFocus disabled={running}>
              {m.common.cancel}
            </Button>
          </DialogClose>
          <Button data-testid="database-recover-confirm" disabled={running} onClick={() => void recover()}>
            {running ? <Loader2 className="animate-spin" /> : <ArchiveRestore />}
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Success message of the recovery, with the set-aside file path. */
export function DatabaseRecoveredDetails({ backupPath }: { backupPath: string }) {
  const m = useMessages();
  return (
    <div data-testid="database-recovered" data-backup-path={backupPath} className="grid gap-1 text-xs">
      <p className="text-foreground/90">{m.recovery.database.recoveredKeptAs}</p>
      <span className="font-mono break-all text-foreground/85 select-text">{backupPath}</span>
      <p className="text-muted-foreground">
        {m.recovery.database.recoveredUnlinked}
      </p>
    </div>
  );
}

/**
 * Floating notice over the main area (never resizes the terminal): database
 * unavailable, or just recovered. Hidden in Settings > Diagnostics, which
 * shows the same content in its Database panel.
 */
export function DatabaseNotice() {
  const info = useSystemStore((s) => s.info);
  const recovery = useRecoveryStore((s) => s.databaseRecovery);
  const dismissed = useRecoveryStore((s) => s.databaseNoticeDismissed);
  const dismiss = useRecoveryStore((s) => s.dismissDatabaseNotice);
  const diagnosticsOpen = useUiStore((s) => s.view === 'settings' && s.settingsSection === 'diagnostics');
  const m = useMessages();

  if (diagnosticsOpen || dismissed || !info) return null;
  const database = info.database;
  const recovered = recovery.phase === 'done' ? recovery.backupPath : null;
  if (database.status !== 'error' && recovered === null) return null;
  const isError = database.status === 'error';

  return (
    <section
      role={isError ? 'alert' : 'status'}
      aria-labelledby="database-notice-title"
      className={cn(
        'animate-in fade-in slide-in-from-top-2 absolute top-[calc(var(--spacing-titlebar)+8px)] right-3 z-30 grid w-[min(30rem,calc(100%-1.5rem))] gap-2 rounded-lg border bg-surface px-3.5 py-3 shadow-(--th-shadow-floating)',
        isError ? 'border-destructive/35' : 'border-success/35',
      )}
    >
      <header className="flex items-start gap-2">
        {isError ? (
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
        ) : (
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" />
        )}
        <h2 id="database-notice-title" className="flex-1 text-sm font-medium">
          {isError ? m.recovery.database.noticeError : m.recovery.database.noticeRecovered}
        </h2>
        <IconButton label={m.recovery.database.noticeDismiss} data-testid="database-notice-dismiss" onClick={dismiss}>
          <X />
        </IconButton>
      </header>
      {database.status === 'error' ? (
        <DatabaseErrorDetails database={database} showPath />
      ) : recovered !== null ? (
        <DatabaseRecoveredDetails backupPath={recovered} />
      ) : null}
      {isError ? (
        <p className="flex gap-1.5 text-2xs text-subtle-foreground">
          <Info className="mt-px size-3 shrink-0" />
          {m.recovery.database.noticeFooter}
        </p>
      ) : null}
    </section>
  );
}
