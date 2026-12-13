import type { layout as en } from '../en/layout';
import { frPlural } from '../../plural';

/** Messages français : layout (même forme que en/layout.ts, vérifiée par TypeScript). */
export const layout: typeof en = {
  sidebar: {
    views: 'Vues',
    home: 'Accueil',
    workspace: 'Espace de travail',
    changes: 'Changements',
    changesBadge: (n: number) =>
      `${n} ${frPlural(n, 'fichier modifié', 'fichiers modifiés')} dans le projet sélectionné`,
    agents: 'Agents',
    search: 'Rechercher',
    settings: 'Réglages',
    review: 'Examiner…',
  },
  engine: {
    engineUnavailable: 'Moteur indisponible',
    tmuxUnavailable: 'tmux indisponible',
  },
  statusBar: {
    checkingTmux: 'Vérification de tmux…',
    engineTitle: (path: string, socket: string) => `${path} (socket ${socket})`,
    sessionsTitle: (count: number, live: number, unlinked: number) =>
      `${count} ${frPlural(count, 'session', 'sessions')} TermHub, ${live} ${frPlural(live, 'active', 'actives')}${
        unlinked > 0 ? `, ${unlinked} ${frPlural(unlinked, 'session tmux non liée', 'sessions tmux non liées')}` : ''
      }`,
    sessionsWord: (count: number) => frPlural(count, 'session', 'sessions'),
    live: (live: number) => `${live} ${frPlural(live, 'active', 'actives')}`,
    interruptedTitle: (count: number) =>
      `${count} ${frPlural(count, 'session a été interrompue', 'sessions ont été interrompues')} à l'arrêt du serveur tmux. Cliquez pour examiner.`,
    interrupted: (count: number) => frPlural(count, 'interrompue', 'interrompues'),
    databaseLoading: 'Base de données…',
    databaseReady: 'Base de données prête',
    databaseError: 'Erreur de base de données',
  },
  errorBanner: {
    failed: (context: string) => `${context} : échec`,
    dismiss: "Ignorer l'erreur",
    context: {
      system: 'Système',
      sessions: 'Liste des sessions',
      create: 'Création de la session',
      attach: 'Attachement',
      detach: 'Détachement',
      terminal: 'Terminal',
      stop: 'Arrêt de la session',
      'session-info': 'Lecture des détails de la session',
      session: 'Action sur la session',
      projects: 'Projets',
      agents: 'Agents',
      updates: 'Recherche de mises à jour',
      'terminal-art': 'Terminal Art',
      appearance: 'Apparence du terminal',
      general: 'Réglages généraux',
      'ui-appearance': "Apparence de l'application",
      'workspace-preferences': "Réglages de l'espace de travail",
      language: 'Langue',
    },
  },
};
