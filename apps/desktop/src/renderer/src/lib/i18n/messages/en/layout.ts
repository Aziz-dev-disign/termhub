import { enPlural } from '../../plural';

/** English messages: layout (source catalog; fr/layout.ts must have the same shape). */
export const layout = {
  sidebar: {
    views: 'Views',
    home: 'Home',
    workspace: 'Workspace',
    changes: 'Changes',
    changesBadge: (n: number) => `${n} changed ${enPlural(n, 'file', 'files')} in the selected project`,
    agents: 'Agents',
    search: 'Search',
    settings: 'Settings',
    review: 'Review…',
  },
  engine: {
    engineUnavailable: 'Engine unavailable',
    tmuxUnavailable: 'tmux unavailable',
  },
  statusBar: {
    checkingTmux: 'Checking tmux…',
    engineTitle: (path: string, socket: string) => `${path} (socket ${socket})`,
    sessionsTitle: (count: number, live: number, unlinked: number) =>
      `${count} TermHub ${enPlural(count, 'session', 'sessions')}, ${live} live${
        unlinked > 0 ? `, ${unlinked} unlinked tmux ${enPlural(unlinked, 'session', 'sessions')}` : ''
      }`,
    sessionsWord: (count: number) => enPlural(count, 'session', 'sessions'),
    live: (live: number) => `${live} live`,
    interruptedTitle: (count: number) =>
      `${count} ${enPlural(count, 'session was', 'sessions were')} interrupted when the tmux server ended. Click to review.`,
    interrupted: (_count: number) => 'interrupted',
    databaseLoading: 'Database…',
    databaseReady: 'Database ready',
    databaseError: 'Database error',
  },
  errorBanner: {
    failed: (context: string) => `${context} failed`,
    dismiss: 'Dismiss error',
    context: {
      system: 'System',
      sessions: 'Listing sessions',
      create: 'Creating session',
      attach: 'Attaching',
      detach: 'Detaching',
      terminal: 'Terminal',
      stop: 'Stopping session',
      'session-info': 'Reading session details',
      session: 'Session action',
      projects: 'Projects',
      agents: 'Agents',
      updates: 'Update check',
      'terminal-art': 'Terminal Art',
      appearance: 'Terminal appearance',
      general: 'General settings',
      'ui-appearance': 'Application appearance',
      'workspace-preferences': 'Workspace settings',
      language: 'Language',
    // Every ErrorContext is required: ErrorBanner indexes this map with it (checked by TypeScript).
    },
  },
};
