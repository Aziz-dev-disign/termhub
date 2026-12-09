import type { PaneViewState } from '../../../pane-state';
import type { OpenSessionIn } from '../../../workspace-preferences';
import { enPlural } from '../../plural';

/** English messages: workspace (source catalog; fr/workspace.ts must have the same shape). */
export const workspace = {
  // stores/workspace-store.ts, lib/workspace-layout.ts
  tabLimit: (max: number) => `At most ${max} tabs can be open. Close a tab first.`,
  paneLimit: (max: number) => `A tab holds at most ${max} panes. Close a pane or open a new tab.`,
  noTabToSplit: 'No tab to split.',
  tabFull: (max: number) => `This tab already holds ${max} panes (the maximum). Close a pane or open a new tab.`,

  // lib/workspace-preferences.ts
  openTarget: {
    'new-tab': 'in a new tab',
    'current-pane': 'in the current pane',
  } satisfies Record<OpenSessionIn, string>,
  optionClickHint: (phrase: string) => `⌥-click: open ${phrase}`,
  defaultAgentFallback: {
    disabled: (label: string) =>
      `${label} is disabled for new sessions (Agents & CLI): the New session dialog preselects the shell.`,
    unavailable: (label: string) =>
      `${label} is not available on this Mac: the New session dialog preselects the shell.`,
  },

  /** Pane state (tab bar, pane header). */
  paneState: {
    empty: 'No session',
    attaching: 'Attaching',
    attached: 'Attached',
    detached: 'Detached',
    exited: 'Disconnected',
    ended: 'Session ended',
    error: 'Error',
  } satisfies Record<PaneViewState, string>,
  /** `terminal-status` badge of the info bar. */
  clientStatus: {
    idle: 'No client',
    empty: 'No client',
    attaching: 'Attaching',
    attached: 'Attached',
    detached: 'Detached',
    exited: 'Disconnected',
    ended: 'Session ended',
    error: 'Error',
  } satisfies Record<PaneViewState | 'idle', string>,
  activity: {
    justNow: 'just now',
    secondsAgo: (n: number) => `${n}s ago`,
    minutesAgo: (n: number) => `${n}m ago`,
    hoursAgo: (n: number) => `${n}h ago`,
  },

  infoBar: {
    currentCommand: 'Current command',
    workingDirectory: 'Working directory',
    workingDirectoryIs: (path: string) => `Working directory: ${path}`,
    panePid: 'Pane process id',
    paneSize: 'Pane size (columns × rows)',
    lastActivity: 'Last activity',
    lastActivityAt: (date: string) => `Last activity: ${date}`,
    processExited: 'Process exited',
    conversationIdTitle: (id: string) => `Agent conversation id: ${id}\nClick to copy`,
    conversationIdCopied: 'Conversation id copied',
    copyConversationId: (id: string) => `Copy agent conversation id ${id}`,
    tmuxSessionTitle: (name: string) => `tmux session ${name}`,
    unlinkedTitle: 'Managed tmux session that belongs to no project',
    unlinked: 'Unlinked',
    windows: (n: number) => `${n} ${enPlural(n, 'window', 'windows')}`,
    clients: (n: number) => `${n} ${enPlural(n, 'client', 'clients')}`,
    emptyPane: 'Empty pane',
    noSessionSelected: 'No session selected',
    detachTitle: 'Detach this view. The tmux session keeps running.',
    detach: 'Detach',
    reattachTitle: (name: string) => `Attach a new view to ${name}`,
    reattach: 'Re-attach',
    stopTitle: 'Stop the tmux session and its processes',
    stopSession: 'Stop session…',
  },

  empty: {
    addProjectFolder: 'Add project folder…',
    addProjectFirst: 'Add a project first (⌘⇧N).',
    databaseUnavailable: 'The database is unavailable.',
    newSessionTitle: 'New session (⌘N)',
    newSession: 'New session',
    noTerminal: 'No terminal attached',
    pickSession: 'Pick a session in the sidebar (or ⌘K) or start a new one.',
    startPersistent: 'Start a persistent session. It keeps running when you detach or quit TermHub.',
    addFolderFirst: 'Add a project folder first (⌘⇧N), then start a session in it.',
    attaching: 'Attaching…',
    exitCode: 'exit code',
    signal: 'signal',
    ended: 'Session ended',
    endedDetail: 'The tmux session no longer exists. Its processes are gone.',
    disconnected: 'Disconnected — the session is still running',
    disconnectedDetail: 'The view lost its connection; the tmux session and its processes kept running.',
    reattach: 'Re-attach',
    attachFailed: 'Attaching failed',
    notAttached: 'Not attached',
    /** Follows the session name. */
    stillRunning: ' is still running in tmux. Attach to see it, or pick another session.',
    retry: 'Retry',
    attach: 'Attach',
  },

  ended: {
    lostTitle: 'Session lost',
    lostMessage:
      'This session was lost (Mac restart or tmux server stopped). The previous process and its memory state cannot be restored.',
    errorTitle: 'Session error',
    errorMessage:
      'The last operation on this session failed, and its tmux session does not exist. You can try to restart it.',
    endedTitle: 'Session ended',
    endedMessage: 'The process exited.',
    exitCode: 'Exit code',
    /** Followed by the working directory, then by one of chooseAgent / chooseCommand / period. */
    restartOpensIn: 'Restarting opens a new shell in ',
    chooseAgent: (agent: string) => `; you choose whether ${agent} starts again.`,
    chooseCommand: '; you choose whether the startup command runs again.',
    period: '.',
    agentHint: (agent: string, idRecorded: boolean) =>
      `The ${agent} conversation itself may still be resumable from ${agent}'s own history: Restart… lets you ask ${agent} to resume it${
        idRecorded ? ' (TermHub recorded its conversation id)' : ''
      }. Whether it works depends on ${agent}, not on TermHub.`,
    restart: 'Restart…',
    delete: 'Delete…',
  },

  picker: {
    title: 'Show a session in this pane',
    unlinkedTitle: (name: string) => `${name} — unlinked tmux session`,
    unlinked: 'Unlinked',
    noOther: 'No other session to show.',
    newTitle: 'New session in this pane',
    newSession: 'New session…',
  },

  stop: {
    title: 'Stop this session?',
    description: 'The tmux session and every process running in it will be terminated.',
    descriptionLinked: ' The session stays in TermHub and can be restarted later.',
    running: 'Running:',
    cannotUndo: 'This cannot be undone.',
    cannotUndoDetail: ' Unsaved work in its programs is lost, and the scrollback history is discarded.',
    othersUnaffected: 'Other sessions are not affected. To keep it running, use Detach instead.',
    confirm: 'Stop session',
  },

  tabs: {
    newTab: 'New tab',
    andMore: (n: number) => ` and ${n} more`,
    closeTab: 'Close tab — its sessions keep running',
    splitRight: 'Split right',
    splitDown: 'Split down',
    tabList: 'Workspace tabs',
    newTabButton: 'New tab (⌘T)',
  },

  pane: {
    empty: 'Empty pane',
    unknownSession: 'Unknown session',
    close: 'Close pane (⌘W) — the session keeps running',
    loadingLabel: (label: string) => `Loading ${label}`,
    loading: (label: string) => `Loading ${label}…`,
  },
};
