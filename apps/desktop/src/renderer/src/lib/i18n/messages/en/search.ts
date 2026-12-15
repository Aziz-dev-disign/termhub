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
      'settings-section': 'Settings',
      'agent-command': 'Agent command',
      skill: 'Skill',
    },
    source: {
      termhub: 'TermHub',
      tmux: 'tmux',
      'official-docs': 'Official documentation',
      'local-help': 'Local help',
      'local-file': 'Local file',
    },
    verification: {
      verified: 'Documented',
      unverified: 'Not verified',
      'version-unconfirmed': 'Version not confirmed',
      removed: 'Removed',
      'requires-newer': 'Needs a newer version',
      'not-applicable': 'Not applicable',
    },
    /** Category of a catalog entry, by its kind: `agent` is the agent name (Claude Code, Codex). */
    commandCategory: {
      'cli-command': (agent: string) => `${agent} CLI command`,
      'cli-option': (agent: string) => `${agent} option`,
      'slash-command': (agent: string) => `${agent} command`,
      skill: (agent: string) => `${agent} skill`,
      workflow: (agent: string) => `${agent} workflow`,
      'termhub-action': (agent: string) => `${agent} action`,
    },
    skillCategory: 'Skill',
    settingsCategory: 'Settings',
    localSkillDetail: (agent: string) => `Skill file on this Mac · ${agent}`,
    inSessionHint: 'Type it inside the agent session',
    sameNameAs: (other: string) => `Same name as ${other}`,
    sameNameLocalSkill: 'a local skill',
    sameNameCatalogEntry: (syntax: string) => `the catalog entry ${syntax}`,
    hiddenMore: (count: number) => `${count} more ${count === 1 ? 'result' : 'results'} hidden — refine the search`,
    loading: { commands: 'Loading agent commands…', skills: 'Loading skills…' },
    error: {
      commands: 'Agent commands could not be loaded. Showing the last data, if any.',
      skills: 'Skills could not be loaded. Showing the last data, if any.',
    },
    hints: { openSheet: 'open the sheet', copySyntax: 'copy the syntax', openSection: 'open section' },
    neverRuns: 'Selecting never runs a command',
    copyFailed: 'The syntax could not be copied.',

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
