import type { terminal as en } from '../en/terminal';

/** Messages français : terminal (même forme que en/terminal.ts, vérifiée par TypeScript). */
export const terminal: typeof en = {
  stopDidNotRun: "La demande d'arrêt n'a pas été exécutée.",

  search: {
    invalidRegex: 'Expression régulière invalide',
    noResults: 'Aucun résultat',
    manyMatches: (n: number) => `${n}+ résultats`,
    position: (index: number, count: number) => `${index} sur ${count}`,
    label: 'Rechercher dans le terminal',
    placeholder: 'Rechercher',
    matchCase: 'Respecter la casse',
    regex: 'Utiliser une expression régulière',
    previous: 'Résultat précédent (Maj+Entrée)',
    next: 'Résultat suivant (Entrée)',
    close: 'Fermer (Échap)',
  },

  menu: {
    ariaLabel: 'Actions du terminal',
    copy: 'Copier',
    paste: 'Coller',
    selectAll: 'Tout sélectionner',
    clear: 'Effacer',
    find: 'Rechercher…',
    splitRight: 'Diviser à droite',
    splitDown: 'Diviser vers le bas',
    newTab: 'Nouvel onglet',
    closePaneTitle: 'Détache uniquement la vue : la session continue de tourner',
    closePane: 'Fermer le volet',
  },

  copied: (n: number) => `${n} ${n === 1 ? 'caractère copié' : 'caractères copiés'}`,
  pathRevealed: "Affiché dans le Finder : non ouvert, il pourrait exécuter du code",
  pathNotFound: 'Fichier introuvable',
  pathFailed: "Impossible d'ouvrir le fichier",
  scrollToBottom: "Défiler jusqu'en bas",
  scrollToBottomTitle: "Défiler jusqu'en bas (⌘↓)",
  bottom: 'Bas',
};
