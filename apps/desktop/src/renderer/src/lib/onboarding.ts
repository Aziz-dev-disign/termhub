import type { ImportCandidate, SystemInfo } from '@termhub/shared';

import type { AppError } from '@renderer/lib/app-error';

/**
 * Phase 10 — packaged app onboarding: tmux prerequisite and the one-time
 * import of a development build's data. Pure helpers (unit tested).
 * TermHub never installs anything: these commands are shown for the user to
 * copy and run in their own terminal.
 */

/** Official Homebrew install one-liner, verbatim from https://brew.sh (checked 2026-12). */
export const HOMEBREW_INSTALL_COMMAND =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';

export const TMUX_INSTALL_COMMAND = 'brew install tmux';

/** Outcome of the last "Check again" (tmux re-detection). */
export type TmuxRecheckState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'done'; info: SystemInfo }
  | { phase: 'error'; error: AppError };

export interface RecheckOutcome {
  available: boolean;
  message: string;
  errorCode: string | null;
}

/** Message shown after a recheck. null while idle / running. */
export function recheckOutcome(state: TmuxRecheckState): RecheckOutcome | null {
  switch (state.phase) {
    case 'idle':
    case 'running':
      return null;
    case 'error':
      return {
        available: false,
        message: `The check could not run: ${state.error.message}`,
        errorCode: state.error.code,
      };
    case 'done': {
      const { tmux } = state.info;
      if (tmux.available) {
        return {
          available: true,
          message: `tmux ${tmux.version} found. Sessions are available.`,
          errorCode: null,
        };
      }
      return { available: false, message: `tmux is still not available: ${tmux.reason}`, errorCode: null };
    }
  }
}

export interface ImportCounts {
  projects: number;
  sessions: number;
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** "3 projects and 1 session". */
export function formatImportCounts(counts: ImportCounts): string {
  return `${plural(counts.projects, 'project', 'projects')} and ${plural(counts.sessions, 'session', 'sessions')}`;
}

/** Counts to offer, or null when the candidate is not available. */
export function offerFromCandidate(candidate: ImportCandidate): ImportCounts | null {
  return candidate.available ? { projects: candidate.projects, sessions: candidate.sessions } : null;
}

/** Retrying cannot help once Main refused the import as not available. */
export function canRetryImport(error: AppError): boolean {
  return error.code !== 'IMPORT_NOT_AVAILABLE';
}

export function describeImportError(error: AppError): string {
  if (error.code === 'IMPORT_NOT_AVAILABLE') return `Import is not possible: ${error.message}`;
  return `Import failed: ${error.message} Your current data was kept.`;
}

/** Success line (the counts come from Main's result, never from the offer). */
export function importSuccessText(imported: ImportCounts): string {
  return `Imported ${formatImportCounts(imported)}. The development database was copied, not changed.`;
}
