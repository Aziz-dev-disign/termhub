import { useState } from 'react';
import type { Project } from '@termhub/shared';
import { AlertTriangle, FolderSearch, Loader2, Trash2 } from 'lucide-react';

import { UnreadableConflictReviewButton } from '@renderer/components/recovery/UnreadableRecordsDialog';
import { Button } from '@renderer/components/ui/button';
import type { AppError } from '@renderer/lib/app-error';
import { isUnreadableConflict } from '@renderer/lib/unreadable-records';
import { useProjectsStore } from '@renderer/stores/projects-store';

function describeLocateError(error: AppError): string {
  switch (error.code) {
    case 'PROJECT_PATH_INVALID':
      return `This folder cannot be used: ${error.message}`;
    case 'PROJECT_PATH_EXISTS':
      return 'That folder is already registered as another project.';
    default:
      return error.message;
  }
}

/** Shown when the project folder is missing or inaccessible. */
export function ProjectUnavailableBanner({ project }: { project: Project }) {
  const locateWithPicker = useProjectsStore((s) => s.locateWithPicker);
  const openDialog = useProjectsStore((s) => s.openDialog);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<AppError | null>(null);

  const locate = async (): Promise<void> => {
    setLocating(true);
    setError(null);
    setError(await locateWithPicker(project.id));
    setLocating(false);
  };

  const missing = project.availability === 'missing';

  return (
    <div
      role="alert"
      data-testid="project-unavailable-banner"
      data-availability={project.availability}
      className="grid gap-2.5 rounded-lg border border-warning/30 bg-warning/6 px-4 py-3"
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium text-foreground">
            {missing ? 'The project folder cannot be found' : 'The project folder is not accessible'}
          </p>
          <p className="mt-0.5 text-muted-foreground">
            {missing
              ? 'It may have been moved, renamed, deleted, or be on a volume that is not mounted. '
              : 'It is not a readable directory (permissions, or a file now sits at this path). '}
            New terminals cannot start in{' '}
            <span className="font-mono break-all text-foreground/85 select-text">{project.path}</span>.
          </p>
        </div>
      </div>
      {error ? (
        <p
          data-testid="project-locate-error"
          data-error-code={error.code}
          className="pl-6.5 text-sm break-words text-destructive select-text"
        >
          {describeLocateError(error)}
        </p>
      ) : null}
      {isUnreadableConflict(error) ? <UnreadableConflictReviewButton className="ml-6.5" /> : null}
      <div className="flex items-center gap-2 pl-6.5">
        <Button size="sm" data-testid="project-locate-btn" disabled={locating} onClick={() => void locate()}>
          {locating ? <Loader2 className="animate-spin" /> : <FolderSearch />}
          Locate folder…
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-testid="project-remove-btn"
          onClick={() => openDialog({ kind: 'delete', projectId: project.id })}
        >
          <Trash2 />
          Remove from TermHub
        </Button>
      </div>
    </div>
  );
}
