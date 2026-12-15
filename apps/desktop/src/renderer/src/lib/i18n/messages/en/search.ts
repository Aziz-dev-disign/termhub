/** English messages: search (source catalog; fr/search.ts must have the same shape). */
export const search = {
  /**
   * Command palette actions (components/search/CommandPalette.tsx), by action id.
   * `keywords`: extra search words, separated by ", " (a string so that each
   * language may list a different number of words).
   */
  actions: {
    'new-session': { name: 'New session…', keywords: 'create, terminal, agent' },
    'new-project': { name: 'New project…', keywords: 'create, add, folder' },
    'new-tab': { name: 'New tab', keywords: 'workspace, open' },
    'split-right': { name: 'Split right', keywords: 'pane, side by side, vertical, columns' },
    'split-down': { name: 'Split down', keywords: 'pane, top and bottom, horizontal, rows' },
    'next-tab': { name: 'Next tab', keywords: 'switch, tabs' },
    'previous-tab': { name: 'Previous tab', keywords: 'switch, tabs' },
    find: { name: 'Find in terminal…', keywords: 'search, text' },
    'clear-terminal': { name: 'Clear terminal', keywords: 'erase, reset, screen' },
    'open-changes': { name: 'Open Changes', keywords: 'git, diff, files, modified, staged, review' },
    'open-skills': { name: 'Open Skills', keywords: 'agents, skills, commands, claude, codex, SKILL.md' },
    'open-commands': { name: 'Open Commands', keywords: 'agents, commands, slash, flags, options, cli, reference, claude, codex, termhub' },
    'inspect-session': { name: 'Inspect active session', keywords: 'inspector, session, tmux, agent, details, read-only, status' },
    settings: { name: 'Settings', keywords: 'preferences, options' },
    'keyboard-shortcuts': { name: 'Keyboard shortcuts', keywords: 'keys, help, settings' },
  } satisfies Record<string, { name: string; keywords: string }>,
  /** Extra search words of an unlinked tmux session (besides its name), separated by ", ". */
  unlinkedKeywords: 'unlinked, tmux',
  /** components/search/CommandPalette.tsx */
  palette: {
    kind: {
      session: 'Session',
      unlinked: 'Unlinked',
      project: 'Project',
      action: 'Action',
    },
    title: 'Search',
    inputLabel: 'Search projects, sessions and actions',
    placeholder: 'Search projects, sessions and actions…',
    results: 'Results',
    noResults: (query: string) => `No results for “${query}”.`,
    nothing: 'Nothing to search yet.',
    navigate: 'navigate',
    open: 'open',
    openTarget: (target: string) => `open ${target}`,
    clientAttached: 'Client attached',
    noClientAttached: 'No client attached',
    unlinkedDetail: 'Unlinked tmux session',
  },
};
