/** English messages: updates (source catalog; fr/updates.ts must have the same shape). */
export const updates = {
  // lib/update-notice.ts
  error: {
    network: 'GitHub could not be reached. Check your connection; TermHub will try again later.',
    timeout: 'GitHub did not answer in time. TermHub will try again later.',
    invalidResponse: 'The answer from GitHub could not be read.',
    rateLimited: (status: string) =>
      `GitHub refused the request (HTTP ${status}, probably a rate limit). TermHub will try again later.`,
    http: (status: string) => `GitHub answered with an error (HTTP ${status}).`,
    failed: 'The update check failed.',
  },
  state: {
    unsupported: 'Update checks run only in the installed app (this is a development build).',
    disabled: 'Update checks are turned off. TermHub makes no request to GitHub.',
    idle: 'Not checked yet. TermHub checks shortly after launch, then once a day.',
    checking: 'Checking GitHub for a newer release…',
    upToDate: (current: string) => `TermHub ${current} is the latest version.`,
    available: (latest: string, current: string) => `TermHub ${latest} is available (you have ${current}).`,
    availableUnknown: 'A newer version is available.',
  },

  // components/updates/UpdateNotice.tsx
  pill: {
    title: (version: string) => `TermHub ${version} is available. Click for how to update.`,
    label: 'Update available: ',
  },
  notice: {
    title: (version: string) => `TermHub ${version} is available`,
    youHave: (current: string) => `You have ${current}`,
    released: (date: string) => ` · released ${date}`,
    noSelfUpdate: '. TermHub does not update itself: nothing is downloaded or installed until you run the update.',
    homebrew: 'Update with Homebrew (in your terminal)',
    installer: 'Download the new installer from the release page below and run it over the current version. Your projects and your running terminal sessions are kept.',
    dmg: 'Installed from the DMG? Download the new DMG from the release page below and replace the app. Your projects and running tmux sessions are kept.',
    whatsNew: "What's new: release page",
    later: 'Later',
    close: 'Close',
  },

  // components/updates/UpdatesSection.tsx
  section: {
    title: 'Updates',
    description:
      'TermHub asks GitHub once a day whether a newer release exists. It never downloads or installs anything by itself.',
    checking: 'Checking…',
    checkNow: 'Check now',
    checkForUpdates: 'Check for updates',
    switchLabel: 'Check GitHub for new TermHub releases',
    currentVersion: 'Current version',
    status: 'Status',
    howToUpdate: 'How to update',
    lastChecked: 'Last checked',
    notThisSession: 'Not during this session',
    loading: 'Loading update settings…',
  },
};
