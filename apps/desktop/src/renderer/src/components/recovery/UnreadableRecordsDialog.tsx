import type { UnreadableRecord } from '@termhub/shared';
import { AlertTriangle, Info, Loader2, SearchCheck, Trash2 } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@renderer/components/ui/dialog';
import { errorMessage, type AppError } from '@renderer/lib/app-error';
import {
  deleteBlockedReason,
  deleteConsequences,
  describeUnreadableError,
  recordDetails,
} from '@renderer/lib/unreadable-records';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useUnreadableRecordsStore } from '@renderer/stores/unreadable-records-store';

/**
 * Phase 8 (review fix): lists the rows TermHub cannot read (hidden everywhere
 * else) with the values they still hold, and deletes one only after an
 * explicit confirmation. Mounted at the app root so it can open on top of the
 * adopt / project dialogs that reported a RECORD_UNREADABLE_CONFLICT.
 */
export function UnreadableRecordsDialog() {
  const open = useUnreadableRecordsStore((s) => s.dialogOpen);
  if (!open) return null;
  return <ReviewDialog />;
}

function ReviewDialog() {
  const records = useUnreadableRecordsStore((s) => s.records);
  const error = useUnreadableRecordsStore((s) => s.error);
  const loading = useUnreadableRecordsStore((s) => s.loading);
  const close = useUnreadableRecordsStore((s) => s.closeDialog);
  const askDelete = useUnreadableRecordsStore((s) => s.askDelete);
  const confirmTarget = useUnreadableRecordsStore((s) => s.confirmTarget);
  const m = useMessages();
  const t = m.recovery.unreadable;

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent data-testid="unreadable-records-dialog" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>
            {t.description}
          </DialogDescription>
        </DialogHeader>

        {error ? <RecordError error={error} /> : null}

        {records === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {loading ? t.loading : t.notAvailable}
          </p>
        ) : records.length === 0 ? (
          <p data-testid="unreadable-records-empty" className="text-sm text-muted-foreground">
            {t.empty}
          </p>
        ) : (
          <ul className="max-h-80 divide-y divide-border-subtle/70 overflow-y-auto rounded-md border border-border-subtle bg-background/60">
            {records.map((record) => (
              <RecordItem key={`${record.table}:${record.id}`} record={record} onDelete={() => askDelete(record)} />
            ))}
          </ul>
        )}

        <p className="flex gap-2 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0 text-info" />
          <span>
            {t.deleteInfo}
          </span>
        </p>

        <DialogFooter>
          <Button variant="ghost" autoFocus onClick={close}>
            {m.common.close}
          </Button>
        </DialogFooter>
        {/* Nested inside the content: Radix stacks it as the topmost layer. */}
        {confirmTarget ? <ConfirmDeleteDialog record={confirmTarget} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RecordItem({ record, onDelete }: { record: UnreadableRecord; onDelete: () => void }) {
  const m = useMessages();
  const t = m.recovery.unreadable;
  const blocked = deleteBlockedReason(record, t);
  return (
    <li
      data-testid="unreadable-record-item"
      data-table={record.table}
      data-record-id={record.id}
      className="grid gap-1 px-3 py-2"
    >
      <div className="flex items-center gap-2 text-sm">
        <span className="shrink-0 rounded-sm border border-border-subtle px-1.5 py-px text-2xs font-medium text-muted-foreground">
          {t.table[record.table]}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/85 select-text" title={record.id}>
          {record.id}
        </span>
        <Button
          size="sm"
          variant="outline"
          data-testid="unreadable-record-delete-btn"
          disabled={blocked !== null}
          title={blocked ?? t.deleteTitle}
          onClick={onDelete}
        >
          <Trash2 />
          {t.delete}
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-2xs">
        {recordDetails(record, t).map((d) => (
          <div key={d.label} className="contents">
            <dt className="text-subtle-foreground">{d.label}</dt>
            <dd className="truncate font-mono text-foreground/80 select-text" title={d.value}>
              {d.value}
            </dd>
          </div>
        ))}
        {record.table === 'projects' ? (
          <div className="contents">
            <dt className="text-subtle-foreground">{t.usedBy}</dt>
            <dd
              data-testid="unreadable-record-usage"
              className={cn(record.referencingSessions > 0 ? 'text-warning' : 'text-foreground/80')}
            >
              {t.sessionCount(record.referencingSessions)}
            </dd>
          </div>
        ) : null}
      </dl>
      {blocked ? (
        <p data-testid="unreadable-record-delete-blocked" className="text-2xs text-muted-foreground">
          {blocked}
        </p>
      ) : null}
    </li>
  );
}

function ConfirmDeleteDialog({ record }: { record: UnreadableRecord }) {
  const deleting = useUnreadableRecordsStore((s) => s.deleting);
  const deleteError = useUnreadableRecordsStore((s) => s.deleteError);
  const cancel = useUnreadableRecordsStore((s) => s.cancelDelete);
  const confirm = useUnreadableRecordsStore((s) => s.confirmDelete);
  const m = useMessages();
  const t = m.recovery.unreadable;

  return (
    <Dialog open onOpenChange={(next) => (next || deleting ? undefined : cancel())}>
      <DialogContent data-testid="unreadable-record-delete-dialog" showCloseButton={!deleting}>
        <DialogHeader>
          <DialogTitle>{t.confirmTitle(record.table)}</DialogTitle>
          <DialogDescription className="font-mono text-xs break-all select-text">{record.id}</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-1.5 text-sm text-foreground/90">
          {deleteConsequences(record, t).map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground" />
              <span className="min-w-0 break-words">{line}</span>
            </li>
          ))}
        </ul>
        {deleteError ? <RecordError error={deleteError} /> : null}
        <DialogFooter>
          <Button variant="ghost" autoFocus disabled={deleting} onClick={cancel}>
            {m.common.cancel}
          </Button>
          <Button
            variant="destructive"
            data-testid="unreadable-record-delete-confirm"
            disabled={deleting}
            onClick={() => void confirm()}
          >
            {deleting ? <Loader2 className="animate-spin" /> : <Trash2 />}
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordError({ error }: { error: AppError }) {
  const m = useMessages();
  const language = useLanguage();
  return (
    <div
      role="alert"
      data-testid="unreadable-record-error"
      data-error-code={error.code}
      className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 break-words select-text">{describeUnreadableError(error, errorMessage(error, language), m.recovery.unreadable)}</span>
    </div>
  );
}

/**
 * Shown next to a RECORD_UNREADABLE_CONFLICT error (adopt, add project,
 * locate folder): opens the review dialog on top of the current one.
 */
export function UnreadableConflictReviewButton({ className }: { className?: string }) {
  const openDialog = useUnreadableRecordsStore((s) => s.openDialog);
  const m = useMessages();
  return (
    <Button
      size="sm"
      variant="outline"
      data-testid="unreadable-conflict-review-btn"
      className={cn('w-fit', className)}
      onClick={openDialog}
    >
      <SearchCheck />
      {m.recovery.unreadable.reviewConflict}
    </Button>
  );
}
