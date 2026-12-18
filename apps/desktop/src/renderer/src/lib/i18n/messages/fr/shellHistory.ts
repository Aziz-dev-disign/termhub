import type { shellHistory as en } from '../en/shellHistory';

/** Messages français : panneau d'historique des commandes du shell. */
export const shellHistory: typeof en = {
  title: 'Historique des commandes',
  toggle: 'Historique',
  toggleTitle: 'Afficher ou masquer les commandes exécutées dans ce shell',
  close: 'Fermer',
  refresh: 'Actualiser',
  search: 'Filtrer les commandes',
  clear: 'Oublier',
  clearTitle: 'Oublier les commandes enregistrées pour cette session',
  clearConfirm: 'Oublier toutes les commandes enregistrées de cette session ? Votre shell n’est pas modifié.',
  clearConfirmYes: 'Oublier',
  clearConfirmNo: 'Annuler',
  insert: 'Insérer',
  insertTitle: 'Écrire cette commande sur la ligne de saisie sans l’exécuter',
  copy: 'Copier',
  copied: 'Copié',
  insertHint: 'Insérer place la commande sur la ligne de saisie : relisez-la, puis appuyez vous-même sur Entrée.',
  notAttached: 'Ouvrez cette session dans un terminal pour insérer une commande.',
  loading: 'Chargement…',
  noMatch: 'Aucune commande ne correspond au filtre.',
  running: 'en cours',
  exitOk: 'Réussie',
  exitFail: (code: number) => `Code de sortie ${code}`,
  empty: {
    none: { title: 'Aucune commande pour l’instant', description: 'Les commandes exécutées dans ce shell apparaissent ici. Une commande précédée d’un espace n’est pas enregistrée.' },
    notRecorded: {
      title: 'Non enregistré pour cette session',
      description: 'Seules les sessions shell démarrées avec cette version enregistrent leurs commandes. Démarrez une nouvelle session shell ou redémarrez celle-ci.',
    },
    unsupported: { title: 'Ce shell n’est pas encore pris en charge', description: 'Les commandes sont enregistrées pour zsh uniquement (le shell par défaut de macOS).' },
    notShell: { title: 'Sessions shell uniquement', description: 'L’historique est enregistré pour les sessions shell, pas pour les sessions d’agent.' },
    noSession: { title: 'Aucune session', description: 'Sélectionnez une session shell pour voir ses commandes.' },
  },
  error: (message: string) => `Impossible de charger l’historique : ${message}`,
  more: 'Les commandes plus anciennes ne sont pas affichées.',
};
