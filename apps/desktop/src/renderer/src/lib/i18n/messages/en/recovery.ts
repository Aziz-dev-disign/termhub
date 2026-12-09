import type { SkipReason } from '../../../recovery';
import { enPlural } from '../../plural';

const records = (n: number, one: string, other: string) => `${n} ${enPlural(n, one, other)}`;

/** English messages: recovery (source catalog; fr/recovery.ts must have the same shape). */
export const recovery = {
  // lib/recovery.ts
  skipReason: {
    'working-directory-missing': 'Working directory missing or not accessible',
    'already-running': 'Already running',
    'session-gone': 'Session no longer exists',
  } satisfies Record<SkipReason, string>,
  startupUnreadable: 'Startup settings unreadable',
  loginShell: 'Login shell',
  neverActive: 'Never active',
  justNow: 'just now',
  minutesAgo: (n: number) => `${n} min ago`,
  hoursAgo: (n: number) => `${n} h ago`,

  panel: {
    title: (n: number) => `${n} interrupted ${enPlural(n, 'session', 'sessions')}`,
    description:
      'These sessions were stopped when the tmux server ended (for example after a Mac restart). Their processes and in-memory state are gone; nothing has been restarted.',
    dismiss: 'Dismiss (reopen from the status bar)',
    noneLeft: 'No interrupted session left.',
    footer: "Restart starts a new shell in the session's working directory. You choose what else runs.",
    tmuxUnavailable: 'tmux is unavailable',
    restartAll: 'Restart all as plain shells…',
    startupUnreadableNotice: 'Startup settings unreadable — restarts as a plain shell',
    restart: 'Restart…',
    resumeTitle: 'Opens the restart dialog with “Resume the recorded conversation” selected',
    resume: 'Resume conversation…',
    deleteMetadata: 'Delete metadata…',
  },

  restartAll: {
    titleDone: 'Restart finished',
    title: 'Restart all as plain shells?',
    descriptionDone: 'Each session was handled independently.',
    description: 'Each interrupted session gets a new login shell in its working directory.',
    /** Rendered as: before + <emphasis>{not}</emphasis> + after. */
    infoBefore: 'The custom startup commands are ',
    infoNot: 'not',
    infoAfter: ' run and no agent is started. Previous processes and their memory state cannot be restored.',
    newLoginShell: 'New login shell',
    skipped: (reason: string) => `Skipped: ${reason}`,
    restarting: (current: number, total: number) => `Restarting ${current} of ${total}…`,
    confirm: (n: number) => `Restart ${n} as plain ${enPlural(n, 'shell', 'shells')}`,
    summary: (restarted: number, skipped: number, failed: number) =>
      `${restarted} restarted · ${skipped} skipped · ${failed} failed`,
    started: 'New login shell started',
    notRestarted: 'Sessions not restarted stay in the list; you can restart, relocate or delete them individually.',
  },

  database: {
    keepsWorking:
      'TermHub keeps working without saving: projects and session records are not available and changes are not kept. Your tmux sessions are not affected; they are listed as unlinked.',
    setAside: 'Set aside and start a new database…',
    notRecoverable:
      'A new database would not fix this (for example a permission or disk problem). Fix the cause, then restart TermHub.',
    dialogTitle: 'Set the database aside?',
    dialogDescription: 'TermHub starts again with a new, empty database.',
    /** Rendered as: <file> + andIts + <-wal> + " / " + <-shm> + filesRenamed + <file.corrupt-<date>> + inSameFolder. */
    andIts: ' and its ',
    filesRenamed: ' files are renamed to ',
    inSameFolder: ' in the same folder. Nothing is deleted.',
    oldRecords: 'Projects and session records from the old file are no longer listed (they stay in that file).',
    tmuxUntouched: 'Running tmux sessions are not touched: they appear as unlinked sessions you can adopt.',
    refused: (detail: string) => `Recovery refused: ${detail}`,
    failed: (detail: string) => `Recovery failed: ${detail}`,
    confirm: 'Set aside and start new',
    recoveredKeptAs: 'A new database was created. The unreadable file was kept as:',
    recoveredUnlinked: 'Live tmux sessions are listed as unlinked; adopt them to attach them to a project again.',
    noticeError: 'The local database cannot be read',
    noticeRecovered: 'New database ready',
    noticeDismiss: 'Dismiss (details stay in Settings)',
    noticeFooter: 'Terminals keep working; nothing is saved until the database is usable.',
  },

  unreadable: {
    // lib/unreadable-records.ts
    warning: (what: string, total: number) =>
      `${what} could not be read and ${total === 1 ? 'is hidden; it was' : 'are hidden; they were'} not deleted.`,
    sessionRecords: (n: number) => records(n, 'session record', 'session records'),
    projectRecords: (n: number) => records(n, 'project record', 'project records'),
    mixedRecords: (total: number, sessions: number, projects: number) =>
      `${records(total, 'record', 'records')} (${records(sessions, 'session', 'sessions')}, ${records(projects, 'project', 'projects')})`,
    table: { sessions: 'Session', projects: 'Project' },
    tmuxSession: 'tmux session',
    workingDirectory: 'Working directory',
    folder: 'Folder',
    unknown: 'unknown',
    deleteBlocked: (n: number) =>
      `Used by ${records(n, 'session', 'sessions')}. Delete ${n === 1 ? 'that session' : 'those sessions'} first (readable ones from the session list, unreadable ones here).`,
    consequences: {
      sessionMetadata:
        'Only the TermHub metadata of this session is removed (with its history events and agent conversation link).',
      tmuxKept: (name: string) =>
        `The tmux session ${name} is not stopped: if it is still running it keeps running and can then be added to a project.`,
      noTmuxStopped: 'No tmux session is stopped.',
      noFileTouched: 'No file or folder is touched.',
      projectMetadata: 'Only the TermHub metadata of this project is removed.',
      folderKept: (path: string) => `The folder ${path} is not touched and can then be added again.`,
    },
    errors: {
      recordNotUnreadable:
        'This record is readable again or no longer exists, so it was not deleted here. The list has been refreshed.',
      projectHasSessions: 'This project is still used by sessions. Delete those sessions first.',
      databaseUnavailable: (detail: string) => `The local database is unavailable: ${detail}`,
    },
    // components/recovery/UnreadableRecordsDialog.tsx
    title: 'Unreadable records',
    description:
      'These TermHub records could not be read, so they are hidden. They still reserve their tmux session or folder. Nothing was deleted.',
    loading: 'Loading…',
    notAvailable: 'The list is not available.',
    empty: 'No unreadable records remain.',
    deleteInfo: 'Deleting a record removes TermHub metadata only. It never stops a tmux session and never touches files.',
    deleteTitle: 'Delete this record…',
    delete: 'Delete…',
    usedBy: 'Used by',
    sessionCount: (n: number) => records(n, 'session', 'sessions'),
    confirmTitle: (table: 'sessions' | 'projects') =>
      `Delete this unreadable ${table === 'sessions' ? 'session' : 'project'} record?`,
    confirm: 'Delete record',
    reviewConflict: 'Review unreadable records…',
  },
};
