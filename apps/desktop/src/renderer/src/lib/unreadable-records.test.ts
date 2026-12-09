import type { UnreadableRecord } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import {
  countByTable,
  deleteBlockedReason,
  deleteConsequences,
  deleteRequest,
  describeUnreadableError,
  isUnreadableConflict,
  recordDetails,
  unreadableTotal,
  warningText,
} from './unreadable-records';
import { MESSAGES } from './i18n/messages';

const en = MESSAGES.en.recovery.unreadable;
const fr = MESSAGES.fr.recovery.unreadable;

function session(overrides: Partial<UnreadableRecord> = {}): UnreadableRecord {
  return {
    table: 'sessions',
    id: 's1',
    tmuxSessionName: 'termhub_abc',
    path: '/work/app',
    projectId: 'p1',
    referencingSessions: 0,
    ...overrides,
  };
}

function project(overrides: Partial<UnreadableRecord> = {}): UnreadableRecord {
  return {
    table: 'projects',
    id: 'p9',
    tmuxSessionName: null,
    path: '/work/lib',
    projectId: null,
    referencingSessions: 0,
    ...overrides,
  };
}

describe('unreadableTotal', () => {
  it('falls back to the sessions listing count until the full list is known', () => {
    expect(unreadableTotal(null, 3)).toBe(3);
    expect(unreadableTotal(null, -1)).toBe(0);
  });
  it('counts sessions AND projects once listed (projects alone still show the warning)', () => {
    expect(unreadableTotal([project()], 0)).toBe(1);
    expect(unreadableTotal([session(), project()], 1)).toBe(2);
    expect(unreadableTotal([], 2)).toBe(0);
  });
});

describe('warningText', () => {
  it('always says the records were not deleted', () => {
    expect(warningText(null, 1, en)).toBe('1 session record could not be read and is hidden; it was not deleted.');
    expect(warningText([session(), session({ id: 's2' })], 2, en)).toBe(
      '2 session records could not be read and are hidden; they were not deleted.',
    );
    expect(warningText([project()], 1, en)).toBe('1 project record could not be read and is hidden; it was not deleted.');
    expect(warningText([session(), project(), project({ id: 'p8' })], 3, en)).toBe(
      '3 records (1 session, 2 projects) could not be read and are hidden; they were not deleted.',
    );
  });
  it('is translated in French (singular for 1)', () => {
    expect(warningText([project()], 1, fr)).toBe(
      "1 enregistrement de projet n'a pas pu être lu et est masqué ; il n'a pas été supprimé.",
    );
    expect(warningText(null, 2, fr)).toBe(
      "2 enregistrements de session n'ont pas pu être lus et sont masqués ; ils n'ont pas été supprimés.",
    );
  });
  it('counts by table', () => {
    expect(countByTable([session(), project(), session({ id: 's2' })])).toEqual({ sessions: 2, projects: 1 });
  });
});

describe('recordDetails', () => {
  it('shows the tmux name and working directory of a session', () => {
    expect(recordDetails(session(), en)).toEqual([
      { label: 'tmux session', value: 'termhub_abc' },
      { label: 'Working directory', value: '/work/app' },
    ]);
    expect(recordDetails(session({ tmuxSessionName: null, path: null }), en)).toEqual([
      { label: 'tmux session', value: 'unknown' },
    ]);
  });
  it('shows the folder of a project', () => {
    expect(recordDetails(project(), en)).toEqual([{ label: 'Folder', value: '/work/lib' }]);
    expect(recordDetails(project({ path: null }), en)).toEqual([{ label: 'Folder', value: 'unknown' }]);
  });
});

describe('deleteBlockedReason', () => {
  it('blocks a project still referenced by sessions', () => {
    expect(deleteBlockedReason(project({ referencingSessions: 2 }), en)).toMatch(/^Used by 2 sessions\. Delete those sessions first/);
    expect(deleteBlockedReason(project({ referencingSessions: 1 }), en)).toMatch(/^Used by 1 session\. Delete that session first/);
  });
  it('allows unreferenced projects and every session', () => {
    expect(deleteBlockedReason(project(), en)).toBeNull();
    expect(deleteBlockedReason(session({ referencingSessions: 5 }), en)).toBeNull();
  });
});

describe('deleteRequest', () => {
  it('builds the exact strict request of the frozen contract', () => {
    const req = deleteRequest(session());
    // Exactly table/id/confirm (the schema is strict): never the identifying values.
    expect(req).toStrictEqual({ table: 'sessions', id: 's1', confirm: true });
    expect(deleteRequest(project())).toStrictEqual({ table: 'projects', id: 'p9', confirm: true });
  });
});

describe('deleteConsequences', () => {
  it('says the tmux session keeps running and no file is touched', () => {
    const lines = deleteConsequences(session(), en).join(' ');
    expect(lines).toContain('termhub_abc is not stopped');
    expect(lines).toContain('can then be added to a project');
    expect(lines).toContain('No file or folder is touched');
  });
  it('says the project folder is not touched', () => {
    const lines = deleteConsequences(project(), en).join(' ');
    expect(lines).toContain('/work/lib is not touched');
    expect(lines).toContain('No tmux session is stopped');
  });
});

describe('errors', () => {
  it('recognizes the unreadable conflict', () => {
    expect(isUnreadableConflict({ code: 'RECORD_UNREADABLE_CONFLICT' })).toBe(true);
    expect(isUnreadableConflict({ code: 'SESSION_ALREADY_LINKED' })).toBe(false);
    expect(isUnreadableConflict(null)).toBe(false);
  });
  it('describes the review errors', () => {
    expect(describeUnreadableError({ code: 'RECORD_NOT_UNREADABLE' }, 'x', en)).toMatch(
      /readable again or no longer exists/,
    );
    expect(describeUnreadableError({ code: 'OTHER' }, 'raw', en)).toBe('raw');
  });
});
