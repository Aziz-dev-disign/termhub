import type { projects as en } from '../en/projects';
import { frPlural } from '../../plural';

/** Messages français : projects (même forme que en/projects.ts, vérifiée par TypeScript). */
export const projects: typeof en = {
  iconLabels: {
    folder: 'Dossier',
    code: 'Code',
    terminal: 'Terminal',
    server: 'Serveur',
    database: 'Base de données',
    globe: 'Globe',
    smartphone: 'Smartphone',
    package: 'Paquet',
    box: 'Boîte',
    cpu: 'Processeur',
    cloud: 'Nuage',
    'flask-conical': 'Fiole',
    rocket: 'Fusée',
    'book-open': 'Livre',
    wrench: 'Clé',
    layers: 'Calques',
  },
  colorLabels: {
    '#9B80F5': 'Violet',
    '#55C58A': 'Vert',
    '#6CA0F0': 'Bleu',
    '#E5B567': 'Ambre',
    '#F06C6C': 'Rouge',
    '#F08CC0': 'Rose',
    '#5CC8C8': 'Turquoise',
    '#85858F': 'Gris',
  },

  // `detail` is the localized error message (errorMessage): in French it is
  // already a full sentence, so it is shown as is.
  errors: {
    pathInvalid: (detail: string) => detail,
    pathExistsDialog: 'Ce dossier est déjà enregistré comme projet dans TermHub.',
    pathExistsLocate: 'Ce dossier est déjà enregistré comme un autre projet.',
    databaseUnavailable: (detail: string) => detail,
  },

  list: {
    heading: 'Projets',
    newProject: 'Nouveau projet (⌘⇧N)',
    loading: 'Chargement…',
    addFolder: 'Ajouter un dossier de projet…',
    databaseUnavailableCreate: 'La base de données est indisponible : impossible de créer des sessions.',
    noMatch: (query: string) => `Aucun projet ne correspond à « ${query} ».`,
    favorites: 'Favoris',
    otherProjects: 'Autres projets',
    allProjects: 'Tous les projets',
    databaseUnavailable: 'Base de données indisponible',
    loadFailed: 'Impossible de charger les projets',
    databaseUnavailableDetail:
      "Les projets sont stockés dans la base de données locale, qui n'a pas pu être ouverte. Les terminaux fonctionnent toujours.",
    retry: 'Réessayer',
    dismiss: 'Ignorer',
  },

  item: {
    availabilityHint: {
      missing: 'Dossier introuvable',
      inaccessible: 'Dossier inaccessible',
    },
    collapse: (name: string) => `Replier ${name}`,
    expand: (name: string) => `Déplier ${name}`,
    hideSessions: 'Masquer les sessions',
    showSessions: 'Afficher les sessions',
    liveCount: (n: number) => `${n} active${n < 2 ? '' : 's'}`,
    newSessionIn: (name: string) => `Nouvelle session dans ${name}`,
    actionsFor: (name: string) => `Actions pour ${name}`,
    actions: 'Actions',
  },

  inline: {
    label: 'Sessions',
    loading: 'Chargement…',
    databaseUnavailable: 'Base de données indisponible.',
    empty: 'Aucune session.',
  },

  menu: {
    ariaLabel: (name: string) => `Actions de ${name}`,
    edit: 'Modifier…',
    appearance: 'Apparence du terminal…',
    removeFavorite: 'Retirer des favoris',
    addFavorite: 'Ajouter aux favoris',
    locate: 'Localiser le dossier…',
    remove: 'Retirer de TermHub…',
  },

  search: {
    label: 'Rechercher des projets',
    clear: 'Effacer la recherche',
    clearTitle: 'Effacer la recherche (Échap)',
  },

  view: {
    ariaLabel: (name: string) => `Projet ${name}`,
    emptyLabel: 'Projet',
    emptyTitle: 'Aucun projet sélectionné',
    emptyDescription: 'Choisissez un projet dans la barre latérale, ou ajoutez un dossier avec ⌘⇧N.',
  },

  header: {
    availability: {
      available: 'Dossier disponible',
      missing: 'Dossier manquant',
      inaccessible: 'Dossier inaccessible',
    },
    sessionCount: (n: number) => frPlural(n, `${n} session`, `${n} sessions`),
    liveSuffix: (n: number) => ` · ${n} active${n < 2 ? '' : 's'}`,
    edit: 'Modifier le projet',
    more: "Plus d'actions",
  },

  unavailable: {
    missingTitle: 'Le dossier du projet est introuvable',
    inaccessibleTitle: "Le dossier du projet n'est pas accessible",
    missingDetail:
      "Il a peut-être été déplacé, renommé, supprimé, ou se trouve sur un volume qui n'est pas monté. ",
    inaccessibleDetail:
      "Ce n'est pas un dossier lisible (autorisations, ou un fichier occupe désormais ce chemin). ",
    cannotStartIn: 'Les nouveaux terminaux ne peuvent pas démarrer dans ',
    locate: 'Localiser le dossier…',
    remove: 'Retirer de TermHub',
  },

  sessions: {
    loading: 'Chargement…',
    title: 'Sessions',
    description: 'Sessions de terminal de ce projet.',
    newSession: 'Nouvelle session',
    loadFailed: (message: string) => `Impossible de charger les sessions : ${message}`,
    retry: 'Réessayer',
    databaseUnavailable: 'La base de données est indisponible : impossible de lister les sessions enregistrées.',
    emptyTitle: 'Aucune session dans ce projet',
    emptyDescription:
      'Créez-en une avec « Nouvelle session » ou ⌘N. Elle continue de tourner quand vous quittez.',
    openTitle: (target: string, live: boolean) =>
      `Afficher cette session ${target}${live ? '' : " (elle n'est pas en cours)"}`,
    open: 'Ouvrir',
  },

  dialog: {
    createTitle: 'Nouveau projet',
    editTitle: 'Modifier le projet',
    createDescription: 'Nommez le projet et choisissez sa couleur et son icône.',
    editDescription: "Modifiez le nom, la couleur ou l'icône du projet.",
    untitled: 'Projet sans titre',
    name: 'Nom',
    color: 'Couleur',
    icon: 'Icône',
    create: 'Créer le projet',
    save: 'Enregistrer',
  },

  delete: {
    title: 'Retirer le projet de TermHub ?',
    description: "TermHub oublie ce projet. Rien n'est supprimé sur le disque.",
    folderBefore: 'Le dossier ',
    folderNeverDeleted: "n'est jamais supprimé",
    folderAfter: '. Vos fichiers restent exactement où ils sont.',
    processesKept: 'Les processus tmux en cours ne sont pas arrêtés.',
    hasPrefix: 'Ce projet a ',
    savedRecords: (n: number) =>
      frPlural(n, `${n} enregistrement de session`, `${n} enregistrements de session`),
    savedRecordsSuffix: '. Retirer le projet les supprime aussi.',
    liveSessions: (n: number) => frPlural(n, `${n} session active`, `${n} sessions actives`),
    liveSessionsSuffix: ". Arrêtez-les d'abord, puis retirez le projet.",
    alsoRemove: (n: number) =>
      `Supprimer aussi ${frPlural(n, `${n} enregistrement de session`, `${n} enregistrements de session`)}`,
    confirm: 'Retirer de TermHub',
  },
};
