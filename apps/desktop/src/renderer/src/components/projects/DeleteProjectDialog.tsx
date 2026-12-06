import { useId, useState } from 'react';
import type { Project } from '@termhub/shared';
import { AlertTriangle, Info, Loader2 } from 'lucide-react';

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
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { ProjectAvatar } from './ProjectAvatar';

interface DeleteProjectDialogProps {
  project: Project;
  onClose: () => void;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Removes a project from TermHub only. The folder on disk is never touched
 * and tmux is never killed. Sessions are flagged BEFORE the first confirm
 * (plan §5: active sessions must be signalled before deletion), from the
 * counts already on the Project; Main re-checks and stays authoritative:
 * - saved (non-live) session records need an explicit second confirmation
 *   (PROJECT_HAS_SESSIONS);
 * - live sessions block the removal entirely (PROJECT_HAS_LIVE_SESSIONS,
 *   no force option).
 */
export function DeleteProjectDialog({ project, onClose }: DeleteProjectDialogProps) {
  const remove = useProjectsStore((s) => s.remove);
  const [error, setError] = useState<AppError | null>(null);
  const [confirmSessions, setConfirmSessions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const checkboxId = useId();

  const blockedByLive = error?.code === 'PROJECT_HAS_LIVE_SESSIONS' || project.liveSessionCount > 0;
  const needsSessionConfirm =
    !blockedByLive && (error?.code === 'PROJECT_HAS_SESSIONS' || project.sessionCount > 0);
  /** Code shown on the warning: the server's answer, or the state known up front. */
  const warningCode = error?.code ?? (blockedByLive ? 'PROJECT_HAS_LIVE_SESSIONS' : needsSessionConfirm ? 'PROJECT_HAS_SESSIONS' : null);
  const canConfirm = !submitting && !blockedByLive && (!needsSessionConfirm || confirmSessions);

  const onConfirm = async (): Promise<void> => {
    if (!canConfirm) return;
    setSubmitting(true);
    const result = await remove(project.id, needsSessionConfirm && confirmSessions);
    setSubmitting(false);
    if (result.ok) {
      // Its session records were removed with it (cascade).
      void useSessionsStore.getState().load();
      onClose();
      return;
    }
    setError(result.error);
    if (result.error.code !== 'PROJECT_HAS_SESSIONS') setConfirmSessions(false);
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-testid="delete-project-dialog">
        <DialogHeader>
          <DialogTitle>Remove project from TermHub?</DialogTitle>
          <DialogDescription>
            TermHub forgets this project. Nothing is deleted on disk.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3 rounded-md border border-border-subtle bg-background/60 px-3 py-2.5">
          <ProjectAvatar project={project} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-medium">{project.name}</p>
            <p className="truncate font-mono text-xs text-muted-foreground select-text" title={project.path}>
              {project.path}
            </p>
          </div>
        </div>

        <ul className="grid gap-1.5 text-sm text-muted-foreground">
          <li className="flex gap-2">
            <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
            <span>
              The folder <span className="font-medium text-foreground/90">is never deleted</span>. Your
              files stay exactly where they are.
            </span>
          </li>
          <li className="flex gap-2">
            <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
            <span>Running tmux processes are not stopped.</span>
          </li>
        </ul>

        {warningCode ? (
          <div
            role="alert"
            data-testid="delete-project-error"
            data-error-code={warningCode}
            className={
              blockedByLive || !needsSessionConfirm
                ? 'grid gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2.5 text-sm'
                : 'grid gap-2 rounded-md border border-warning/35 bg-warning/8 px-3 py-2.5 text-sm'
            }
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                className={`mt-0.5 size-3.5 shrink-0 ${needsSessionConfirm ? 'text-warning' : 'text-destructive'}`}
              />
              <p className="min-w-0 break-words select-text">
                {needsSessionConfirm ? (
                  <>
                    This project has{' '}
                    <span className="font-medium text-foreground">
                      {plural(project.sessionCount, 'saved session record', 'saved session records')}
                    </span>
                    . Removing the project also removes them.
                  </>
                ) : blockedByLive ? (
                  <>
                    This project has{' '}
                    <span className="font-medium text-foreground">
                      {plural(project.liveSessionCount, 'live session', 'live sessions')}
                    </span>
                    . Stop them first, then remove the project.
                  </>
                ) : (
                  error?.message
                )}
              </p>
            </div>
            {needsSessionConfirm ? (
              <label htmlFor={checkboxId} className="flex items-center gap-2 pl-5.5 text-foreground/90">
                <input
                  id={checkboxId}
                  type="checkbox"
                  data-testid="delete-project-sessions-checkbox"
                  checked={confirmSessions}
                  onChange={(event) => setConfirmSessions(event.target.checked)}
                  className="size-3.5 accent-[var(--th-destructive)]"
                />
                Also remove {plural(project.sessionCount, 'saved session record', 'saved session records')}
              </label>
            ) : null}
          </div>
        ) : null}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" autoFocus>
              {blockedByLive ? 'Close' : 'Cancel'}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            data-testid="delete-project-confirm"
            disabled={!canConfirm}
            onClick={() => void onConfirm()}
          >
            {submitting ? <Loader2 className="animate-spin" /> : null}
            Remove from TermHub
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
