import type { UpdateStatus } from '@termhub/shared';

import type { Messages } from './i18n/messages';

/** Texts of the update messages (`m.updates`); passed in so the helpers stay pure. */
export type UpdatesMessages = Messages['updates'];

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
export function describeUpdateError(code: string | null, m: UpdatesMessages): string {
  if (code === 'NETWORK') return m.error.network;
  if (code === 'TIMEOUT') return m.error.timeout;
  if (code === 'INVALID_RESPONSE') return m.error.invalidResponse;
  const http = code !== null ? /^HTTP_(\d{3})$/.exec(code) : null;
  if (http) {
    const status = http[1] ?? '';
    if (status === '403' || status === '429') return m.error.rateLimited(status);
    return m.error.http(status);
  }
  return m.error.failed;
}

/** One line describing the update status in Settings. */
export function describeUpdateState(status: UpdateStatus, m: UpdatesMessages): string {
  switch (status.state) {
    case 'unsupported':
      return m.state.unsupported;
    case 'disabled':
      return m.state.disabled;
    case 'idle':
      return m.state.idle;
    case 'checking':
      return m.state.checking;
    case 'up-to-date':
      return m.state.upToDate(status.currentVersion);
    case 'available':
      return status.latest ? m.state.available(status.latest.version, status.currentVersion) : m.state.availableUnknown;
    case 'error':
      return describeUpdateError(status.errorCode, m);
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
