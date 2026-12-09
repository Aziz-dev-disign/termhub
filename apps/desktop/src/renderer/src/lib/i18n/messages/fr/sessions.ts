import type { sessions as en } from '../en/sessions';

/** Messages français : sessions (même forme que en/sessions.ts, vérifiée par TypeScript). */
export const sessions: typeof en = {
  status: {
    running: {
      label: 'En cours',
      short: 'En cours',
      description: 'La session tmux existe et une vue terminal y est attachée.',
    },
    detached: {
      label: 'Détachée',
      short: 'Détachée',
      description: 'La session tmux tourne sans vue terminal attachée.',
    },
    process_exited: {
      label: 'Processus terminé',
      short: 'Terminée',
      description: "Le processus s'est terminé. La session tmux n'existe plus.",
    },
    recovery_required: {
      label: 'Récupération requise',
      short: 'Perdue',
      description:
        'Perdue avec son serveur tmux (redémarrage du Mac ou serveur tmux arrêté). Elle peut être redémarrée, pas restaurée.',
    },
    error: {
      label: 'Erreur',
      short: 'Erreur',
      description: 'La dernière opération sur cette session a échoué.',
    },
  },

  validation: {
    enterName: 'Saisissez un nom.',
    atMost: (n: number) => `${n} caractères au maximum.`,
    controlChars:
      'Une seule ligne de commande : les caractères de contrôle (retour à la ligne, tabulation, échappement) sont interdits.',
    enterCommand: 'Saisissez une commande, ou choisissez « Shell seul ».',
  },

  fields: {
    name: 'Nom',
    project: 'Projet',
  },

  // `detail` is already the localized message of the error code (errorMessage):
  // in French it is a full sentence, so it is shown as is (no English-style prefix).
  errors: {
    workingDirectoryInvalid: (detail: string) => detail,
    sessionIsLive: "Cette session tourne encore dans tmux. Arrêtez-la d'abord.",
    sessionNotFound: "Cette session n'existe plus. La liste a été actualisée.",
    alreadyLinked: 'Cette session tmux appartient déjà à une session TermHub.',
    projectNotFound: "Ce projet n'existe plus.",
    databaseUnavailable: (detail: string) => detail,
    agentUnavailable: (detail: string) => detail,
    agentDisabled:
      'Cet agent est désactivé pour les nouvelles sessions dans Réglages › Agents et CLI. Choisissez un autre agent ou activez-le là-bas.',
    resumeUnsupported: (detail: string) => detail,
    tmuxNotFound: (detail: string) => detail,
  },

  item: {
    actions: 'Actions',
    actionsFor: (name: string) => `Actions pour ${name}`,
  },

  list: {
    databaseUnavailableCreate: 'La base de données est indisponible : impossible de créer des sessions.',
    selectProject: 'Sélectionnez un projet pour y créer une session.',
    sessionsOf: (project: string) => `Sessions de ${project}`,
    allSessions: 'Toutes les sessions',
    refresh: 'Actualiser les sessions',
    databaseUnavailable:
      'Base de données indisponible : impossible de lister les sessions enregistrées. Les sessions tmux en cours apparaissent ci-dessous comme non liées et peuvent toujours être attachées.',
    notReconciled: 'tmux est indisponible : les statuts sont les derniers connus et peuvent être obsolètes.',
    loading: 'Chargement…',
    emptyProject: 'Aucune session dans ce projet. Appuyez sur ⌘N pour en créer une.',
    empty: 'Aucune session. Sélectionnez un projet pour en créer une.',
    listingFailed: "Impossible de lister les sessions",
    retry: 'Réessayer',
  },

  menu: {
    ariaLabel: (name: string) => `Actions de ${name}`,
    rename: 'Renommer…',
    appearance: 'Apparence du terminal…',
    stop: 'Arrêter la session…',
    restart: 'Redémarrer…',
    delete: 'Supprimer…',
  },

  unlinked: {
    adoptDatabaseUnavailable: 'La base de données est indisponible : impossible de lier des sessions à un projet.',
    adoptNoProject: "Ajoutez d'abord un projet.",
    headingTitle:
      "Sessions tmux gérées par TermHub qui n'appartiennent à aucun projet (par exemple créées par une version antérieure, ou dont l'enregistrement a été supprimé). Elles ne sont jamais supprimées automatiquement.",
    heading: 'Non liées',
    attachHint: (target: string, optionTarget: string) =>
      `Cliquer pour attacher ${target} (⌥-clic : ${optionTarget})`,
    clientAttached: 'Client attaché',
    noClientAttached: 'Aucun client attaché',
    adopt: 'Ajouter à un projet…',
    stop: 'Arrêter cette session tmux…',
  },

  adopt: {
    title: 'Ajouter à un projet',
    description: 'Lie cette session tmux à un projet en tant que session TermHub.',
    summaryName: 'Session tmux non liée',
    nothingRestarted: "Rien n'est redémarré : ses processus continuent de tourner tels quels.",
    submit: 'Ajouter au projet',
  },

  delete: {
    title: 'Supprimer cette session ?',
    description: 'TermHub oublie la session : son nom, ses réglages et son historique.',
    stopFirst: "Arrêtez-la d'abord.",
    stillRunning:
      ' Cette session tourne encore dans tmux ; la supprimer laisserait ses processus tourner sans être visibles.',
    stopSession: 'Arrêter la session…',
    filesUntouched: 'Les fichiers du répertoire de travail ne sont jamais modifiés.',
    confirm: 'Supprimer',
  },

  rename: {
    title: 'Renommer la session',
    description: "Seul le nom affiché dans TermHub change. Les processus en cours ne sont pas affectés.",
    submit: 'Renommer',
  },

  create: {
    title: 'Nouvelle session',
    description: 'Une session tmux persistante. Elle continue de tourner quand vous détachez ou quittez TermHub.',
    folderUnavailableSuffix: ' (dossier indisponible)',
    chooseProject: 'Choisissez un projet.',
    projectUnavailable:
      "Le dossier du projet n'est pas disponible. Choisissez un autre répertoire de travail, ou corrigez d'abord le projet.",
    agent: 'Agent',
    detectAgain: 'Détecter à nouveau les agents installés',
    detecting: 'Détection…',
    refresh: 'Actualiser',
    detectionFailed: (code: string, message: string) => `Échec de la détection des agents (${code}) : ${message}`,
    workingDirectory: 'Répertoire de travail',
    browse: 'Parcourir…',
    useProjectFolder: 'Utiliser le dossier du projet',
    reset: 'Réinitialiser',
    projectFolderDefault: 'Le dossier du projet (par défaut).',
    customFolder: 'Un dossier personnalisé.',
    launch: 'Lancement',
    launchModes: {
      new: 'Nouvelle conversation',
      'continue-last': 'Continuer la dernière',
      resume: 'Reprendre par id',
      picker: 'Choisir une conversation',
    },
    launchHints: {
      recordsId: 'TermHub enregistre son id',
      fresh: 'Une nouvelle conversation',
      continueLast: 'La plus récente dans ce dossier',
      resume: 'Un id de conversation connu',
      picker: (agent: string) => `Le sélecteur de ${agent}`,
    },
    notSupported: 'Non pris en charge par cette version',
    conversationId: 'Id de conversation',
    conversationIdPlaceholderClaude: 'Id ou nom de session',
    conversationIdPlaceholder: 'Id (UUID) ou nom de session',
    conversationIdHint: (agent: string) =>
      `Un id issu de l'historique de ${agent}. TermHub le transmet tel quel à ${agent} et ne vérifie pas que la conversation existe.`,
    agentLaunchInfo: (agent: string) =>
      `Votre shell de connexion démarre dans le répertoire de travail, puis TermHub tape une fois la commande ${agent}. Quand ${agent} se termine, vous revenez au shell. TermHub n'envoie jamais de prompt à votre place.`,
    startMode: 'Mode de démarrage',
    shellOnly: 'Shell seul',
    shellOnlyHint: 'Votre shell de connexion, rien de plus',
    runCommand: 'Exécuter une commande',
    runCommandHint: 'Tapée une fois dans le shell',
    command: 'Commande',
    commandInfo:
      'Tapée une fois dans votre shell de connexion, comme si vous la tapiez ; quand elle se termine, vous revenez au shell. Stockée localement en clair : n\'y mettez pas de secrets.',
    submit: 'Créer la session',
    agentCard: {
      disabledInSettings: 'Désactivé dans les Réglages',
      loginShell: 'Shell de connexion',
      detecting: 'Détection…',
      notDetected: 'Non détecté',
      installGuideTitle: (agent: string) => `Ouvrir le guide d'installation officiel de ${agent} dans votre navigateur`,
      installGuide: "Guide d'installation",
      settingsTitle: "Ouvrir Réglages › Agents et CLI pour l'activer pour les nouvelles sessions",
      settings: 'Réglages Agents et CLI',
    },
  },

  restart: {
    title: 'Redémarrer cette session ?',
    description: 'Une nouvelle session tmux avec un nouveau shell de connexion démarre dans le répertoire de travail.',
    chooseAgent: (agent: string) => ` Choisissez si ${agent} y démarre.`,
    memoryLost:
      "Le processus précédent et son état mémoire ne peuvent pas être restaurés. Tout ce qui tournait doit être relancé.",
    runStartupCommand: 'Exécuter aussi la commande de démarrage',
    confirm: 'Redémarrer',
    startupUnreadable:
      "Les réglages de démarrage enregistrés de cette session sont illisibles. Un redémarrage lance un simple shell de connexion ; aucune commande de démarrage n'est exécutée.",
    unsupported: (agent: string) => `Non pris en charge par cette version de ${agent}.`,
    notAvailable: (agent: string) => `${agent} n'est pas disponible.`,
    onlyShell: '. Seul le shell peut être démarré.',
    defaultTag: 'par défaut',
    actions: {
      resume: 'Reprendre la conversation enregistrée',
      noRecordedId:
        "Aucun id de conversation n'a été enregistré pour cette session. Utilisez « Continuer la plus récente » ou « Choisir une conversation ».",
      continueLast: 'Continuer la conversation la plus récente',
      continueLastHint: (agent: string) => `La conversation ${agent} la plus récente dans ce dossier`,
      picker: 'Choisir une conversation',
      pickerHint: (agent: string) => `Le sélecteur de conversations de ${agent}`,
      new: 'Démarrer une nouvelle conversation',
      newHint: (agent: string) => `Une nouvelle conversation ${agent}`,
      none: 'Shell seul',
      noneHint: (agent: string) => `Ne pas démarrer ${agent} ; vous pouvez le lancer vous-même`,
    },
  },
};
