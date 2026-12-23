import type { ImportCandidate, SystemInfo } from '@termhub/shared';
import type { Language } from '@termhub/shared/language';

// Relative imports: this module is unit-tested without the `@renderer` alias.
import { errorMessage, type AppError } from './app-error';
import { MESSAGES } from './i18n/messages';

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

/** Package-manager one-liners for Linux, by distribution family. */
export const LINUX_TMUX_INSTALL_COMMANDS = {
  debian: 'sudo apt install tmux',
  fedora: 'sudo dnf install tmux',
  arch: 'sudo pacman -S tmux',
} as const;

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
export function recheckOutcome(state: TmuxRecheckState, language: Language): RecheckOutcome | null {
  const m = MESSAGES[language].onboarding;
  switch (state.phase) {
    case 'idle':
    case 'running':
      return null;
    case 'error':
      return {
        available: false,
        message: m.checkFailed(errorMessage(state.error, language)),
        errorCode: state.error.code,
      };
    case 'done': {
      const { tmux } = state.info;
      if (tmux.available) {
        return {
          available: true,
          message: m.tmuxFound(tmux.version),
          errorCode: null,
        };
      }
      return { available: false, message: m.tmuxStillMissing(tmux.reason), errorCode: null };
    }
  }
}

export interface ImportCounts {
  projects: number;
  sessions: number;
}

/** "3 projects and 1 session". */
export function formatImportCounts(counts: ImportCounts, language: Language): string {
  return MESSAGES[language].onboarding.importCounts(counts.projects, counts.sessions);
}

/** Counts to offer, or null when the candidate is not available. */
export function offerFromCandidate(candidate: ImportCandidate): ImportCounts | null {
  return candidate.available ? { projects: candidate.projects, sessions: candidate.sessions } : null;
}

/** Retrying cannot help once Main refused the import as not available. */
export function canRetryImport(error: AppError): boolean {
  return error.code !== 'IMPORT_NOT_AVAILABLE';
}

export function describeImportError(error: AppError, language: Language): string {
  const m = MESSAGES[language].onboarding;
  const detail = errorMessage(error, language);
  if (error.code === 'IMPORT_NOT_AVAILABLE') return m.importNotPossible(detail);
  return m.importFailed(detail);
}

/** Success line (the counts come from Main's result, never from the offer). */
export function importSuccessText(imported: ImportCounts, language: Language): string {
  return MESSAGES[language].onboarding.importSuccess(formatImportCounts(imported, language));
}
