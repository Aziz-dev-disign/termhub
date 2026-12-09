import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

import type { AppError } from '@renderer/lib/app-error';

/** User-facing wording for the session errors a dialog can receive. */
export function describeSessionError(error: AppError): string {
  switch (error.code) {
    case 'WORKING_DIRECTORY_INVALID':
      return `The working directory cannot be used: ${error.message}`;
    case 'SESSION_IS_LIVE':
      return 'This session is still running in tmux. Stop it first.';
    case 'SESSION_RECORD_NOT_FOUND':
      return 'This session no longer exists. The list has been refreshed.';
    case 'SESSION_ALREADY_LINKED':
      return 'This tmux session already belongs to a TermHub session.';
    case 'PROJECT_NOT_FOUND':
      return 'This project no longer exists.';
    case 'DATABASE_UNAVAILABLE':
      return `The local database is unavailable: ${error.message}`;
    case 'AGENT_UNAVAILABLE':
      return `The agent is not available: ${error.message}`;
    case 'AGENT_DISABLED':
      return 'This agent is disabled for new sessions in Settings › Agents & CLI. Choose another agent or enable it there.';
    case 'AGENT_RESUME_UNSUPPORTED':
      return `This launch mode is not supported: ${error.message}`;
    case 'TMUX_NOT_FOUND':
      return `tmux is unavailable: ${error.message}`;
    default:
      return error.message;
  }
}

export function FieldLabel({ htmlFor, id, children }: { htmlFor?: string; id?: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} id={id} className="text-sm font-medium text-foreground/90">
      {children}
    </label>
  );
}

export function FieldHint({ id, tone = 'muted', children }: { id?: string; tone?: 'muted' | 'error'; children: ReactNode }) {
  return (
    <p id={id} className={tone === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
      {children}
    </p>
  );
}

export function DialogError({ testId, error, id, code }: { testId: string; error: AppError; id?: string; code?: string }) {
  return (
    <div
      id={id}
      role="alert"
      data-testid={testId}
      data-error-code={code ?? error.code}
      className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 break-words select-text">{describeSessionError(error)}</span>
    </div>
  );
}

/** Session identity block shown at the top of the session dialogs. */
export function SessionSummary({ name, detail, aside }: { name: string; detail: string; aside?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border-subtle bg-background/60 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-medium" title={name}>
          {name}
        </p>
        <p className="truncate font-mono text-xs text-muted-foreground select-text" title={detail}>
          {detail}
        </p>
      </div>
      {aside}
    </div>
  );
}
