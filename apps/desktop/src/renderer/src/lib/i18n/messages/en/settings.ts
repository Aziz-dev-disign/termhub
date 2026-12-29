import { enPlural } from '../../plural';

/** English messages: settings (source catalog; fr/settings.ts must have the same shape). */
export const settings = {
  panel: {
    title: 'Settings',
    close: 'Close settings (Esc)',
    nav: 'Settings sections',
    /** Footer of the section list: "⌘, opens · Esc closes". */
    opens: 'opens',
    closes: 'closes',
  },

  /** lib/settings-sections.ts */
  sections: {
    general: { label: 'General', description: 'Global application behavior.' },
    appearance: { label: 'Appearance', description: 'Visual customization of TermHub and its terminals.' },
    terminal: { label: 'Terminal', description: 'How terminals behave.' },
    agents: { label: 'Agents & CLI', description: 'Command-line agents TermHub can start.' },
    workspace: { label: 'Workspace & Sessions', description: 'Tabs, splits and session behavior.' },
    shortcuts: { label: 'Shortcuts', description: 'Keyboard shortcuts available in TermHub.' },
    diagnostics: { label: 'Diagnostics', description: 'Technical information about TermHub and its dependencies.' },
  },

  /** Shared bits of the Settings panels. */
  common: {
    /** "<What> is unavailable (CODE): <message> <consequence>" */
    usesDefaults: 'TermHub uses the defaults.',
    terminalsUseDefaults: 'Terminals use the defaults.',
    cancel: 'Cancel',
    close: 'Close',
    apply: 'Apply',
    refresh: 'Refresh',
    retry: 'Retry',
    preview: 'Preview',
    dark: 'Dark',
    light: 'Light',
    system: 'System',
  },

  /** Settings > General > Language (Settings lot 6). */
  language: {
    title: 'Language',
    description: 'Language of the TermHub interface. Terminal output, commands and names are never translated.',
    label: 'Language',
    /** "System (Français)": the native name of the language macOS resolves to. */
    system: (nativeName: string) => `System (${nativeName})`,
    hintSystem: 'Follows the macOS preferred languages; English when none is supported. Changes apply at once.',
    hintExplicit: 'Changes apply at once, without restarting TermHub.',
    unavailable: 'The language setting is unavailable',
  },

  /** Settings > General > Startup and Confirmations (Settings lot 3). */
  general: {
    unavailable: 'General settings are unavailable',
    startupTitle: 'Startup',
    startupDescription: 'What happens when you log in and when TermHub starts.',
    launchAtLogin: 'Launch at login',
    launchAtLoginSwitch: 'Launch TermHub at login',
    openLoginItems: 'Open Login Items settings',
    restoreWorkspace: 'Restore workspace',
    restoreWorkspaceHint:
      'On: the last tabs, splits and selected project come back at startup. Off: TermHub starts on an empty workspace. Either way, sessions are checked against tmux and lost ones are listed.',
    restoreWorkspaceSwitch: 'Restore workspace on startup',
    confirmationsTitle: 'Confirmations',
    confirmationsDescription: 'Dialogs shown before an action you might regret.',
    quitting: 'Quitting',
    quittingHint: 'Only for ⌘Q or TermHub › Quit TermHub. Closing the window never asks. Quitting never stops your sessions.',
    confirmQuit: 'Confirm before quitting',
    deletingSessions: 'Deleting sessions',
    deletingSessionsHint:
      'Only for sessions that are already stopped: TermHub forgets their metadata. A running session must be stopped first, and stopping is always confirmed.',
    confirmSessionDeletion: 'Confirm before deleting sessions',
    deletingProjects: 'Deleting projects',
    alwaysConfirmed: 'Always confirmed',
    /** lib/general-settings.ts describeLoginItem */
    loginItem: {
      reading: 'Reading the login item…',
      development: 'Available in the installed app (not in a development build).',
      unsupported: 'Not supported on this version of macOS.',
      requiresApproval: 'macOS needs your approval: allow TermHub in System Settings › General › Login Items.',
      enabled: 'TermHub opens when you log in to your Mac.',
      disabled: 'TermHub does not open when you log in.',
    },
    /** lib/general-settings.ts describeStartup */
    startupBehavior: {
      restore: 'The last workspace is restored; sessions lost after a restart are listed for an explicit restart',
      empty:
        'Starts on an empty workspace (Settings › General); sessions are still checked against tmux and lost ones are listed for an explicit restart',
    },
  },

  /** components/settings/WslDistroSettings.tsx (Windows only) */
  wslDistro: {
    title: 'WSL distribution',
    description: 'Your terminals run in tmux inside this Linux distribution.',
    label: 'Distribution',
    automatic: 'Automatic (Ubuntu, otherwise the default one)',
    version: (v: 1 | 2 | null) => (v === null ? '' : ` — WSL ${v}`),
    defaultTag: ' (default)',
    hint: 'The change applies the next time you start TermHub. Sessions that are running keep running in their current distribution; nothing is moved, stopped or installed.',
    locked: 'TERMHUB_WSL_DISTRO is set on this computer and takes precedence over this choice.',
    inUse: (name: string) => `In use now: ${name}.`,
    restart: 'Restart TermHub to use this choice.',
    none: 'No WSL distribution was found. Install one from the setup screen.',
    unavailable: 'The WSL distributions could not be read',
  },

  /** components/settings/CurrentBehavior.tsx */
  currentBehavior: {
    windowTitle: 'Window and quitting',
    windowDescription: 'Closing the window and quitting TermHub are different actions.',
    closeWindow: 'Close the window',
    closeWindowText: '⇧⌘W or the red button: TermHub stays active and every session keeps running.',
    quit: 'Quit TermHub',
    quitText:
      '⌘Q: terminal views are detached, tmux sessions keep running and are re-attached at the next launch. Asks first unless turned off in Confirmations.',
    stopProcess: 'Stop a process',
    stopProcessText: 'Only from a session’s menu, always with a confirmation.',
    title: 'Current behavior',
    terminalDescription: 'These terminal behaviors are not configurable.',
    droppedFiles: 'Dropped files',
    droppedFilesText: 'Their quoted path is inserted, never run',
    clear: 'Clear (⇧⌘K)',
    clearText: 'Clears the terminal view only; the tmux session history is kept',
    fontColorsCursor: 'Font, colors, cursor',
    fontColorsCursorText: 'Settings › Appearance › Terminal appearance',
    workspaceDescription: 'These workspace behaviors are not configurable.',
    closingPane: 'Closing a pane or tab',
    closingPaneText: 'Detaches the view only: the tmux session keeps running',
    startup: 'Startup',
  },

  /** Settings > Workspace & Sessions (Settings lot 5). */
  workspace: {
    unavailable: 'Workspace settings are unavailable',
    title: 'Sessions and tabs',
    description: 'How sessions open and how many tabs stay attached.',
    openSessionsIn: 'Open sessions in',
    newTab: 'New tab',
    currentPane: 'Current pane',
    /** The other target, inside openInHint. */
    otherCurrentPane: 'the current pane',
    otherNewTab: 'a new tab',
    openInHint: (other: string) =>
      `A click on a session (sidebar, search) opens it here; ⌥-click opens it in ${other}. With an empty pane or the tab limit reached, the current pane is used. An already shown session is focused, never duplicated.`,
    liveTabs: 'Live tabs',
    liveTabsHint:
      'The most recently shown tabs keep their terminal attached, so switching to them is instant. Fewer live tabs use less memory; older tabs are detached (their tmux sessions keep running) and re-attach, with a short loader, when shown.',
    defaultAgent: 'Default agent',
    defaultAgentHint: 'Preselected in the New session dialog. You can still pick another one there.',
    defaultAgentControl: 'Default agent for new sessions',
  },

  /** Settings > Terminal > Behavior (Settings lot 2). */
  behavior: {
    title: 'Behavior',
    description: 'Applies to every terminal.',
    unavailable: 'Terminal settings are unavailable',
    scrollback: 'Scrollback',
    scrollbackHint:
      'Lines kept by the terminal view. Applies to terminals opened afterwards; the tmux session history is not affected.',
    lines: (count: string) => `${count} lines`,
    scrollSensitivity: 'Scroll sensitivity',
    scrollSensitivityHint: 'Lines scrolled per mouse wheel or trackpad step, relative to the default.',
    smoothScrolling: 'Smooth scrolling',
    smoothScrollingHint: 'Animates scrolling with the mouse wheel or trackpad.',
    copyOnSelection: 'Copy on selection',
    copyOnSelectionHint: 'Selecting text with the mouse copies it to the clipboard.',
    optionAsMeta: 'Option as Meta',
    optionAsMetaHint:
      'On: Option sends Meta (Esc prefix), as in most terminals. Off: Option types special characters (é, ©, …).',
  },

  /** Settings > Agents & CLI. */
  agents: {
    title: 'Agents',
    description:
      'CLI agents found in your login shell PATH. TermHub never installs or signs in to an agent. Turning an agent off only hides it from new sessions: existing ones keep working.',
    detecting: 'Detecting…',
    detectingAgents: 'Detecting agents…',
    docsError: 'Could not open the install guide:',
    enabledSwitch: (agent: string) => `${agent}: enabled for new sessions`,
    enabledAlways: 'Enabled for new sessions (always)',
    enabled: 'Enabled for new sessions',
    disabled: 'Disabled for new sessions; existing sessions are not affected',
    docsTitle: (agent: string) => `Open the official ${agent} documentation in your browser`,
    docs: 'Docs',
    installGuide: 'Install guide',
  },

  /** Settings > Diagnostics. */
  diagnostics: {
    unavailable: 'System information unavailable',
    loading: 'Loading system information…',
    /** "Agent detection (path, version, availability) is in <Agents & CLI>." */
    agentsLinkBefore: 'Agent detection (path, version, availability) is in',
    agentsLinkAfter: '.',
    applicationTitle: 'Application',
    applicationDescription: 'Build and runtime of this TermHub window.',
    version: 'TermHub version',
    platform: 'Platform',
    engineTitle: 'Terminal engine',
    engineDescription: 'tmux keeps sessions alive when views detach or TermHub quits.',
    available: 'Available',
    unavailableBadge: 'Unavailable',
    tmuxVersion: 'tmux version',
    executable: 'Executable',
    reason: 'Reason',
    socket: 'Socket',
    databaseTitle: 'Database',
    databaseDescription: 'Local SQLite metadata store.',
    ready: 'Ready',
    error: 'Error',
    file: 'File',
    sqliteVersion: 'SQLite version',
    appliedMigrations: 'Applied migrations',
    latestMigration: 'Latest migration',
    none: 'None',
  },

  /** Settings > Appearance > Terminal Art. */
  terminalArt: {
    description:
      'A discreet ASCII-art background shown only on the idle workspace screen — never behind an active session.',
    toggle: 'Terminal Art',
    gallery: 'Default gallery',
    /** Names of the default gallery entries, by id (unknown ids keep their own name). */
    galleryNames: {
      'default-diamond': 'Diamond',
      'default-waves': 'Waves',
    },
    imported: 'Imported images',
    noImage: 'No image imported yet.',
    deleteImage: 'Delete image',
    off: 'Terminal Art is off.',
    pickImage: 'Pick an image below.',
    renderError: 'Could not render this image.',
    noPreview: 'No preview available.',
    importing: 'Importing…',
    import: 'Import image…',
    formats: 'PNG, JPG or WebP',
  },

  /** Settings > Appearance > Application (Settings lot 4). */
  appAppearance: {
    title: 'Application',
    description: 'Theme, accent, text size and animations of the TermHub interface. Changes apply at once.',
    unavailable: 'Application appearance is unavailable',
    usesLastKnown: 'TermHub uses the last known appearance.',
    theme: 'Theme',
    themeControl: 'Application theme',
    followsMacos: (current: string) => `Follows macOS — currently ${current}.`,
    themeHint: 'Terminal colors are not affected: each terminal keeps its terminal theme (below).',
    accent: 'Accent color',
    accentHint: 'Buttons, selection, focus rings and active items.',
    /** Names of the accent presets, by id (unknown ids keep their own name). */
    accentNames: {
      violet: 'Violet',
      blue: 'Blue',
      teal: 'Teal',
      green: 'Green',
      amber: 'Amber',
      orange: 'Orange',
      pink: 'Pink',
    },
    customPicker: 'Custom accent color picker',
    custom: 'Custom',
    customHex: 'Custom accent HEX value',
    hexError: 'Enter a color as #RRGGBB, for example #9B80F5.',
    /** "Shown as <#HEX> on the <dark> theme so text and indicators stay readable." */
    adjustedBefore: 'Shown as',
    adjustedAfter: (theme: string) => `on the ${theme} theme so text and indicators stay readable.`,
    resolvedTheme: { dark: 'dark', light: 'light' },
    textSize: 'Interface text size',
    textSizeHint: 'Sidebar, tabs, dialogs and settings. Terminal font size is set below.',
    sizes: { small: 'Small', default: 'Default', large: 'Large', larger: 'Larger' },
    animations: 'Animations',
    animationsHint:
      'System follows macOS Reduce motion. Off removes interface transitions; the terminal cursor blink is a terminal setting.',
    animationsControl: 'Interface animations',
    motionOn: 'On',
    motionOff: 'Off',
  },

  /** Settings > Appearance > Terminal appearance (Settings lot 2). */
  terminalAppearance: {
    title: 'Terminal appearance',
    description:
      'Theme, font and cursor of the terminals. Changes apply live: processes, tmux sessions and scrollback are not affected.',
    unavailable: 'Appearance settings are unavailable',
    usesDefault: 'Terminals use the default appearance.',
    scope: 'Scope',
    scopeControl: 'Appearance scope',
    scopeHintGlobal: 'The default for every terminal. Projects and sessions can override any property.',
    scopeHintProject: 'Overrides for the sessions of this project. Other properties are inherited from Global.',
    scopeHintSession: 'Overrides for this session only. Other properties are inherited from its project, then Global.',
    /** Scope names: option, inheritance source ("Inherited from Project: …"). */
    scopeNames: { global: 'Global', project: 'Project', session: 'Session' },
    projects: 'Projects',
    sessions: 'Sessions',
    resetAll: 'Reset all overrides',
    inherited: (from: string, value: string) => `Inherited from ${from}: ${value}`,
    overridden: {
      global: 'Overridden in this global',
      project: 'Overridden in this project',
      session: 'Overridden in this session',
    },
    useInherited: (from: string, value: string) => `Use inherited (${from}: ${value})`,
    theme: 'Theme',
    import: 'Import…',
    themeControl: 'Terminal theme',
    builtin: 'Built-in',
    custom: 'Custom',
    builtinHint: 'Built-in themes cannot be changed: duplicate one to customize it.',
    font: 'Font',
    bundled: (family: string) => `${family} (bundled)`,
    customFont: (family: string) => `${family} (custom)`,
    otherFont: 'Other font…',
    fontNotDetected: (family: string, fallback: string) => `“${family}” is not detected — falls back to ${fallback}.`,
    fontSize: 'Font size',
    px: (value: number) => `${value} px`,
    fontWeight: 'Font weight',
    weights: { normal: 'Normal', medium: 'Medium', bold: 'Bold' },
    lineHeight: 'Line height',
    letterSpacing: 'Letter spacing',
    cursor: 'Cursor',
    cursorControl: 'Cursor style',
    cursorStyles: { block: 'Block', underline: 'Underline', bar: 'Bar' },
    cursorBlinking: 'Cursor blinking',
    blinking: 'Blinking',
    steady: 'Steady',
    fileUnreadable: 'The file could not be read.',
    exported: (theme: string, fileName: string) => `“${theme}” exported to ${fileName}.`,
    themeActions: (theme: string) => `${theme} actions`,
    duplicate: 'Duplicate…',
    edit: 'Edit…',
    export: 'Export…',
    delete: 'Delete…',
    fontName: 'Font name',
    fontNamePlaceholder: 'Font name, e.g. Fira Code',
    /** lib/font-detection.ts validateFontName */
    fontNameInvalid: 'Use a font name only: letters, digits, spaces and . _ + - (64 characters at most).',
    resetTitle: {
      global: 'Reset all overrides of this global?',
      project: 'Reset all overrides of this project?',
      session: 'Reset all overrides of this session?',
    },
    resetCount: (count: number) =>
      enPlural(count, `${count} property returns to the inherited value`, `${count} properties return to the inherited value`),
    resetSourceSession: ' (project, then Global)',
    resetSourceProject: ' (Global)',
    resetKeepRunning: '. Terminals keep running.',
    resetConfirm: 'Reset overrides',
  },

  /** components/settings/appearance/ThemeDialogs.tsx */
  themeDialogs: {
    usedByGlobal: 'the global appearance',
    usedByProjects: (count: number) => enPlural(count, `${count} project`, `${count} projects`),
    usedBySessions: (count: number) => enPlural(count, `${count} session`, `${count} sessions`),
    usedBy: (parts: string) => `Used by ${parts}.`,
    unused: 'This theme is not used anywhere.',
    deleteTitle: (theme: string) => `Delete “${theme}”?`,
    deleteDescription:
      'Every use of this theme moves to the replacement below. Terminals keep running; only their colors change.',
    replacement: 'Replacement theme',
    deleteConfirm: 'Delete theme',
    importTitle: (theme: string) => `Import “${theme}”`,
    cannotImport: 'This theme file cannot be imported',
    renamed: (from: string, to: string) =>
      `A theme with the id “${from}” already exists: this one is imported as “${to}”. Nothing is overwritten.`,
    importConfirm: 'Import theme',
  },

  /** components/settings/appearance/ThemeEditorDialog.tsx */
  themeEditor: {
    editTitle: (theme: string) => `Edit “${theme}”`,
    newTitle: 'New custom theme',
    editDescription: 'Changes apply to every terminal using this theme once saved.',
    newDescription: 'A copy: the original theme is not changed.',
    name: 'Name',
    type: 'Type',
    colors: {
      background: 'Background',
      foreground: 'Foreground',
      cursor: 'Cursor',
      cursorAccent: 'Cursor accent',
      selectionBackground: 'Selection',
    },
    ansiNames: ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'],
    bright: (name: string) => `Bright ${name.toLowerCase()}`,
    color: (index: number) => `Color ${index}`,
    colorPicker: (label: string) => `${label} color picker`,
    hexValue: (label: string) => `${label} HEX value`,
    ansiColors: 'ANSI colors',
    nameInvalid: 'Name: enter 1 to 64 characters.',
    colorInvalid: (label: string) => `${label}: expected #RRGGBB or #RRGGBBAA.`,
    restore: 'Restore original',
    saving: 'Saving…',
    save: 'Save theme',
  },

  /** lib/theme-utils.ts parseThemeFile */
  themeFile: {
    tooLarge: (bytes: number, max: number) => `The file is too large (${bytes} bytes; at most ${max} bytes).`,
    notJson: 'The file is not valid JSON.',
    /** Where a schema problem is, when it is the whole file. */
    file: 'file',
    more: (count: number) => `…and ${count} more problems.`,
  },
};
