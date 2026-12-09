import type { home as en } from '../en/home';
import { frPlural } from '../../plural';

/** Messages français : home (même forme que en/home.ts, vérifiée par TypeScript). */
export const home: typeof en = {
  label: 'Accueil',
  title: 'Accueil',
  loadFailed: (message: string) => `Impossible de charger les projets : ${message}`,
  loading: 'Chargement…',
  emptyTitle: 'Aucun projet pour le moment',
  emptyDescription: 'Ajoutez un dossier de projet depuis la barre latérale pour le voir ici.',
  projectsSuffix: (n: number) => frPlural(n, ' projet', ' projets'),
  liveSessionsSuffix: (n: number) => frPlural(n, ' session active', ' sessions actives'),
  toRecover: (n: number) => `${n} à récupérer`,
  activeSessions: (agent: string) => `Sessions ${agent} actives`,
  noActiveClaude: 'Aucune session Claude Code active.',

  card: {
    noActivity: 'Aucune activité',
    usage: {
      'not-claude-code': 'Aucune session Claude Code',
      'no-external-session': 'Pas encore démarrée',
      'not-found': 'Aucune utilisation enregistrée',
      error: 'Utilisation indisponible',
    },
    usageUnavailable: 'Utilisation indisponible',
    noClaudeSession: 'Aucune session Claude Code',
    tokens: (used: string, total: string) => `${used} / ${total} jetons`,
    live: (n: number) => frPlural(n, `${n} active`, `${n} actives`),
    noActiveSession: 'Aucune session active',
    toRecover: (n: number) => `${n} à récupérer`,
    errors: (n: number) => frPlural(n, `${n} erreur`, `${n} erreurs`),
  },
};
