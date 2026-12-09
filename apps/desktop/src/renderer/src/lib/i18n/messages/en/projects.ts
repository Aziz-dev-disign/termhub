import type { Project } from '@termhub/shared';
import type { ProjectColor, ProjectIcon } from '@termhub/shared/constants';

import { enPlural } from '../../plural';

/** English messages: projects (source catalog; fr/projects.ts must have the same shape). */
export const projects = {
  /** Accessible names of the icon / color pickers (lib/project-appearance.ts). */
  iconLabels: {
    folder: 'Folder',
    code: 'Code',
    terminal: 'Terminal',
    server: 'Server',
    database: 'Database',
    globe: 'Globe',
    smartphone: 'Smartphone',
    package: 'Package',
    box: 'Box',
    cpu: 'CPU',
    cloud: 'Cloud',
    'flask-conical': 'Flask',
    rocket: 'Rocket',
    'book-open': 'Book',
    wrench: 'Wrench',
    layers: 'Layers',
  } satisfies Record<ProjectIcon, string>,
  colorLabels: {
    '#9B80F5': 'Violet',
    '#55C58A': 'Green',
    '#6CA0F0': 'Blue',
    '#E5B567': 'Amber',
    '#F06C6C': 'Red',
    '#F08CC0': 'Pink',
    '#5CC8C8': 'Teal',
    '#85858F': 'Gray',
  } satisfies Record<ProjectColor, string>,

  /** Shared wording of project errors (ProjectDialog, ProjectUnavailableBanner). */
  errors: {
    pathInvalid: (detail: string) => `This folder cannot be used: ${detail}`,
    pathExistsDialog: 'This folder is already registered as a project in TermHub.',
    pathExistsLocate: 'That folder is already registered as another project.',
    databaseUnavailable: (detail: string) => `The local database is unavailable: ${detail}`,
  },

  list: {
    heading: 'Projects',
    newProject: 'New project (⌘⇧N)',
    loading: 'Loading…',
    addFolder: 'Add a project folder…',
    databaseUnavailableCreate: 'The database is unavailable: sessions cannot be created.',
    noMatch: (query: string) => `No projects match “${query}”.`,
    favorites: 'Favorites',
    otherProjects: 'Other projects',
    allProjects: 'All projects',
    databaseUnavailable: 'Database unavailable',
    loadFailed: 'Projects could not be loaded',
    databaseUnavailableDetail:
      'Projects are stored in the local database, which could not be opened. Terminals still work.',
    retry: 'Retry',
    dismiss: 'Dismiss',
  },

  item: {
    availabilityHint: {
      missing: 'Folder not found',
      inaccessible: 'Folder not accessible',
    } satisfies Record<Exclude<Project['availability'], 'available'>, string>,
    collapse: (name: string) => `Collapse ${name}`,
    expand: (name: string) => `Expand ${name}`,
    hideSessions: 'Hide sessions',
    showSessions: 'Show sessions',
    liveCount: (n: number) => `${n} live`,
    newSessionIn: (name: string) => `New session in ${name}`,
    actionsFor: (name: string) => `Actions for ${name}`,
    actions: 'Actions',
  },

  inline: {
    label: 'Sessions',
    loading: 'Loading…',
    databaseUnavailable: 'Database unavailable.',
    empty: 'No sessions yet.',
  },

  menu: {
    ariaLabel: (name: string) => `${name} actions`,
    edit: 'Edit…',
    appearance: 'Terminal appearance…',
    removeFavorite: 'Remove from favorites',
    addFavorite: 'Add to favorites',
    locate: 'Locate folder…',
    remove: 'Remove from TermHub…',
  },

  search: {
    label: 'Search projects',
    clear: 'Clear search',
    clearTitle: 'Clear search (Esc)',
  },

  view: {
    ariaLabel: (name: string) => `Project ${name}`,
    emptyLabel: 'Project',
    emptyTitle: 'No project selected',
    emptyDescription: 'Pick a project in the sidebar, or add a folder with ⌘⇧N.',
  },

  header: {
    availability: {
      available: 'Folder available',
      missing: 'Folder missing',
      inaccessible: 'Folder inaccessible',
    } satisfies Record<Project['availability'], string>,
    sessionCount: (n: number) => enPlural(n, `${n} session`, `${n} sessions`),
    liveSuffix: (n: number) => ` · ${n} live`,
    edit: 'Edit project',
    more: 'More actions',
  },

  unavailable: {
    missingTitle: 'The project folder cannot be found',
    inaccessibleTitle: 'The project folder is not accessible',
    missingDetail: 'It may have been moved, renamed, deleted, or be on a volume that is not mounted. ',
    inaccessibleDetail: 'It is not a readable directory (permissions, or a file now sits at this path). ',
    cannotStartIn: 'New terminals cannot start in ',
    locate: 'Locate folder…',
    remove: 'Remove from TermHub',
  },

  sessions: {
    loading: 'Loading…',
    title: 'Sessions',
    description: 'Terminal sessions of this project.',
    newSession: 'New session',
    loadFailed: (message: string) => `Sessions could not be loaded: ${message}`,
    retry: 'Retry',
    databaseUnavailable: 'The database is unavailable: saved sessions cannot be listed.',
    emptyTitle: 'No sessions in this project yet',
    emptyDescription: 'Create one with “New session” or ⌘N. It keeps running when you quit.',
    openTitle: (target: string, live: boolean) => `Show this session ${target}${live ? '' : ' (it is not running)'}`,
    open: 'Open',
  },

  dialog: {
    createTitle: 'New project',
    editTitle: 'Edit project',
    createDescription: 'Name the project and choose its color and icon.',
    editDescription: 'Change the project name, color or icon.',
    untitled: 'Untitled project',
    name: 'Name',
    color: 'Color',
    icon: 'Icon',
    create: 'Create project',
    save: 'Save',
  },

  delete: {
    title: 'Remove project from TermHub?',
    description: 'TermHub forgets this project. Nothing is deleted on disk.',
    folderBefore: 'The folder ',
    folderNeverDeleted: 'is never deleted',
    folderAfter: '. Your files stay exactly where they are.',
    processesKept: 'Running tmux processes are not stopped.',
    hasPrefix: 'This project has ',
    savedRecords: (n: number) => enPlural(n, `${n} saved session record`, `${n} saved session records`),
    savedRecordsSuffix: '. Removing the project also removes them.',
    liveSessions: (n: number) => enPlural(n, `${n} live session`, `${n} live sessions`),
    liveSessionsSuffix: '. Stop them first, then remove the project.',
    alsoRemove: (n: number) =>
      `Also remove ${enPlural(n, `${n} saved session record`, `${n} saved session records`)}`,
    confirm: 'Remove from TermHub',
  },
};
