/** English messages: home (source catalog; fr/home.ts must have the same shape). */
export const home = {
  // components/home/HomeView.tsx
  label: 'Home',
  title: 'Home',
  loadFailed: (message: string) => `Projects could not be loaded: ${message}`,
  loading: 'Loading…',
  emptyTitle: 'No project yet',
  emptyDescription: 'Add a project folder from the sidebar to see it here.',
  /** Text after the count, in its own span (the count is rendered separately). */
  projectsSuffix: (_n: number) => ' projects',
  liveSessionsSuffix: (_n: number) => ' live sessions',
  toRecover: (n: number) => `${n} to recover`,
  activeSessions: (agent: string) => `Active ${agent} sessions`,
  noActiveClaude: 'No active Claude Code session.',

  // components/home/ProjectOverviewCard.tsx
  card: {
    noActivity: 'No activity yet',
    usage: {
      'not-claude-code': 'No Claude Code session',
      'no-external-session': 'Not started yet',
      'not-found': 'No usage recorded yet',
      error: 'Usage unavailable',
    } as Record<string, string>,
    usageUnavailable: 'Usage unavailable',
    noClaudeSession: 'No Claude Code session',
    tokens: (used: string, total: string) => `${used} / ${total} tokens`,
    live: (n: number) => `${n} live`,
    noActiveSession: 'No active session',
    toRecover: (n: number) => `${n} to recover`,
    errors: (n: number) => `${n} error`,
  },
};
