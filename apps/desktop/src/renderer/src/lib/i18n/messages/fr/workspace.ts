import type { workspace as en } from '../en/workspace';
import { frPlural } from '../../plural';

/** Messages français : workspace (même forme que en/workspace.ts, vérifiée par TypeScript). */
export const workspace: typeof en = {
  tabLimit: (max: number) => `${max} onglets au maximum peuvent être ouverts. Fermez d'abord un onglet.`,
  paneLimit: (max: number) => `Un onglet contient au maximum ${max} volets. Fermez un volet ou ouvrez un nouvel onglet.`,
  noTabToSplit: 'Aucun onglet à diviser.',
  tabFull: (max: number) =>
    `Cet onglet contient déjà ${max} volets (le maximum). Fermez un volet ou ouvrez un nouvel onglet.`,

  openTarget: {
    'new-tab': 'dans un nouvel onglet',
    'current-pane': 'dans le volet actuel',
  },
  optionClickHint: (phrase: string) => `⌥-clic : ouvrir ${phrase}`,
  defaultAgentFallback: {
    disabled: (label: string) =>
      `${label} est désactivé pour les nouvelles sessions (Agents et CLI) : la fenêtre Nouvelle session présélectionne le shell.`,
    unavailable: (label: string) =>
      `${label} n'est pas disponible sur ce Mac : la fenêtre Nouvelle session présélectionne le shell.`,
  },

  paneState: {
    empty: 'Aucune session',
    attaching: 'Attachement',
    attached: 'Attaché',
    detached: 'Détaché',
    exited: 'Déconnecté',
    ended: 'Session terminée',
    error: 'Erreur',
  },
  clientStatus: {
    idle: 'Aucun client',
    empty: 'Aucun client',
    attaching: 'Attachement',
    attached: 'Attaché',
    detached: 'Détaché',
    exited: 'Déconnecté',
    ended: 'Session terminée',
    error: 'Erreur',
  },
  activity: {
    justNow: "à l'instant",
    secondsAgo: (n: number) => `il y a ${n} s`,
    minutesAgo: (n: number) => `il y a ${n} min`,
    hoursAgo: (n: number) => `il y a ${n} h`,
  },

  infoBar: {
    currentCommand: 'Commande en cours',
    workingDirectory: 'Répertoire de travail',
    workingDirectoryIs: (path: string) => `Répertoire de travail : ${path}`,
    panePid: 'Identifiant du processus du volet',
    paneSize: 'Taille du volet (colonnes × lignes)',
    lastActivity: 'Dernière activité',
    lastActivityAt: (date: string) => `Dernière activité : ${date}`,
    processExited: 'Processus terminé',
    conversationIdTitle: (id: string) => `Identifiant de conversation de l'agent : ${id}\nCliquez pour copier`,
    conversationIdCopied: 'Identifiant de conversation copié',
    copyConversationId: (id: string) => `Copier l'identifiant de conversation de l'agent ${id}`,
    tmuxSessionTitle: (name: string) => `Session tmux ${name}`,
    unlinkedTitle: "Session tmux gérée qui n'appartient à aucun projet",
    unlinked: 'Non liée',
    windows: (n: number) => `${n} ${frPlural(n, 'fenêtre', 'fenêtres')}`,
    clients: (n: number) => `${n} ${frPlural(n, 'client', 'clients')}`,
    emptyPane: 'Volet vide',
    noSessionSelected: 'Aucune session sélectionnée',
    detachTitle: 'Détacher cette vue. La session tmux continue de tourner.',
    detach: 'Détacher',
    reattachTitle: (name: string) => `Attacher une nouvelle vue à ${name}`,
    reattach: 'Rattacher',
    stopTitle: 'Arrêter la session tmux et ses processus',
    stopSession: 'Arrêter la session…',
  },

  empty: {
    addProjectFolder: 'Ajouter un dossier de projet…',
    addProjectFirst: "Ajoutez d'abord un projet (⌘⇧N).",
    databaseUnavailable: 'La base de données est indisponible.',
    newSessionTitle: 'Nouvelle session (⌘N)',
    newSession: 'Nouvelle session',
    noTerminal: 'Aucun terminal attaché',
    pickSession: 'Choisissez une session dans la barre latérale (ou ⌘K) ou démarrez-en une nouvelle.',
    startPersistent:
      'Démarrez une session persistante. Elle continue de tourner quand vous la détachez ou quittez TermHub.',
    addFolderFirst: "Ajoutez d'abord un dossier de projet (⌘⇧N), puis démarrez-y une session.",
    attaching: 'Attachement…',
    exitCode: 'code de sortie',
    signal: 'signal',
    ended: 'Session terminée',
    endedDetail: "La session tmux n'existe plus. Ses processus ont disparu.",
    disconnected: 'Déconnecté — la session tourne toujours',
    disconnectedDetail: 'La vue a perdu sa connexion ; la session tmux et ses processus ont continué de tourner.',
    reattach: 'Rattacher',
    attachFailed: "Échec de l'attachement",
    notAttached: 'Non attaché',
    stillRunning: ' tourne toujours dans tmux. Attachez-la pour la voir, ou choisissez une autre session.',
    retry: 'Réessayer',
    attach: 'Attacher',
  },

  ended: {
    lostTitle: 'Session perdue',
    lostMessage:
      'Cette session a été perdue (redémarrage du Mac ou arrêt du serveur tmux). Le processus précédent et son état en mémoire ne peuvent pas être restaurés.',
    errorTitle: 'Erreur de session',
    errorMessage:
      "La dernière opération sur cette session a échoué et sa session tmux n'existe pas. Vous pouvez essayer de la redémarrer.",
    endedTitle: 'Session terminée',
    endedMessage: 'Le processus est terminé.',
    exitCode: 'Code de sortie',
    restartOpensIn: 'Redémarrer ouvre un nouveau shell dans ',
    chooseAgent: (agent: string) => ` ; vous choisissez si ${agent} redémarre.`,
    chooseCommand: ' ; vous choisissez si la commande de démarrage est relancée.',
    period: '.',
    agentHint: (agent: string, idRecorded: boolean) =>
      `La conversation ${agent} elle-même peut encore être reprise depuis l'historique de ${agent} : Redémarrer… vous permet de demander à ${agent} de la reprendre${
        idRecorded ? " (TermHub a enregistré l'identifiant de la conversation)" : ''
      }. Le résultat dépend de ${agent}, pas de TermHub.`,
    restart: 'Redémarrer…',
    delete: 'Supprimer…',
  },

  picker: {
    title: 'Afficher une session dans ce volet',
    unlinkedTitle: (name: string) => `${name} — session tmux non liée`,
    unlinked: 'Non liée',
    noOther: 'Aucune autre session à afficher.',
    newTitle: 'Nouvelle session dans ce volet',
    newSession: 'Nouvelle session…',
  },

  stop: {
    title: 'Arrêter cette session ?',
    description: 'La session tmux et tous les processus qui y tournent seront arrêtés.',
    descriptionLinked: ' La session reste dans TermHub et pourra être redémarrée plus tard.',
    running: 'En cours :',
    cannotUndo: 'Cette action est irréversible.',
    cannotUndoDetail:
      " Le travail non enregistré dans ses programmes est perdu et l'historique de défilement est supprimé.",
    othersUnaffected: "Les autres sessions ne sont pas affectées. Pour qu'elle continue de tourner, utilisez plutôt Détacher.",
    confirm: 'Arrêter la session',
  },

  tabs: {
    newTab: 'Nouvel onglet',
    andMore: (n: number) => ` et ${n} de plus`,
    closeTab: "Fermer l'onglet — ses sessions continuent de tourner",
    splitRight: 'Diviser à droite',
    splitDown: 'Diviser vers le bas',
    tabList: "Onglets de l'espace de travail",
    newTabButton: 'Nouvel onglet (⌘T)',
  },

  pane: {
    empty: 'Volet vide',
    unknownSession: 'Session inconnue',
    close: 'Fermer le volet (⌘W) — la session continue de tourner',
    loadingLabel: (label: string) => `Chargement de ${label}`,
    loading: (label: string) => `Chargement de ${label}…`,
  },
};
