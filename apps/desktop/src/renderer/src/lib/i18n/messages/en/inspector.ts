import type {
  FieldReason,
  FieldSource,
  FieldState,
  InspectorEventType,
  InspectorNotice,
  StartupMode,
  TmuxPresence,
} from '@termhub/shared/inspector';
import type { AgentType, SessionStatus } from '@termhub/shared';

import { enPlural } from '../../plural';

/**
 * English messages: inspector — the read-only Agent Inspector panel of the Workspace (source catalog; fr/inspector.ts must have the same shape).
 * Wording rule: only verifiable technical observations. Nothing here may state
 * or imply what an agent is doing (tested by lib/inspector-display.test.ts).
 */
export const inspector = {
  label: 'Agent Inspector',
  title: 'Inspector',
  toggle: 'Inspect',
  toggleTitle: 'Show or hide the read-only Inspector of this session',
  readOnly: 'Read-only: opening or refreshing this panel never types into, stops or changes a session.',
  close: 'Close',
  closeTitle: 'Close the Inspector (Esc)',
  refresh: 'Refresh',
  refreshTitle: 'Read everything again now, including the installed agent CLI',
  loading: 'Reading the session…',
  checkedAt: (relative: string) => `checked ${relative}`,
  checkedAtTitle: (date: string) => `Read at ${date}`,
  sourceLabel: (source: string) => `source: ${source}`,
  stale: 'may be out of date',
  staleTitle: 'This value was read a while ago and may have changed since.',
  fieldsDiffer: 'Values of this section were read at different times; each row shows its own.',
  error: {
    banner: (message: string) => `The last refresh failed: ${message}. The values below are the last ones read and may be out of date.`,
    bannerNoValues: (message: string) => `The session could not be read: ${message}`,
  },
  empty: {
    noSession: {
      title: 'No active session',
      description: 'Select a pane showing a session to inspect it.',
    },
    unlinked: {
      title: 'No TermHub record',
      description: 'This tmux session is not linked to a TermHub session record, so there is nothing to inspect.',
    },
    notFound: {
      title: 'Session not found',
      description: 'TermHub has no record of this session any more. It may have been deleted.',
    },
  },
  sections: {
    session: 'Session',
    process: 'Process / tmux',
    agent: 'Agent',
    git: 'Git',
    usage: 'Usage',
    history: 'History',
    links: 'Related views',
  },
  fields: {
    name: 'Name',
    agent: 'Agent',
    status: 'Recorded status',
    directory: 'Directory',
    startup: 'Startup',
    created: 'Created',
    updated: 'Updated',
    lastActive: 'Last active',
    conversation: 'Conversation id',
    tmuxName: 'tmux session',
    presence: 'tmux presence',
    pane: 'Pane',
    activity: 'Last terminal activity',
    clients: 'Attached clients',
    size: 'Size',
    installation: 'Installed CLI',
    git: 'Repository',
    usedTokens: 'Tokens used',
    contextLimit: 'Context limit',
    events: 'Recorded events',
  },
  states: {
    available: 'Available',
    unknown: 'Unknown',
    unsupported: 'Unsupported',
    unavailable: 'Unavailable',
    error: 'Error',
  } satisfies Record<FieldState, string>,
  sources: {
    database: 'TermHub record',
    tmux: 'tmux',
    'agent-detection': 'CLI detection',
    git: 'Git',
    'claude-transcript': 'Claude Code transcript (token counts only)',
    'session-events': 'TermHub event log',
  } satisfies Record<FieldSource, string>,
  reasons: {
    'not-recorded': 'TermHub has no such value recorded.',
    'shell-session': 'This is a plain shell session: no agent data exists.',
    'not-claude-code': 'This value exists for Claude Code sessions only.',
    'no-external-session': 'No valid conversation id is recorded for this session.',
    'transcript-not-found': 'The transcript could not be found.',
    'limit-not-verified': 'not verified',
    'tmux-unavailable': 'tmux could not be checked.',
    'tmux-session-missing': 'tmux has no such session.',
    'pane-exited': "The pane's process has exited (pane kept).",
    'agent-missing': 'The CLI was not detected on this Mac.',
    'agent-unsupported': 'This agent cannot be detected.',
    'agent-detection-error': 'The detection of the CLI failed.',
    'directory-missing': 'The directory does not exist.',
    'not-a-repository': 'The directory is not a Git repository.',
    'git-unavailable': 'Git could not be queried.',
    timeout: 'The source did not answer in time.',
    internal: 'An internal error occurred while reading this value.',
  } satisfies Record<FieldReason, string>,
  values: {
    agentTypes: { 'claude-code': 'Claude Code', codex: 'Codex', shell: 'Shell' } satisfies Record<AgentType, string>,
    status: {
      running: 'Client attached',
      detached: 'Detached (no client attached)',
      process_exited: 'Process exited',
      recovery_required: 'Recovery required',
      error: 'Error',
    } satisfies Record<SessionStatus, string>,
    startup: { shell: 'Shell', command: 'Custom command (not shown)' } satisfies Record<StartupMode, string>,
    conversationTail: (tail: string) => `…${tail}`,
    conversationTailTitle: 'Last 8 characters only; the full id is never shown.',
    presence: { 'session-exists': 'tmux has this session', 'session-missing': 'tmux has no such session' } satisfies Record<
      TmuxPresence,
      string
    >,
    pane: {
      foreground: (command: string) => `foreground command: ${command}`,
      pid: (pid: number) => `pid ${pid}`,
      exited: "the pane's process has exited (pane kept)",
      observation: 'observed in tmux at the time of the check',
    },
    clients: (n: number) => `${n} ${enPlural(n, 'client', 'clients')}`,
    size: (width: number, height: number) => `${width} × ${height}`,
    installation: {
      status: { available: 'detected', missing: 'not detected', unsupported: 'unsupported', error: 'detection failed' },
      installedNow: 'installed now',
      version: (version: string) => `version ${version} (installed now)`,
      versionUnknown: 'version not reported (installed now)',
      path: (path: string) => path,
    },
    git: {
      branch: (name: string) => `branch ${name}`,
      detached: 'detached HEAD',
      noBranch: 'no branch',
      clean: 'no changes',
      modified: (n: number) => `${n} ${enPlural(n, 'changed file', 'changed files')}`,
      counts: (staged: number, unstaged: number, untracked: number, conflicted: number) =>
        `${staged} staged · ${unstaged} unstaged · ${untracked} untracked · ${conflicted} conflicted`,
    },
    tokens: (n: number) => `${n} tokens in the latest turn read`,
    limitNotVerified: 'not verified',
    limit: (n: number) => `${n} tokens`,
    events: {
      none: 'No event recorded.',
      types: {
        created: 'Created',
        adopted: 'Adopted',
        renamed: 'Renamed',
        stopped: 'Stopped',
        exited: 'Process exited',
        lost: 'Lost',
        restarted: 'Restarted',
        error: 'Error',
      } satisfies Record<InspectorEventType, string>,
    },
  },
  copy: {
    directory: 'Copy directory',
    tmuxName: 'Copy tmux session name',
    copied: 'Copied',
    failed: 'Copy failed',
  },
  notices: {
    title: 'About these values',
    items: {
      'agent-version-is-current-install':
        'The CLI version is the one installed now. It may differ from the version used when this session started.',
      'running-means-client-attached':
        '"Client attached" only means a terminal view is attached to the tmux session. It says nothing about what runs in it.',
      'activity-is-terminal-activity':
        'Last terminal activity is the last output or input tmux saw. It is not the time of an agent message.',
      'observations-are-point-in-time': 'Every value is an observation made at the time shown next to it. Nothing here is a conclusion.',
    } satisfies Record<InspectorNotice, string>,
  },
  links: {
    changes: 'View changes',
    changesHint: "Open the read-only changes of the session's project",
    skills: 'Skills',
    skillsCount: (n: number) => `${n} indexed`,
    skillsNotLoaded: 'not loaded',
    skillsHint: 'Open Agents › Skills (nothing is scanned from here)',
    commands: 'Commands',
    commandsHint: 'Open Agents › Commands for this agent',
  },
};
