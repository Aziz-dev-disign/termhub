/** English messages: shortcuts (source catalog; fr/shortcuts.ts must have the same shape). */
export const shortcuts = {
  groups: {
    workspace: 'Workspace',
    tabs: 'Tabs & panes',
    terminal: 'Terminal',
    application: 'Application',
  },
  /** Key names that are words (symbols such as ⌘ or ↑ and PageUp / PageDown are shown as is). */
  keyNames: {
    Click: 'Click',
    Esc: 'Esc',
  },
  /** One label per entry of SHORTCUT_CATALOG (lib/shortcut-catalog.ts), by id. */
  labels: {
    palette: 'Search projects, sessions and commands',
    'new-session': 'New session',
    'new-project': 'New project',
    'open-changes': 'Open Changes',
    'changes-search': 'Search the changed files',
    settings: 'Open Settings',
    'leave-settings': 'Leave Settings',
    'open-in-pane': 'Open a session the other way',
    'new-tab': 'New tab',
    'nth-tab': 'Go to tab 1…9',
    'previous-tab': 'Previous tab',
    'next-tab': 'Next tab',
    'split-row': 'Split the pane side by side',
    'split-column': 'Split the pane top and bottom',
    'focus-pane': 'Focus the neighbouring pane',
    'close-pane': 'Close the pane',
    find: 'Find in the terminal',
    'find-next': 'Next / previous match',
    copy: 'Copy the selection',
    paste: 'Paste',
    'select-all': 'Select the whole terminal buffer',
    clear: 'Clear the terminal view',
    'scroll-page': 'Scroll one page',
    'scroll-edge': 'Scroll to the top / bottom',
    quit: 'Quit TermHub',
    'close-window': 'Close the window',
    hide: 'Hide TermHub',
    minimize: 'Minimize the window',
    fullscreen: 'Toggle full screen',
  },
  /** Short precision shown under some labels, by entry id. */
  notes: {
    'open-changes': 'Read-only list of the changed files and their diffs. Also in View › Changes and the sidebar.',
    'changes-search': 'In the Changes view (in the Workspace, ⌘F searches the focused terminal).',
    'leave-settings': 'Ignored while a dialog is open or a text field has focus.',
    'open-in-pane':
      'A plain click (sidebar, project view, search palette) follows Settings › Workspace & Sessions › Open sessions in (new tab or current pane); ⌥-click (⌥↵ in the search palette) uses the other one.',
    'new-tab': 'Also in File › New Tab, the tab bar (+) and the terminal right-click menu.',
    'nth-tab': 'Without tabs: the nth session of the sidebar.',
    'split-row': 'Also in View › Split Right, the tab bar and the terminal right-click menu.',
    'split-column': 'Also in View › Split Down, the tab bar and the terminal right-click menu.',
    'close-pane':
      'Detaches the view only: the tmux session keeps running. Also in File › Close Pane and the terminal right-click menu.',
    clear: 'Local view only: the tmux history is untouched.',
    quit: 'Terminal views are detached; tmux sessions keep running.',
    'close-window': 'TermHub stays active; sessions keep running.',
  },
  section: {
    search: 'Search shortcuts',
    searchPlaceholder: 'Search shortcuts…',
    noMatch: (query: string) => `No shortcut matches “${query}”.`,
    notCustomizable: 'Shortcuts cannot be customized yet.',
  },
};
