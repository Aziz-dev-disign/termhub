import type { DeleteUnreadableRecordRequest, UnreadableRecord, UnreadableRecordTable } from '@termhub/shared';

import type { AppError } from './app-error';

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

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Sidebar warning text. Honest about what happened: hidden, NOT deleted.
 * `records` null = only the sessions listing count is known.
 */
export function warningText(records: readonly UnreadableRecord[] | null, total: number): string {
  const verb = total === 1 ? 'is' : 'are';
  const pronoun = total === 1 ? 'it was' : 'they were';
  let what: string;
  if (records === null) {
    what = plural(total, 'session record', 'session records');
  } else {
    const { sessions, projects } = countByTable(records);
    if (projects === 0) what = plural(sessions, 'session record', 'session records');
    else if (sessions === 0) what = plural(projects, 'project record', 'project records');
    else what = `${plural(total, 'record', 'records')} (${plural(sessions, 'session', 'sessions')}, ${plural(projects, 'project', 'projects')})`;
  }
  return `${what} could not be read and ${verb} hidden; ${pronoun} not deleted.`;
}

export const TABLE_LABEL: Record<UnreadableRecordTable, string> = {
  sessions: 'Session',
  projects: 'Project',
};

/** The identifying values worth showing for a record, in display order. */
export function recordDetails(record: UnreadableRecord): { label: string; value: string }[] {
  const details: { label: string; value: string }[] = [];
  if (record.table === 'sessions') {
    details.push({ label: 'tmux session', value: record.tmuxSessionName ?? 'unknown' });
    if (record.path !== null) details.push({ label: 'Working directory', value: record.path });
  } else {
    details.push({ label: 'Folder', value: record.path ?? 'unknown' });
  }
  return details;
}

/** Why "Delete" is unavailable for this record, or null when it can be deleted. */
export function deleteBlockedReason(record: UnreadableRecord): string | null {
  if (record.table !== 'projects' || record.referencingSessions <= 0) return null;
  const n = record.referencingSessions;
  return `Used by ${plural(n, 'session', 'sessions')}. Delete ${n === 1 ? 'that session' : 'those sessions'} first (readable ones from the session list, unreadable ones here).`;
}

/** The exact (strict) request sent after the user confirmed. */
export function deleteRequest(record: Pick<UnreadableRecord, 'table' | 'id'>): DeleteUnreadableRecordRequest {
  return { table: record.table, id: record.id, confirm: true };
}

/** What deleting this record does and does not do (shown in the confirmation). */
export function deleteConsequences(record: UnreadableRecord): string[] {
  if (record.table === 'sessions') {
    return [
      'Only the TermHub metadata of this session is removed (with its history events and agent conversation link).',
      record.tmuxSessionName !== null
        ? `The tmux session ${record.tmuxSessionName} is not stopped: if it is still running it keeps running and can then be added to a project.`
        : 'No tmux session is stopped.',
      'No file or folder is touched.',
    ];
  }
  return [
    'Only the TermHub metadata of this project is removed.',
    record.path !== null ? `The folder ${record.path} is not touched and can then be added again.` : 'No file or folder is touched.',
    'No tmux session is stopped.',
  ];
}

/** User-facing wording for the errors of the review dialog. */
export function describeUnreadableError(error: AppError): string {
  switch (error.code) {
    case 'RECORD_NOT_UNREADABLE':
      return 'This record is readable again or no longer exists, so it was not deleted here. The list has been refreshed.';
    case 'PROJECT_HAS_SESSIONS':
      return 'This project is still used by sessions. Delete those sessions first.';
    case 'DATABASE_UNAVAILABLE':
      return `The local database is unavailable: ${error.message}`;
    default:
      return error.message;
  }
}
