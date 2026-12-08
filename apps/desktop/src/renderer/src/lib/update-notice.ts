import type { UpdateStatus } from '@termhub/shared';

/**
 * Post-MVP "new version available" notice: pure helpers (no I/O apart from
 * the injected Storage). TermHub never updates itself: the notice only shows
 * the version, the release page address and the Homebrew command to copy.
 */

/** localStorage key: the version whose notice the user dismissed ("Later"). */
export const DISMISSED_UPDATE_VERSION_KEY = 'termhub.updates.dismissedVersion';

/** Shape check only (the version comes from Main, already validated). */
const VERSION_PATTERN = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

export function readDismissedVersion(storage: Pick<Storage, 'getItem'> | null): string | null {
  try {
    const value = storage?.getItem(DISMISSED_UPDATE_VERSION_KEY) ?? null;
    return value !== null && VERSION_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Returns false when the choice could not be stored (it still applies to this window). */
export function writeDismissedVersion(storage: Pick<Storage, 'setItem'> | null, version: string): boolean {
  if (!storage || !VERSION_PATTERN.test(version)) return false;
  try {
    storage.setItem(DISMISSED_UPDATE_VERSION_KEY, version);
    return true;
  } catch {
    return false;
  }
}

/** The status bar pill: a newer version is known and its notice was not dismissed. */
export function shouldShowUpdatePill(status: UpdateStatus | null, dismissedVersion: string | null): boolean {
  return status?.state === 'available' && status.latest !== null && status.latest.version !== dismissedVersion;
}

/** User-facing text of a stable error code (never a raw message). */
export function describeUpdateError(code: string | null): string {
  if (code === 'NETWORK') return 'GitHub could not be reached. Check your connection; TermHub will try again later.';
  if (code === 'TIMEOUT') return 'GitHub did not answer in time. TermHub will try again later.';
  if (code === 'INVALID_RESPONSE') return 'The answer from GitHub could not be read.';
  const http = code !== null ? /^HTTP_(\d{3})$/.exec(code) : null;
  if (http) {
    const status = http[1];
    if (status === '403' || status === '429') return `GitHub refused the request (HTTP ${status}, probably a rate limit). TermHub will try again later.`;
    return `GitHub answered with an error (HTTP ${status}).`;
  }
  return 'The update check failed.';
}

/** One line describing the update status in Settings. */
export function describeUpdateState(status: UpdateStatus): string {
  switch (status.state) {
    case 'unsupported':
      return 'Update checks run only in the installed app (this is a development build).';
    case 'disabled':
      return 'Update checks are turned off. TermHub makes no request to GitHub.';
    case 'idle':
      return 'Not checked yet. TermHub checks shortly after launch, then once a day.';
    case 'checking':
      return 'Checking GitHub for a newer release…';
    case 'up-to-date':
      return `TermHub ${status.currentVersion} is the latest version.`;
    case 'available':
      return status.latest ? `TermHub ${status.latest.version} is available (you have ${status.currentVersion}).` : 'A newer version is available.';
    case 'error':
      return describeUpdateError(status.errorCode);
  }
}

/** Local date + time of an ISO timestamp, or null when absent / unreadable. */
export function formatUpdateTime(iso: string | null, locale?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Local date of an ISO timestamp, or null. */
export function formatUpdateDate(iso: string | null, locale?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, { dateStyle: 'medium' });
}
