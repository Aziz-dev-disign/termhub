import type { git as en } from '../en/git';
import { frPlural } from '../../plural';

/** Messages français : git (même forme que en/git.ts, vérifiée par TypeScript). */
export const git: typeof en = {
  detached: 'détachée',
  detachedAt: (oid: string) => `détachée @${oid}`,
  noCommits: (branch: string) => `${branch} (aucun commit)`,
  changed: (n: number) => frPlural(n, `${n} modifié`, `${n} modifiés`),
  untracked: (n: number) => frPlural(n, `${n} non suivi`, `${n} non suivis`),
  staged: (n: number) => frPlural(n, `${n} indexé`, `${n} indexés`),
  unstaged: (n: number) => frPlural(n, `${n} non indexé`, `${n} non indexés`),
  conflicted: (n: number) => frPlural(n, `${n} en conflit`, `${n} en conflit`),
  clean: 'propre',
  sync: {
    none: 'aucune branche amont',
    gone: 'branche amont disparue',
    upToDate: 'à jour',
  },
  syncDescription: {
    detachedNone: 'HEAD détachée : aucune branche amont',
    none: 'Aucune branche amont configurée',
    gone: (upstream: string) => `La branche amont ${upstream} a disparu (depuis votre dernier fetch)`,
    upToDate: (upstream: string) => `À jour avec ${upstream} (depuis votre dernier fetch)`,
    tracking: (ahead: number, behind: number, upstream: string) =>
      `${ahead} en avance, ${behind} en retard sur ${upstream} (depuis votre dernier fetch)`,
  },
  tooltip: {
    failed: (message: string) => `Échec du statut Git : ${message}`,
    checking: 'Vérification du statut Git…',
    unavailable: (reason: string) => `Git indisponible : ${reason}`,
    notRepository: "Ce n'est pas un dépôt Git",
    missing: 'Dossier introuvable',
    branch: (label: string) => `Branche : ${label}`,
    mainBranch: (name: string) => `Branche principale : ${name}`,
    notDetected: 'non détectée',
    workingTreeClean: 'Arbre de travail propre',
    changedDetail: (changed: number, staged: number, unstaged: number, conflicted: number, untracked: number) =>
      `${frPlural(changed, `${changed} modifié`, `${changed} modifiés`)} (` +
      `${frPlural(staged, `${staged} indexé`, `${staged} indexés`)}, ` +
      `${frPlural(unstaged, `${unstaged} non indexé`, `${unstaged} non indexés`)}` +
      `${conflicted > 0 ? `, ${conflicted} en conflit` : ''}), ` +
      `${frPlural(untracked, `${untracked} non suivi`, `${untracked} non suivis`)}`,
    repository: (root: string) => `Dépôt : ${root}`,
    readOnly: 'Lecture seule : TermHub ne fait jamais de commit, push, pull ni fetch.',
  },
  ago: {
    justNow: "à l'instant",
    seconds: (n: number) => `il y a ${n} s`,
    minutes: (n: number) => `il y a ${n} min`,
    hours: (n: number) => `il y a ${n} h`,
  },
  fileKind: {
    modified: 'Modifié',
    added: 'Ajouté',
    deleted: 'Supprimé',
    renamed: 'Renommé',
    copied: 'Copié',
    'type-changed': 'Type modifié',
    unmerged: 'En conflit',
    untracked: 'Non suivi',
  },

  segment: {
    error: 'Erreur Git',
    loading: 'Git…',
    notRepository: "Ce n'est pas un dépôt Git",
    missing: 'Dossier introuvable',
    unavailable: 'Git indisponible',
  },

  panel: {
    description: 'Statut du dépôt du dossier du projet, en lecture seule.',
    refresh: 'Actualiser',
    viewAllChanges: 'Voir tous les changements',
    checked: (ago: string) => `vérifié ${ago}`,
    readFailed: (message: string) => `Impossible de lire le statut Git : ${message}`,
    checking: 'Vérification du statut Git…',
    notRepository: "Ce n'est pas un dépôt Git.",
    missing: "Le dossier du projet n'existe plus.",
    unavailable: (reason: string) => `Git indisponible : ${reason}`,
    failed: (reason: string) => `Échec du statut Git : ${reason}`,
    branch: 'Branche',
    clean: 'Propre',
    modified: 'Modifié',
    mainBranch: 'Branche principale',
    notDetected: 'non détectée',
    upstream: 'Branche amont',
    upstreamNone: 'aucune',
    changes: 'Modifications',
    workingTreeClean: 'Arbre de travail propre.',
    changedFiles: 'Fichiers modifiés',
    truncated: (shown: number, total: number) =>
      `Affichage des ${shown} premiers fichiers modifiés sur ${total}.`,
    stagedTitle: "Indexé (l'index diffère de HEAD)",
    stagedBadge: 'indexé',
    unstagedTitle: "Non indexé (l'arbre de travail diffère de l'index)",
    unstagedBadge: 'non indexé',
  },
};
