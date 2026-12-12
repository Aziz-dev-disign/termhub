import type { shortcuts as en } from '../en/shortcuts';

/** Messages français : shortcuts (même forme que en/shortcuts.ts, vérifiée par TypeScript). */
export const shortcuts: typeof en = {
  groups: {
    workspace: 'Espace de travail',
    tabs: 'Onglets et volets',
    terminal: 'Terminal',
    application: 'Application',
  },
  keyNames: {
    Click: 'Clic',
    Esc: 'Échap',
  },
  labels: {
    palette: 'Rechercher des projets, des sessions et des commandes',
    'new-session': 'Nouvelle session',
    'new-project': 'Nouveau projet',
    settings: 'Ouvrir les Réglages',
    'open-changes': 'Ouvrir Changements',
    'changes-search': 'Rechercher dans les fichiers modifiés',
    'leave-settings': 'Quitter les Réglages',
    'open-in-pane': 'Ouvrir une session de l\'autre façon',
    'new-tab': 'Nouvel onglet',
    'nth-tab': 'Aller à l\'onglet 1…9',
    'previous-tab': 'Onglet précédent',
    'next-tab': 'Onglet suivant',
    'split-row': 'Diviser le volet côte à côte',
    'split-column': 'Diviser le volet en haut et en bas',
    'focus-pane': 'Activer le volet voisin',
    'close-pane': 'Fermer le volet',
    find: 'Rechercher dans le terminal',
    'find-next': 'Occurrence suivante / précédente',
    copy: 'Copier la sélection',
    paste: 'Coller',
    'select-all': 'Sélectionner tout le contenu du terminal',
    clear: 'Effacer la vue du terminal',
    'scroll-page': 'Défiler d\'une page',
    'scroll-edge': 'Défiler jusqu\'en haut / en bas',
    quit: 'Quitter TermHub',
    'close-window': 'Fermer la fenêtre',
    hide: 'Masquer TermHub',
    minimize: 'Placer la fenêtre dans le Dock',
    fullscreen: 'Activer / désactiver le plein écran',
  },
  notes: {
    'open-changes':
      'Liste en lecture seule des fichiers modifiés et de leurs diffs. Aussi dans Présentation › Changements et la barre latérale.',
    'changes-search': 'Dans la vue Changements (dans l\'espace de travail, ⌘F cherche dans le terminal actif).',
    'leave-settings': 'Ignoré lorsqu\'une boîte de dialogue est ouverte ou qu\'un champ de texte est actif.',
    'open-in-pane':
      'Un clic simple (barre latérale, vue du projet, palette de recherche) suit Réglages › Espace de travail et sessions › Ouvrir les sessions dans (nouvel onglet ou volet actuel) ; ⌥-clic (⌥↵ dans la palette de recherche) utilise l\'autre choix.',
    'new-tab': 'Aussi dans Fichier › Nouvel onglet, la barre d\'onglets (+) et le menu contextuel du terminal.',
    'nth-tab': 'Sans onglets : la n-ième session de la barre latérale.',
    'split-row': 'Aussi dans Présentation › Diviser à droite, la barre d\'onglets et le menu contextuel du terminal.',
    'split-column': 'Aussi dans Présentation › Diviser vers le bas, la barre d\'onglets et le menu contextuel du terminal.',
    'close-pane':
      'Détache uniquement la vue : la session tmux continue de tourner. Aussi dans Fichier › Fermer le volet et le menu contextuel du terminal.',
    clear: 'Vue locale uniquement : l\'historique tmux n\'est pas modifié.',
    quit: 'Les vues de terminal sont détachées ; les sessions tmux continuent de tourner.',
    'close-window': 'TermHub reste actif ; les sessions continuent de tourner.',
  },
  section: {
    search: 'Rechercher des raccourcis',
    searchPlaceholder: 'Rechercher des raccourcis…',
    noMatch: (query: string) => `Aucun raccourci ne correspond à « ${query} ».`,
    notCustomizable: 'Les raccourcis ne sont pas encore personnalisables.',
  },
};
