import { enPlural } from '../../plural';

/** English messages: onboarding (source catalog; fr/onboarding.ts must have the same shape). */
export const onboarding = {
  // lib/onboarding.ts
  checkFailed: (detail: string) => `The check could not run: ${detail}`,
  tmuxFound: (version: string) => `tmux ${version} found. Sessions are available.`,
  tmuxStillMissing: (reason: string) => `tmux is still not available: ${reason}`,
  importCounts: (projects: number, sessions: number) =>
    `${enPlural(projects, `${projects} project`, `${projects} projects`)} and ${enPlural(sessions, `${sessions} session`, `${sessions} sessions`)}`,
  importNotPossible: (detail: string) => `Import is not possible: ${detail}`,
  importFailed: (detail: string) => `Import failed: ${detail} Your current data was kept.`,
  importSuccess: (counts: string) => `Imported ${counts}. The development database was copied, not changed.`,

  // components/onboarding/TmuxMissingScreen.tsx
  tmuxMissing: {
    title: 'TermHub needs tmux',
    description:
      'Every TermHub session runs inside tmux, which keeps it alive when you close a tab or quit TermHub. tmux is not installed with TermHub: install it once, then check again. Your projects stay available in the sidebar meanwhile.',
    homebrewStep: 'Only if Homebrew is not installed: install Homebrew',
    homebrewHint:
      'Run in Terminal. It is the official command from brew.sh; it asks for your password and may install the Xcode Command Line Tools. Skip this step if ',
    homebrewHintAfter: ' already works.',
    tmuxStep: 'Install tmux',
    recheckStep: 'Check again',
    checking: 'Checking…',
    checkAgain: 'Check again',
    dismiss: 'Dismiss',
    linux: {
      step: 'Install tmux with your package manager',
      hint: 'Run the one that matches your distribution in a terminal:',
      debian: 'Debian, Ubuntu and derivatives',
      fedora: 'Fedora and derivatives',
      arch: 'Arch and derivatives',
    },
    wsl: {
      title: 'TermHub needs WSL and tmux',
      description:
        'On Windows, every TermHub session runs in tmux inside WSL (Windows Subsystem for Linux), which keeps it alive when you close a tab or quit TermHub. TermHub installs nothing by itself: run the commands below in a Windows terminal (PowerShell), then check again.',
      problems: {
        'wsl-missing': 'WSL is not installed',
        'no-distro': 'WSL has no Linux distribution',
        'distro-not-found': 'Ubuntu was not found in WSL',
        'distro-unavailable': 'The WSL distribution could not be started',
        'tmux-missing': 'tmux is missing in the WSL distribution',
      },
      commandsStep: 'Run these commands, in order',
      restartHint: 'Installing WSL may ask for a restart of Windows.',
      installButton: 'Install for me',
      installIntro: 'TermHub can do these steps for you. Nothing starts until you confirm.',
      installWillDo: [
        'Install WSL and Ubuntu from Microsoft (a few hundred MB). Windows asks for administrator approval and may need a restart.',
        'Prepare Ubuntu with a regular Linux user named after your Windows account.',
        'Install tmux in Ubuntu.',
      ],
      installConfirm: 'Confirm and install',
      installCancel: 'Cancel',
      installContinue: 'Continue installation',
      installRunning: 'Installing…',
      installSteps: { wsl: 'WSL', distro: 'Ubuntu', init: 'Prepare Ubuntu', tmux: 'tmux' },
      installNeedsRestart: 'Restart needed',
      installFailed: 'Installation stopped',
      installMessages: {
        restart: 'Windows must be restarted to finish enabling WSL. Restart Windows, reopen TermHub and click "Continue installation".',
        'step-wsl': 'WSL could not be installed (the administrator prompt was refused, virtualization is disabled, or the download failed). Nothing else was changed.',
        'step-distro': 'Ubuntu could not be installed (check your internet connection). Nothing else was changed.',
        'step-init': 'Ubuntu was downloaded but could not be initialized. Restart Windows and try again.',
        'step-tmux': 'tmux could not be installed in Ubuntu (check your internet connection).',
        unexpected: 'The installation stopped unexpectedly. Nothing else was changed.',
        unsupported: 'TermHub cannot install this configuration by itself. Use the commands shown instead.',
        'still-incomplete': 'The installation finished but the setup is still incomplete. Use the commands shown instead.',
      },
    },
  },

  // components/onboarding/CopyableCommand.tsx
  copy: {
    copied: 'Copied',
    copyCommand: 'Copy command',
    failed: 'Copy failed: select the command and press ⌘C.',
  },

  // components/onboarding/ImportDevDataDialog.tsx
  importDialog: {
    title: 'Import your projects and sessions from the development version?',
    doneDescription: 'Your projects and sessions are now in this app.',
    found: (counts: string) => `Found in the development version: ${counts}.`,
    reattachNote: 'tmux sessions that are still running re-attach; the others are listed as interrupted.',
    copiedNote: 'The development database is copied; it is not modified or moved.',
    nothingReplaced: 'This app has no project yet, so nothing here is replaced.',
    noRestart: 'Sessions still running in tmux re-attach after the import. No command or agent is started.',
    done: 'Done',
    close: 'Close',
    notNow: 'Not now',
    importing: 'Importing…',
    tryAgain: 'Try again',
    import: 'Import',
  },
};
