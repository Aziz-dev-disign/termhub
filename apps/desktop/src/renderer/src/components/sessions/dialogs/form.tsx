import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

import { errorMessage, type AppError } from '@renderer/lib/app-error';
import type { Messages } from '@renderer/lib/i18n/messages';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

/**
 * User-facing wording for the session errors a dialog can receive. `detail`
 * is the (localized) message of the error, used where Main's detail matters.
 */
export function describeSessionError(error: Pick<AppError, 'code'>, detail: string, m: Messages['sessions']['errors']): string {
  switch (error.code) {
    case 'WORKING_DIRECTORY_INVALID':
      return m.workingDirectoryInvalid(detail);
    case 'SESSION_IS_LIVE':
      return m.sessionIsLive;
    case 'SESSION_RECORD_NOT_FOUND':
      return m.sessionNotFound;
    case 'SESSION_ALREADY_LINKED':
      return m.alreadyLinked;
    case 'PROJECT_NOT_FOUND':
      return m.projectNotFound;
    case 'DATABASE_UNAVAILABLE':
      return m.databaseUnavailable(detail);
    case 'AGENT_UNAVAILABLE':
      return m.agentUnavailable(detail);
    case 'AGENT_DISABLED':
      return m.agentDisabled;
    case 'AGENT_RESUME_UNSUPPORTED':
      return m.resumeUnsupported(detail);
    case 'TMUX_NOT_FOUND':
      return m.tmuxNotFound(detail);
    default:
      return detail;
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
  const m = useMessages();
  const language = useLanguage();
  return (
    <div
      id={id}
      role="alert"
      data-testid={testId}
      data-error-code={code ?? error.code}
      className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
      <span className="min-w-0 break-words select-text">{describeSessionError(error, errorMessage(error, language), m.sessions.errors)}</span>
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
