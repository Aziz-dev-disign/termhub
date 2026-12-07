import { useId, useState, type FormEvent } from 'react';
import type { Project, UpdateProjectRequest } from '@termhub/shared';
import { AlertTriangle, Loader2 } from 'lucide-react';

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
import type { AppError } from '@renderer/lib/app-error';
import { isUnreadableConflict } from '@renderer/lib/unreadable-records';
import {
  DEFAULT_PROJECT_COLOR,
  DEFAULT_PROJECT_ICON,
  folderNameOf,
  projectColorOf,
  type ProjectColor,
  type ProjectIcon,
} from '@renderer/lib/project-appearance';
import { useProjectsStore } from '@renderer/stores/projects-store';

import { ColorPicker } from './ColorPicker';
import { IconPicker } from './IconPicker';
import { ProjectAvatar } from './ProjectAvatar';

/** Mirrors the contract (ProjectNameSchema: trimmed, 1..100). Main validates again. */
const NAME_MAX_LENGTH = 100;

/** User-facing wording for the errors the dialog can receive. */
function describeError(error: AppError): string {
  switch (error.code) {
    case 'PROJECT_PATH_INVALID':
      return `This folder cannot be used: ${error.message}`;
    case 'PROJECT_PATH_EXISTS':
      return 'This folder is already registered as a project in TermHub.';
    case 'DATABASE_UNAVAILABLE':
      return `The local database is unavailable: ${error.message}`;
    default:
      return error.message;
  }
}

type ProjectDialogProps =
  | { mode: 'create'; path: string; onClose: () => void }
  | { mode: 'edit'; project: Project; onClose: () => void };

/**
 * Create / edit a project: name, color, icon. The folder is chosen before
 * (native picker) and is read-only here; a moved folder is fixed with
 * "Locate folder…" instead.
 */
export function ProjectDialog(props: ProjectDialogProps) {
  const create = useProjectsStore((s) => s.create);
  const update = useProjectsStore((s) => s.update);

  const initial =
    props.mode === 'create'
      ? { name: folderNameOf(props.path), color: DEFAULT_PROJECT_COLOR, icon: DEFAULT_PROJECT_ICON }
      : { name: props.project.name, color: props.project.color, icon: props.project.icon };
  const path = props.mode === 'create' ? props.path : props.project.path;

  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState<ProjectColor | null>(initial.color);
  const [icon, setIcon] = useState<ProjectIcon | null>(initial.icon);
  const [error, setError] = useState<AppError | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const nameId = useId();
  const colorLabelId = useId();
  const iconLabelId = useId();
  const errorId = useId();

  const trimmedName = name.trim();
  const nameValid = trimmedName.length > 0 && trimmedName.length <= NAME_MAX_LENGTH;

  const onSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!nameValid || submitting) return;
    setSubmitting(true);
    setError(null);

    let result;
    if (props.mode === 'create') {
      result = await create({
        path: props.path,
        name: trimmedName,
        ...(color ? { color } : {}),
        ...(icon ? { icon } : {}),
      });
    } else {
      const { project } = props;
      const changes: Omit<UpdateProjectRequest, 'id'> = {};
      if (trimmedName !== project.name) changes.name = trimmedName;
      if (color !== project.color) changes.color = color;
      if (icon !== project.icon) changes.icon = icon;
      if (Object.keys(changes).length === 0) {
        props.onClose();
        return;
      }
      result = await update({ id: project.id, ...changes });
    }

    setSubmitting(false);
    if (result.ok) props.onClose();
    else setError(result.error);
  };

  const title = props.mode === 'create' ? 'New project' : 'Edit project';
  const previewColor = projectColorOf(color);

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent data-testid="project-dialog" data-mode={props.mode}>
        <form onSubmit={(event) => void onSubmit(event)} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className="sr-only">
              {props.mode === 'create'
                ? 'Name the project and choose its color and icon.'
                : 'Change the project name, color or icon.'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-3 rounded-md border border-border-subtle bg-background/60 px-3 py-2.5">
            <ProjectAvatar
              size="lg"
              project={{ color, icon, availability: props.mode === 'edit' ? props.project.availability : 'available' }}
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-medium" style={{ color: trimmedName ? undefined : 'var(--th-text-tertiary)' }}>
                {trimmedName || 'Untitled project'}
              </p>
              <p className="truncate font-mono text-xs text-muted-foreground select-text" title={path}>
                {path}
              </p>
            </div>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={nameId} className="text-sm font-medium text-foreground/90">
              Name
            </label>
            <Input
              id={nameId}
              data-testid="project-name-input"
              value={name}
              maxLength={NAME_MAX_LENGTH}
              autoFocus
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={!nameValid || error !== null ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
          </div>

          <div className="grid gap-2">
            <span id={colorLabelId} className="text-sm font-medium text-foreground/90">
              Color
            </span>
            <ColorPicker value={color} onChange={setColor} labelledBy={colorLabelId} />
          </div>

          <div className="grid gap-2">
            <span id={iconLabelId} className="text-sm font-medium text-foreground/90">
              Icon
            </span>
            <IconPicker value={icon} onChange={setIcon} color={previewColor} labelledBy={iconLabelId} />
          </div>

          {error ? (
            <div
              id={errorId}
              role="alert"
              data-testid="project-dialog-error"
              data-error-code={error.code}
              className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
              <span className="min-w-0 break-words select-text">{describeError(error)}</span>
            </div>
          ) : null}
          {isUnreadableConflict(error) ? <UnreadableConflictReviewButton /> : null}

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost">Cancel</Button>
            </DialogClose>
            <Button type="submit" data-testid="project-dialog-submit" disabled={!nameValid || submitting}>
              {submitting ? <Loader2 className="animate-spin" /> : null}
              {props.mode === 'create' ? 'Create project' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
