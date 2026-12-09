import type { DeleteUnreadableRecordRequest, UnreadableRecord } from '@termhub/shared';

import type { AppError } from './app-error';
import type { Messages } from './i18n/messages';

type UnreadableMessages = Messages['recovery']['unreadable'];

/**
 * Phase 8 (review fix) — pure logic of the "unreadable records" review:
 * rows Main cannot read (hidden from every listing) that still hold a tmux
 * session name or a folder path. Nothing here deletes anything: deletion is
 * an explicit, confirmed user action, and it only removes TermHub metadata.
 */

/** Error code returned by adopt / create project / relocate when an unreadable row holds the key. */
export const UNREADABLE_CONFLICT_CODE = 'RECORD_UNREADABLE_CONFLICT';

export function isUnreadableConflict(error: Pick<AppError, 'code'> | null | undefined): boolean {
  return error?.code === UNREADABLE_CONFLICT_CODE;
}

/**
 * Total shown by the sidebar warning. The full listing (sessions AND
 * projects) wins once it was fetched; before that (or when it cannot be
 * fetched) the sessions listing's own count is the fallback.
 */
export function unreadableTotal(records: readonly UnreadableRecord[] | null, sessionListingCount: number): number {
  return records !== null ? records.length : Math.max(0, sessionListingCount);
}

export interface UnreadableCounts {
  sessions: number;
  projects: number;
}

export function countByTable(records: readonly UnreadableRecord[]): UnreadableCounts {
  let sessions = 0;
  let projects = 0;
  for (const r of records) {
    if (r.table === 'sessions') sessions += 1;
    else projects += 1;
  }
  return { sessions, projects };
}

/**
 * Sidebar warning text. Honest about what happened: hidden, NOT deleted.
 * `records` null = only the sessions listing count is known.
 */
export function warningText(records: readonly UnreadableRecord[] | null, total: number, m: UnreadableMessages): string {
  if (records === null) return m.warning(m.sessionRecords(total), total);
  const { sessions, projects } = countByTable(records);
  if (projects === 0) return m.warning(m.sessionRecords(sessions), total);
  if (sessions === 0) return m.warning(m.projectRecords(projects), total);
  return m.warning(m.mixedRecords(total, sessions, projects), total);
}

/** The identifying values worth showing for a record, in display order. */
export function recordDetails(record: UnreadableRecord, m: UnreadableMessages): { label: string; value: string }[] {
  const details: { label: string; value: string }[] = [];
  if (record.table === 'sessions') {
    details.push({ label: m.tmuxSession, value: record.tmuxSessionName ?? m.unknown });
    if (record.path !== null) details.push({ label: m.workingDirectory, value: record.path });
  } else {
    details.push({ label: m.folder, value: record.path ?? m.unknown });
  }
  return details;
}

/** Why "Delete" is unavailable for this record, or null when it can be deleted. */
export function deleteBlockedReason(record: UnreadableRecord, m: UnreadableMessages): string | null {
  if (record.table !== 'projects' || record.referencingSessions <= 0) return null;
  return m.deleteBlocked(record.referencingSessions);
}

/** The exact (strict) request sent after the user confirmed. */
export function deleteRequest(record: Pick<UnreadableRecord, 'table' | 'id'>): DeleteUnreadableRecordRequest {
  return { table: record.table, id: record.id, confirm: true };
}

/** What deleting this record does and does not do (shown in the confirmation). */
export function deleteConsequences(record: UnreadableRecord, m: UnreadableMessages): string[] {
  if (record.table === 'sessions') {
    return [
      m.consequences.sessionMetadata,
      record.tmuxSessionName !== null ? m.consequences.tmuxKept(record.tmuxSessionName) : m.consequences.noTmuxStopped,
      m.consequences.noFileTouched,
    ];
  }
  return [
    m.consequences.projectMetadata,
    record.path !== null ? m.consequences.folderKept(record.path) : m.consequences.noFileTouched,
    m.consequences.noTmuxStopped,
  ];
}

/**
 * User-facing wording for the errors of the review dialog. `detail` is the
 * (localized) message of the error, used for the generic cases.
 */
export function describeUnreadableError(error: Pick<AppError, 'code'>, detail: string, m: UnreadableMessages): string {
  switch (error.code) {
    case 'RECORD_NOT_UNREADABLE':
      return m.errors.recordNotUnreadable;
    case 'PROJECT_HAS_SESSIONS':
      return m.errors.projectHasSessions;
    case 'DATABASE_UNAVAILABLE':
      return m.errors.databaseUnavailable(detail);
    default:
      return detail;
  }
}
