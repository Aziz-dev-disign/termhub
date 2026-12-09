import type { SessionStatus } from '@termhub/shared';

/** English messages: sessions (source catalog; fr/sessions.ts must have the same shape). */
export const sessions = {
  /** Status texts (lib/session-status.ts SESSION_STATUS_META holds the visuals). */
  status: {
    running: {
      label: 'Running',
      short: 'Running',
      description: 'The tmux session exists and a terminal view is attached.',
    },
    detached: {
      label: 'Detached',
      short: 'Detached',
      description: 'The tmux session is running with no terminal view attached.',
    },
    process_exited: {
      label: 'Process exited',
      short: 'Exited',
      description: 'The process exited. The tmux session no longer exists.',
    },
    recovery_required: {
      label: 'Recovery required',
      short: 'Lost',
      description: 'Lost with its tmux server (Mac restart or tmux server stopped). It can be restarted, not restored.',
    },
    error: {
      label: 'Error',
      short: 'Error',
      description: 'The last operation on this session failed.',
    },
  } satisfies Record<SessionStatus, { label: string; short: string; description: string }>,

  validation: {
    enterName: 'Enter a name.',
    atMost: (n: number) => `At most ${n} characters.`,
    controlChars: 'One command line only: control characters (newline, tab, escape) are not allowed.',
    enterCommand: 'Enter a command, or choose "Shell only".',
  },

  fields: {
    name: 'Name',
    project: 'Project',
  },

  /** dialogs/form.tsx describeSessionError; `detail` is the error's message. */
  errors: {
    workingDirectoryInvalid: (detail: string) => `The working directory cannot be used: ${detail}`,
    sessionIsLive: 'This session is still running in tmux. Stop it first.',
    sessionNotFound: 'This session no longer exists. The list has been refreshed.',
    alreadyLinked: 'This tmux session already belongs to a TermHub session.',
    projectNotFound: 'This project no longer exists.',
    databaseUnavailable: (detail: string) => `The local database is unavailable: ${detail}`,
    agentUnavailable: (detail: string) => `The agent is not available: ${detail}`,
    agentDisabled:
      'This agent is disabled for new sessions in Settings › Agents & CLI. Choose another agent or enable it there.',
    resumeUnsupported: (detail: string) => `This launch mode is not supported: ${detail}`,
    tmuxNotFound: (detail: string) => `tmux is unavailable: ${detail}`,
  },

  item: {
    actions: 'Actions',
    actionsFor: (name: string) => `Actions for ${name}`,
  },

  list: {
    databaseUnavailableCreate: 'The database is unavailable: sessions cannot be created.',
    selectProject: 'Select a project to create a session in it.',
    sessionsOf: (project: string) => `Sessions of ${project}`,
    allSessions: 'All sessions',
    refresh: 'Refresh sessions',
    databaseUnavailable:
      'Database unavailable: saved sessions cannot be listed. Running tmux sessions appear as unlinked below and can still be attached.',
    notReconciled: 'tmux is unavailable: statuses are the last known ones and may be outdated.',
    loading: 'Loading…',
    emptyProject: 'No sessions in this project yet. Press ⌘N to create one.',
    empty: 'No sessions yet. Select a project to create one.',
    listingFailed: 'Sessions could not be listed',
    retry: 'Retry',
  },

  menu: {
    ariaLabel: (name: string) => `${name} actions`,
    rename: 'Rename…',
    appearance: 'Terminal appearance…',
    stop: 'Stop session…',
    restart: 'Restart…',
    delete: 'Delete…',
  },

  unlinked: {
    adoptDatabaseUnavailable: 'The database is unavailable: sessions cannot be linked to a project.',
    adoptNoProject: 'Add a project first.',
    headingTitle:
      'TermHub-managed tmux sessions that belong to no project (e.g. created by an earlier version, or whose record was deleted). They are never deleted automatically.',
    heading: 'Unlinked',
    attachHint: (target: string, optionTarget: string) => `Click to attach ${target} (⌥-click: ${optionTarget})`,
    clientAttached: 'Client attached',
    noClientAttached: 'No client attached',
    adopt: 'Add to a project…',
    stop: 'Stop this tmux session…',
  },

  adopt: {
    title: 'Add to a project',
    description: 'Links this tmux session to a project as a TermHub session.',
    summaryName: 'Unlinked tmux session',
    nothingRestarted: 'Nothing is restarted: its processes keep running as they are.',
    submit: 'Add to project',
  },

  delete: {
    title: 'Delete this session?',
    description: 'TermHub forgets the session: its name, settings and history.',
    stopFirst: 'Stop it first.',
    stillRunning: ' This session is still running in tmux; deleting it would leave its processes running unseen.',
    stopSession: 'Stop session…',
    filesUntouched: 'Files in the working directory are never touched.',
    confirm: 'Delete',
  },

  rename: {
    title: 'Rename session',
    description: 'Only the name shown in TermHub changes. Running processes are not affected.',
    submit: 'Rename',
  },

  /** dialogs/NewSessionDialog.tsx */
  create: {
    title: 'New session',
    description: 'A persistent tmux session. It keeps running when you detach or quit TermHub.',
    folderUnavailableSuffix: ' (folder unavailable)',
    chooseProject: 'Choose a project.',
    projectUnavailable: 'The project folder is not available. Choose another working directory, or fix the project first.',
    agent: 'Agent',
    detectAgain: 'Detect the installed agents again',
    detecting: 'Detecting…',
    refresh: 'Refresh',
    detectionFailed: (code: string, message: string) => `Agent detection failed (${code}): ${message}`,
    workingDirectory: 'Working directory',
    browse: 'Browse…',
    useProjectFolder: 'Use the project folder',
    reset: 'Reset',
    projectFolderDefault: 'The project folder (default).',
    customFolder: 'A custom folder.',
    launch: 'Launch',
    launchModes: {
      new: 'New conversation',
      'continue-last': 'Continue last',
      resume: 'Resume by id',
      picker: 'Pick a conversation',
    },
    launchHints: {
      recordsId: 'TermHub records its id',
      fresh: 'A fresh conversation',
      continueLast: 'Most recent in this directory',
      resume: 'A conversation id you know',
      picker: (agent: string) => `${agent}'s own picker`,
    },
    notSupported: 'Not supported by this version',
    conversationId: 'Conversation id',
    conversationIdPlaceholderClaude: 'Session id or name',
    conversationIdPlaceholder: 'Session id (UUID) or name',
    conversationIdHint: (agent: string) =>
      `An id from ${agent}'s own history. TermHub passes it to ${agent} as is and does not check that the conversation exists.`,
    agentLaunchInfo: (agent: string) =>
      `Your login shell starts in the working directory, then TermHub types the ${agent} command once. When ${agent} exits you are back in the shell. TermHub never sends prompts for you.`,
    startMode: 'Start mode',
    shellOnly: 'Shell only',
    shellOnlyHint: 'Your login shell, nothing else',
    runCommand: 'Run a command',
    runCommandHint: 'Typed once into the shell',
    command: 'Command',
    commandInfo:
      'Typed once into your login shell, as if you typed it; when it ends you are back in the shell. Stored locally in plain text: do not put secrets in it.',
    submit: 'Create session',
    agentCard: {
      disabledInSettings: 'Disabled in Settings',
      loginShell: 'Login shell',
      detecting: 'Detecting…',
      notDetected: 'Not detected',
      installGuideTitle: (agent: string) => `Open the official ${agent} install guide in your browser`,
      installGuide: 'Install guide',
      settingsTitle: 'Open Settings › Agents & CLI to enable it for new sessions',
      settings: 'Agents & CLI settings',
    },
  },

  /** dialogs/RestartSessionDialog.tsx */
  restart: {
    title: 'Restart this session?',
    description: 'A new tmux session with a fresh login shell starts in the working directory.',
    chooseAgent: (agent: string) => ` Choose whether ${agent} starts in it.`,
    memoryLost:
      'The previous process and its memory state cannot be restored. Anything that was running must be started again.',
    runStartupCommand: 'Also run the startup command',
    confirm: 'Restart',
    startupUnreadable:
      'The saved startup settings of this session could not be read. A restart runs a plain login shell; no startup command is run.',
    unsupported: (agent: string) => `Not supported by this ${agent} version.`,
    notAvailable: (agent: string) => `${agent} is not available.`,
    onlyShell: '. Only the shell can be started.',
    defaultTag: 'default',
    actions: {
      resume: 'Resume the recorded conversation',
      noRecordedId:
        'No conversation id was recorded for this session. Use "Continue the most recent" or "Pick a conversation".',
      continueLast: 'Continue the most recent conversation',
      continueLastHint: (agent: string) => `${agent}'s most recent conversation in this directory`,
      picker: 'Pick a conversation',
      pickerHint: (agent: string) => `${agent}'s own conversation picker`,
      new: 'Start a new conversation',
      newHint: (agent: string) => `A fresh ${agent} conversation`,
      none: 'Shell only',
      noneHint: (agent: string) => `Do not start ${agent}; you can start it yourself`,
    },
  },
};
