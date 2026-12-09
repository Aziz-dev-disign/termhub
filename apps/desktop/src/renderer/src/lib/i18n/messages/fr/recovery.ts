import type { recovery as en } from '../en/recovery';
import { frPlural } from '../../plural';

const records = (n: number, one: string, other: string) => `${n} ${frPlural(n, one, other)}`;

/** Messages français : recovery (même forme que en/recovery.ts, vérifiée par TypeScript). */
export const recovery: typeof en = {
  skipReason: {
    'working-directory-missing': 'Répertoire de travail manquant ou inaccessible',
    'already-running': 'Déjà en cours',
    'session-gone': "La session n'existe plus",
  },
  startupUnreadable: 'Réglages de démarrage illisibles',
  loginShell: 'Shell de connexion',
  neverActive: 'Jamais active',
  justNow: "à l'instant",
  minutesAgo: (n: number) => `il y a ${n} min`,
  hoursAgo: (n: number) => `il y a ${n} h`,

  panel: {
    title: (n: number) => `${n} ${frPlural(n, 'session interrompue', 'sessions interrompues')}`,
    description:
      "Ces sessions ont été arrêtées à l'arrêt du serveur tmux (par exemple après un redémarrage du Mac). Leurs processus et leur état en mémoire sont perdus ; rien n'a été redémarré.",
    dismiss: "Masquer (rouvrir depuis la barre d'état)",
    noneLeft: 'Plus aucune session interrompue.',
    footer:
      'Redémarrer lance un nouveau shell dans le répertoire de travail de la session. Vous choisissez ce qui est lancé en plus.',
    tmuxUnavailable: 'tmux est indisponible',
    restartAll: 'Tout redémarrer en shells simples…',
    startupUnreadableNotice: 'Réglages de démarrage illisibles — redémarre en shell simple',
    restart: 'Redémarrer…',
    resumeTitle: 'Ouvre la fenêtre de redémarrage avec « Reprendre la conversation enregistrée » sélectionné',
    resume: 'Reprendre la conversation…',
    deleteMetadata: 'Supprimer les métadonnées…',
  },

  restartAll: {
    titleDone: 'Redémarrage terminé',
    title: 'Tout redémarrer en shells simples ?',
    descriptionDone: 'Chaque session a été traitée indépendamment.',
    description: 'Chaque session interrompue reçoit un nouveau shell de connexion dans son répertoire de travail.',
    infoBefore: 'Les commandes de démarrage personnalisées ne sont ',
    infoNot: 'pas',
    infoAfter:
      " lancées et aucun agent n'est démarré. Les processus précédents et leur état en mémoire ne peuvent pas être restaurés.",
    newLoginShell: 'Nouveau shell de connexion',
    skipped: (reason: string) => `Ignorée : ${reason}`,
    restarting: (current: number, total: number) => `Redémarrage ${current} sur ${total}…`,
    confirm: (n: number) => `Redémarrer ${n} en ${frPlural(n, 'shell simple', 'shells simples')}`,
    summary: (restarted: number, skipped: number, failed: number) =>
      `${restarted} ${frPlural(restarted, 'redémarrée', 'redémarrées')} · ${skipped} ${frPlural(skipped, 'ignorée', 'ignorées')} · ${failed} en échec`,
    started: 'Nouveau shell de connexion lancé',
    notRestarted:
      'Les sessions non redémarrées restent dans la liste ; vous pouvez les redémarrer, les déplacer ou les supprimer une par une.',
  },

  database: {
    keepsWorking:
      "TermHub continue de fonctionner sans enregistrer : les projets et les sessions enregistrées ne sont pas disponibles et les modifications ne sont pas conservées. Vos sessions tmux ne sont pas affectées ; elles apparaissent comme non liées.",
    setAside: 'Mettre de côté et créer une nouvelle base de données…',
    notRecoverable:
      "Une nouvelle base de données ne résoudrait pas le problème (par exemple un problème de permissions ou de disque). Corrigez la cause, puis redémarrez TermHub.",
    dialogTitle: 'Mettre la base de données de côté ?',
    dialogDescription: 'TermHub redémarre avec une nouvelle base de données vide.',
    andIts: ' et ses fichiers ',
    filesRenamed: ' sont renommés en ',
    inSameFolder: " dans le même dossier. Rien n'est supprimé.",
    oldRecords:
      "Les projets et les sessions de l'ancien fichier ne sont plus listés (ils restent dans ce fichier).",
    tmuxUntouched:
      'Les sessions tmux en cours ne sont pas touchées : elles apparaissent comme des sessions non liées que vous pouvez adopter.',
    refused: (detail: string) => `Récupération refusée : ${detail}`,
    failed: (detail: string) => `Échec de la récupération : ${detail}`,
    confirm: 'Mettre de côté et recommencer',
    recoveredKeptAs: 'Une nouvelle base de données a été créée. Le fichier illisible a été conservé sous :',
    recoveredUnlinked:
      'Les sessions tmux actives apparaissent comme non liées ; adoptez-les pour les rattacher à un projet.',
    noticeError: 'La base de données locale est illisible',
    noticeRecovered: 'Nouvelle base de données prête',
    noticeDismiss: 'Masquer (les détails restent dans les Réglages)',
    noticeFooter:
      "Les terminaux continuent de fonctionner ; rien n'est enregistré tant que la base de données est inutilisable.",
  },

  unreadable: {
    warning: (what: string, total: number) =>
      total === 1
        ? `${what} n'a pas pu être lu et est masqué ; il n'a pas été supprimé.`
        : `${what} n'ont pas pu être lus et sont masqués ; ils n'ont pas été supprimés.`,
    sessionRecords: (n: number) => records(n, 'enregistrement de session', 'enregistrements de session'),
    projectRecords: (n: number) => records(n, 'enregistrement de projet', 'enregistrements de projet'),
    mixedRecords: (total: number, sessions: number, projects: number) =>
      `${records(total, 'enregistrement', 'enregistrements')} (${records(sessions, 'session', 'sessions')}, ${records(projects, 'projet', 'projets')})`,
    table: { sessions: 'Session', projects: 'Projet' },
    tmuxSession: 'Session tmux',
    workingDirectory: 'Répertoire de travail',
    folder: 'Dossier',
    unknown: 'inconnu',
    deleteBlocked: (n: number) =>
      `Utilisé par ${records(n, 'session', 'sessions')}. Supprimez d'abord ${n === 1 ? 'cette session' : 'ces sessions'} (les lisibles depuis la liste des sessions, les illisibles ici).`,
    consequences: {
      sessionMetadata:
        "Seules les métadonnées TermHub de cette session sont supprimées (avec son historique et le lien vers la conversation de l'agent).",
      tmuxKept: (name: string) =>
        `La session tmux ${name} n'est pas arrêtée : si elle tourne encore, elle continue et pourra ensuite être ajoutée à un projet.`,
      noTmuxStopped: "Aucune session tmux n'est arrêtée.",
      noFileTouched: "Aucun fichier ni dossier n'est modifié.",
      projectMetadata: 'Seules les métadonnées TermHub de ce projet sont supprimées.',
      folderKept: (path: string) => `Le dossier ${path} n'est pas modifié et pourra ensuite être ajouté de nouveau.`,
    },
    errors: {
      recordNotUnreadable:
        "Cet enregistrement est de nouveau lisible ou n'existe plus ; il n'a donc pas été supprimé ici. La liste a été actualisée.",
      projectHasSessions: "Ce projet est encore utilisé par des sessions. Supprimez d'abord ces sessions.",
      databaseUnavailable: (detail: string) => `La base de données locale est indisponible : ${detail}`,
    },
    title: 'Enregistrements illisibles',
    description:
      "Ces enregistrements TermHub n'ont pas pu être lus ; ils sont donc masqués. Ils réservent toujours leur session tmux ou leur dossier. Rien n'a été supprimé.",
    loading: 'Chargement…',
    notAvailable: "La liste n'est pas disponible.",
    empty: 'Plus aucun enregistrement illisible.',
    deleteInfo:
      "Supprimer un enregistrement retire uniquement les métadonnées TermHub. Cela n'arrête jamais une session tmux et ne touche à aucun fichier.",
    deleteTitle: 'Supprimer cet enregistrement…',
    delete: 'Supprimer…',
    usedBy: 'Utilisé par',
    sessionCount: (n: number) => records(n, 'session', 'sessions'),
    confirmTitle: (table: 'sessions' | 'projects') =>
      `Supprimer cet enregistrement de ${table === 'sessions' ? 'session' : 'projet'} illisible ?`,
    confirm: "Supprimer l'enregistrement",
    reviewConflict: 'Examiner les enregistrements illisibles…',
  },
};
