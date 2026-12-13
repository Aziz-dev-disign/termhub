/**
 * Settings lot 6 — English source of the texts built in Main: native menu,
 * native dialogs. `fr.ts` is typed `typeof en`, so both have the same keys.
 * Product / agent names (TermHub, tmux) are never translated; the app name is
 * passed in rather than hard-coded where a function takes it.
 */
export const en = {
  menu: {
    about: (app: string) => `About ${app}`,
    settings: 'Settings…',
    hide: (app: string) => `Hide ${app}`,
    hideOthers: 'Hide Others',
    showAll: 'Show All',
    quit: (app: string) => `Quit ${app}`,
    file: 'File',
    newSession: 'New Session…',
    newProject: 'New Project…',
    newTab: 'New Tab',
    closePane: 'Close Pane',
    closeWindow: 'Close Window',
    edit: 'Edit',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    pasteAndMatchStyle: 'Paste and Match Style',
    delete: 'Delete',
    selectAll: 'Select All',
    find: 'Find…',
    clearTerminal: 'Clear Terminal',
    view: 'View',
    commandPalette: 'Command Palette…',
    changes: 'Changes',
    skills: 'Skills',
    splitRight: 'Split Right',
    splitDown: 'Split Down',
    nextTab: 'Next Tab',
    previousTab: 'Previous Tab',
    moveFocus: 'Move Focus',
    paneLeft: 'Pane on the Left',
    paneRight: 'Pane on the Right',
    paneAbove: 'Pane Above',
    paneBelow: 'Pane Below',
    reload: 'Reload',
    toggleDevTools: 'Toggle Developer Tools',
    toggleFullScreen: 'Toggle Full Screen',
    window: 'Window',
    minimize: 'Minimize',
    zoom: 'Zoom',
    bringAllToFront: 'Bring All to Front',
    help: 'Help',
    keyboardShortcuts: 'Keyboard Shortcuts',
  },
  quitConfirmation: {
    quit: 'Quit',
    cancel: 'Cancel',
    message: 'Quit TermHub?',
    detail:
      'Terminal views are detached. Your tmux sessions keep running and are reattached the next time you open TermHub.',
    dontAskAgain: "Don't ask again",
  },
  rendererRecovery: {
    reload: 'Reload',
    quit: 'Quit',
    message: 'TermHub’s window stopped unexpectedly several times.',
    detail:
      'Your terminal sessions are still running in tmux. Reload the window to reattach them, or quit TermHub (sessions keep running).',
  },
  pickDirectory: {
    title: 'Choose a folder',
    button: 'Choose',
  },
  exportTheme: {
    title: 'Export terminal theme',
  },
  startup: {
    failedTitle: 'TermHub failed to start',
    failedDetail: 'An unexpected error occurred during startup.',
    configErrorTitle: 'TermHub configuration error',
  },
};

export type MainMessages = typeof en;
