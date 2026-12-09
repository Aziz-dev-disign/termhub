import { useId, useState, type FormEvent } from 'react';
import { Info, Loader2 } from 'lucide-react';

import { UnreadableConflictReviewButton } from '@renderer/components/recovery/UnreadableRecordsDialog';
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
import { Input } from '@renderer/components/ui/input';
import { NativeSelect } from '@renderer/components/ui/select';
import type { AppError } from '@renderer/lib/app-error';
import { isUnreadableConflict } from '@renderer/lib/unreadable-records';
import { defaultSessionName, SESSION_NAME_MAX_LENGTH, validateSessionName } from '@renderer/lib/session-status';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { DialogError, FieldHint, FieldLabel, SessionSummary } from './form';
import { useMessages } from '@renderer/stores/language-store';

/** Links an unlinked managed tmux session to a project. It keeps running untouched. */
export function AdoptSessionDialog({ sessionName, onClose }: { sessionName: string; onClose: () => void }) {
  const projects = useProjectsStore((s) => s.projects);
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const sessions = useSessionsStore((s) => s.sessions);
  const adopt = useSessionsStore((s) => s.adopt);

  const [projectId, setProjectId] = useState(
    () => projects.find((p) => p.id === selectedProjectId)?.id ?? projects[0]?.id ?? '',
  );
  const suggestedName = (id: string): string =>
    defaultSessionName(sessions.filter((s) => s.projectId === id).map((s) => s.name));
  const [name, setName] = useState(() => suggestedName(projectId));
  const [nameEdited, setNameEdited] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const projectFieldId = useId();
  const nameId = useId();
  const nameHintId = useId();

  const m = useMessages();
  const t = m.sessions.adopt;
  const validation = validateSessionName(name, m.sessions.validation);
  const canSubmit = !submitting && validation === null && projectId !== '';

  const onSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    const result = await adopt({ sessionName, projectId, name: name.trim() });
    setSubmitting(false);
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogContent data-testid="adopt-session-dialog">
        <form onSubmit={(event) => void onSubmit(event)} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.description}</DialogDescription>
          </DialogHeader>

          <SessionSummary name={t.summaryName} detail={sessionName} />

          <div className="grid gap-1.5">
            <FieldLabel htmlFor={projectFieldId}>{m.sessions.fields.project}</FieldLabel>
            <NativeSelect
              id={projectFieldId}
              data-testid="adopt-session-project"
              value={projectId}
              onChange={(event) => {
                setProjectId(event.target.value);
                if (!nameEdited) setName(suggestedName(event.target.value));
              }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </div>

          <div className="grid gap-1.5">
            <FieldLabel htmlFor={nameId}>{m.sessions.fields.name}</FieldLabel>
            <Input
              id={nameId}
              data-testid="adopt-session-name"
              value={name}
              maxLength={SESSION_NAME_MAX_LENGTH}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => {
                setName(event.target.value);
                setNameEdited(true);
              }}
              aria-invalid={validation !== null ? true : undefined}
              aria-describedby={validation ? nameHintId : undefined}
            />
            {validation ? (
              <FieldHint id={nameHintId} tone="error">
                {validation}
              </FieldHint>
            ) : null}
          </div>

          <p className="flex gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0 text-info" />
            <span>{t.nothingRestarted}</span>
          </p>

          {error ? <DialogError testId="adopt-session-error" error={error} /> : null}
          {isUnreadableConflict(error) ? <UnreadableConflictReviewButton /> : null}

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={submitting}>
                {m.common.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" data-testid="adopt-session-submit" disabled={!canSubmit}>
              {submitting ? <Loader2 className="animate-spin" /> : null}
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
