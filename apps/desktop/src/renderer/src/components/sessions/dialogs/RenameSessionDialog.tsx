import { useId, useState, type FormEvent } from 'react';
import type { TermHubSession } from '@termhub/shared';
import { Loader2 } from 'lucide-react';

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
import type { AppError } from '@renderer/lib/app-error';
import { SESSION_NAME_MAX_LENGTH, validateSessionName } from '@renderer/lib/session-status';
import { useSessionsStore } from '@renderer/stores/sessions-store';

import { DialogError, FieldHint, FieldLabel } from './form';
import { useMessages } from '@renderer/stores/language-store';

/** Renames a TermHub session. The tmux session name never changes. */
export function RenameSessionDialog({ session, onClose }: { session: TermHubSession; onClose: () => void }) {
  const rename = useSessionsStore((s) => s.rename);
  const [name, setName] = useState(session.name);
  const [error, setError] = useState<AppError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputId = useId();
  const hintId = useId();

  const m = useMessages();
  const t = m.sessions.rename;
  const validation = validateSessionName(name, m.sessions.validation);
  const canSubmit = validation === null && !submitting;

  const onSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!canSubmit) return;
    const trimmed = name.trim();
    if (trimmed === session.name) {
      onClose();
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await rename(session.id, trimmed);
    setSubmitting(false);
    if (result.ok) onClose();
    else setError(result.error);
  };

  return (
    <Dialog open onOpenChange={(open) => (open || submitting ? undefined : onClose())}>
      <DialogContent data-testid="rename-session-dialog">
        <form onSubmit={(event) => void onSubmit(event)} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.description}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <FieldLabel htmlFor={inputId}>{m.sessions.fields.name}</FieldLabel>
            <Input
              id={inputId}
              data-testid="rename-session-input"
              value={name}
              maxLength={SESSION_NAME_MAX_LENGTH}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={validation !== null ? true : undefined}
              aria-describedby={validation ? hintId : undefined}
            />
            {validation ? (
              <FieldHint id={hintId} tone="error">
                {validation}
              </FieldHint>
            ) : null}
          </div>
          {error ? <DialogError testId="rename-session-error" error={error} /> : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={submitting}>
                {m.common.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" data-testid="rename-session-submit" disabled={!canSubmit}>
              {submitting ? <Loader2 className="animate-spin" /> : null}
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
