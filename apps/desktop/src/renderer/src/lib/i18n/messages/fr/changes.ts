import type { changes as en } from '../en/changes';
import { frPlural } from '../../plural';

/** Messages français : changes — explorateur des changements (même forme que en/changes.ts, vérifiée par TypeScript). */
export const changes: typeof en = {
  title: 'Changements',
  label: 'Changements des fichiers',
  readOnly: 'Lecture seule',
  readOnlyTitle: "TermHub lit uniquement le dépôt : il n'indexe, ne commite et ne modifie jamais un fichier.",

  areas: {
    conflicted: 'Conflits',
    staged: 'Indexés',
    unstaged: 'Non indexés',
    untracked: 'Non suivis',
  },
  areaTitles: {
    conflicted: 'Chemins non fusionnés (fusion, rebase ou cherry-pick en cours)',
    staged: "Dans l'index : diffère de HEAD",
    unstaged: "Dans l'arbre de travail : diffère de l'index",
    untracked: 'Non suivis par Git',
  },
  filters: {
    modified: 'Modifié',
    added: 'Ajouté',
    deleted: 'Supprimé',
    renamed: 'Renommé',
    untracked: 'Non suivi',
    conflict: 'Conflit',
  },
  kinds: {
    modified: 'Modifié',
    added: 'Ajouté',
    deleted: 'Supprimé',
    renamed: 'Renommé',
    copied: 'Copié',
    'type-changed': 'Type modifié',
    untracked: 'Non suivi',
    unmerged: 'En conflit',
  },
  conflicts: {
    'both-modified': 'Modifié des deux côtés',
    'both-added': 'Ajouté des deux côtés',
    'both-deleted': 'Supprimé des deux côtés',
    'added-by-us': 'Ajouté de notre côté',
    'added-by-them': 'Ajouté de leur côté',
    'deleted-by-us': 'Supprimé de notre côté',
    'deleted-by-them': 'Supprimé de leur côté',
  },

  toolbar: {
    label: 'Barre d’outils des changements',
    project: 'Projet',
    branch: (name: string) => `Branche ${name}`,
    detached: 'HEAD détachée',
    detachedAt: (oid: string) => `détachée @${oid}`,
    initial: 'aucun commit',
    head: 'Commit HEAD',
    files: (n: number) => `${n} ${frPlural(n, 'fichier', 'fichiers')}`,
    partial: 'partiel',
    partialTitle:
      'Certains nombres de lignes sont inconnus (fichiers binaires, ou fichiers non suivis au-delà du budget de comptage).',
    linesUnavailable: 'nombres de lignes indisponibles',
    refresh: 'Actualiser',
    refreshTitle: 'Relire le dépôt maintenant',
    refreshing: 'Actualisation…',
    refreshed: 'Changements actualisés',
  },

  search: {
    label: 'Filtrer les fichiers par nom ou chemin',
    placeholder: 'Filtrer par nom ou chemin…',
    clear: 'Effacer la recherche',
  },
  filterBar: {
    label: 'Filtrer par type de changement',
    clear: 'Effacer les filtres',
  },

  list: {
    label: 'Fichiers modifiés',
    noMatch: 'Aucun fichier ne correspond à la recherche ou aux filtres.',
    renamedFrom: (original: string) => `depuis ${original}`,
    lines: (added: number, deleted: number) =>
      `${added} ${frPlural(added, 'ligne ajoutée', 'lignes ajoutées')}, ${deleted} ${frPlural(deleted, 'ligne supprimée', 'lignes supprimées')}`,
    binary: 'binaire',
    linesUnknown: 'Nombre de lignes inconnu',
    collapse: (area: string) => `Replier ${area}`,
    expand: (area: string) => `Déplier ${area}`,
    groupCount: (n: number) => `${n} ${frPlural(n, 'fichier', 'fichiers')}`,
    keyboardHint: '↑↓ sélectionner · ↵ diff · Échap retour',
  },

  banners: {
    refreshFailed: (time: string) => `Échec de la dernière actualisation — données de ${time}.`,
    refreshFailedDetail: (reason: string) => `Raison : ${reason}`,
    retry: 'Réessayer',
    truncated: (shown: number, total: number) =>
      `Affichage des ${shown} premiers changements sur ${total}. Les compteurs sont complets ; utilisez la recherche pour trouver les autres fichiers.`,
    selectionGone: "Le fichier sélectionné n'est plus dans la liste (commité, annulé ou supprimé).",
    dismiss: 'Fermer',
  },

  states: {
    noProject: {
      title: 'Aucun projet sélectionné',
      description: 'Sélectionnez un projet pour voir ses fichiers modifiés.',
    },
    noProjects: {
      title: 'Aucun projet',
      description: 'Ajoutez un projet pour explorer les changements de son dépôt Git.',
    },
    loading: 'Lecture du dépôt…',
    clean: {
      title: 'Aucun changement',
      description: "L'arbre de travail et l'index correspondent à HEAD.",
    },
    notRepository: {
      title: "Ce n'est pas un dépôt Git",
      description: 'La vue Changements ne prend en charge que les dépôts Git.',
    },
    missing: {
      title: 'Dossier introuvable',
      description: "Le dossier du projet n'existe plus.",
    },
    unavailable: {
      title: 'Git indisponible',
      description: (reason: string) => `Impossible d'exécuter Git : ${reason}`,
    },
    error: {
      title: 'Impossible de lire les changements',
      description: (reason: string) => reason,
    },
    retry: 'Réessayer',
  },

  diff: {
    label: 'Diff',
    noSelection: {
      title: 'Aucun fichier sélectionné',
      description: 'Sélectionnez un fichier dans la liste pour voir son diff.',
    },
    base: {
      indexVsHead: (oid: string) => `Index ↔ HEAD (${oid})`,
      indexVsEmpty: 'Index ↔ arbre vide (aucun commit)',
      worktreeVsIndex: 'Arbre de travail ↔ Index',
      untracked: 'Nouveau fichier (non suivi)',
    },
    baseTitle: 'Ce que compare ce diff',
    renamed: (original: string, path: string) => `${original} → ${path}`,
    copiedFrom: (original: string, path: string) => `copié : ${original} → ${path}`,
    updating: 'Mise à jour… le fichier a changé depuis la lecture de ce diff.',
    loading: 'Chargement du diff…',
    copy: 'Copier',
    copyMenu: 'Copier le chemin',
    copyRelative: 'Chemin relatif',
    copyAbsolute: 'Chemin absolu',
    copied: 'Copié',
    copyFailed: 'Impossible de copier dans le presse-papiers.',
    reveal: 'Afficher dans le Finder',
    revealNotOnDisk: "Le fichier n'est pas sur le disque.",
    revealFailed: (message: string) => `Impossible d'afficher le fichier : ${message}`,
    copyHunk: 'Copier le bloc',
    copyHunkTitle: 'Copier les lignes de ce bloc, sans les marqueurs +/−',
    hunkCopied: 'Bloc copié',
    previous: 'Fichier précédent',
    next: 'Fichier suivant',
    lines: (added: number, deleted: number) => `+${added} −${deleted}`,
    oldLine: 'Ancienne ligne',
    newLine: 'Nouvelle ligne',
    noNewline: 'Pas de retour à la ligne en fin de fichier',
    cutLine: "Ligne raccourcie : trop longue pour être affichée",
    modeChange: (from: string, to: string) => `Mode du fichier modifié : ${from} → ${to}`,
    symlink: 'Lien symbolique : le diff montre le chemin de sa cible.',
    typeChanged: 'Type modifié (ex. fichier ↔ lien symbolique) : affiché comme une suppression puis un ajout.',
    lossy: "UTF-8 invalide : certains caractères ont été remplacés.",
    truncated: (lines: number) => `Diff tronqué : seules les ${lines} premières lignes sont affichées.`,
    noContentChange: 'Aucun changement de contenu.',
    binary: {
      title: 'Fichier binaire',
      description: "Le contenu binaire n'est pas affiché.",
    },
    tooLarge: {
      title: 'Fichier trop volumineux pour être affiché',
      description: (size: string | null) =>
        size ? `Le diff (${size}) dépasse la limite d'affichage.` : "Le diff dépasse la limite d'affichage.",
    },
    conflict: {
      title: (type: string) => `Conflit : ${type}`,
      description:
        "Les conflits n'ont pas encore de diff ici. Résolvez-les dans votre éditeur ou terminal ; TermHub ne modifie pas le fichier.",
    },
    error: {
      title: "Impossible d'afficher le diff",
      description: (reason: string) => reason,
    },
    failed: (message: string) => `Impossible de charger le diff : ${message}`,
    staleRetry: 'Le fichier a changé pendant sa lecture. Actualisez pour réessayer.',
    retry: 'Réessayer',
  },
};
