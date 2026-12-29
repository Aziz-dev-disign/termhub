import type { updates as en } from '../en/updates';

/** Messages français : updates (même forme que en/updates.ts, vérifiée par TypeScript). */
export const updates: typeof en = {
  error: {
    network: 'Impossible de joindre GitHub. Vérifiez votre connexion ; TermHub réessaiera plus tard.',
    timeout: "GitHub n'a pas répondu à temps. TermHub réessaiera plus tard.",
    invalidResponse: 'La réponse de GitHub est illisible.',
    rateLimited: (status: string) =>
      `GitHub a refusé la requête (HTTP ${status}, probablement une limite de débit). TermHub réessaiera plus tard.`,
    http: (status: string) => `GitHub a répondu par une erreur (HTTP ${status}).`,
    failed: 'La vérification des mises à jour a échoué.',
  },
  state: {
    unsupported:
      "La vérification des mises à jour ne fonctionne que dans l'app installée (ceci est une version de développement).",
    disabled: "La vérification des mises à jour est désactivée. TermHub n'envoie aucune requête à GitHub.",
    idle: 'Pas encore vérifié. TermHub vérifie peu après le lancement, puis une fois par jour.',
    checking: "Recherche d'une nouvelle version sur GitHub…",
    upToDate: (current: string) => `TermHub ${current} est la dernière version.`,
    available: (latest: string, current: string) =>
      `TermHub ${latest} est disponible (vous avez la ${current}).`,
    availableUnknown: 'Une nouvelle version est disponible.',
  },

  pill: {
    title: (version: string) => `TermHub ${version} est disponible. Cliquez pour savoir comment mettre à jour.`,
    label: 'Mise à jour disponible : ',
  },
  notice: {
    title: (version: string) => `TermHub ${version} est disponible`,
    youHave: (current: string) => `Vous avez la ${current}`,
    released: (date: string) => ` · publiée le ${date}`,
    noSelfUpdate:
      ". TermHub ne se met pas à jour tout seul : rien n'est téléchargé ni installé tant que vous ne lancez pas la mise à jour.",
    homebrew: 'Mettre à jour avec Homebrew (dans votre terminal)',
    installer:
      "Téléchargez le nouvel installateur depuis la page de la version ci-dessous et lancez-le par-dessus la version actuelle. Vos projets et vos sessions de terminal en cours sont conservés.",
    dmg: "Installé depuis le DMG ? Téléchargez le nouveau DMG depuis la page de la version ci-dessous et remplacez l'app. Vos projets et vos sessions tmux en cours sont conservés.",
    whatsNew: 'Nouveautés : page de la version',
    later: 'Plus tard',
    close: 'Fermer',
  },

  section: {
    title: 'Mises à jour',
    description:
      "TermHub demande à GitHub une fois par jour si une nouvelle version existe. Il ne télécharge et n'installe jamais rien de lui-même.",
    checking: 'Vérification…',
    checkNow: 'Vérifier maintenant',
    checkForUpdates: 'Rechercher les mises à jour',
    switchLabel: 'Rechercher les nouvelles versions de TermHub sur GitHub',
    currentVersion: 'Version actuelle',
    status: 'État',
    howToUpdate: 'Comment mettre à jour',
    lastChecked: 'Dernière vérification',
    notThisSession: 'Pas pendant cette session',
    loading: 'Chargement des réglages de mise à jour…',
  },
};
