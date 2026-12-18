/** English messages: terminal (source catalog; fr/terminal.ts must have the same shape). */
export const terminal = {
  // stores/terminal-store.ts
  stopDidNotRun: 'The stop request did not run.',

  /** components/terminal/TerminalSearchOverlay.tsx */
  search: {
    invalidRegex: 'Invalid regex',
    noResults: 'No results',
    manyMatches: (n: number) => `${n}+ matches`,
    position: (index: number, count: number) => `${index} of ${count}`,
    label: 'Find in terminal',
    placeholder: 'Find',
    matchCase: 'Match case',
    regex: 'Use regular expression',
    previous: 'Previous match (Shift+Enter)',
    next: 'Next match (Enter)',
    close: 'Close (Esc)',
  },

  /** components/terminal/TerminalContextMenu.tsx */
  menu: {
    ariaLabel: 'Terminal actions',
    copy: 'Copy',
    paste: 'Paste',
    selectAll: 'Select all',
    clear: 'Clear',
    find: 'Find…',
    splitRight: 'Split right',
    splitDown: 'Split down',
    newTab: 'New tab',
    closePaneTitle: 'Detaches the view only: the session keeps running',
    closePane: 'Close pane',
  },

  /** components/terminal/TerminalView.tsx */
  copied: (n: number) => `Copied ${n} ${n === 1 ? 'character' : 'characters'}`,
  pathRevealed: 'Shown in Finder: not opened, it could run code',
  pathNotFound: 'File not found',
  pathFailed: "Couldn't open the file",
  scrollToBottom: 'Scroll to bottom',
  scrollToBottomTitle: 'Scroll to bottom (⌘↓)',
  bottom: 'Bottom',
};
