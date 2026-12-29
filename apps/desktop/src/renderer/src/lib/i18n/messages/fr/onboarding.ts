import type { onboarding as en } from '../en/onboarding';
import { frPlural } from '../../plural';

/** Messages français : onboarding (même forme que en/onboarding.ts, vérifiée par TypeScript). */
export const onboarding: typeof en = {
  checkFailed: (detail: string) => `La vérification n'a pas pu s'exécuter : ${detail}`,
  tmuxFound: (version: string) => `tmux ${version} trouvé. Les sessions sont disponibles.`,
  tmuxStillMissing: (reason: string) => `tmux n'est toujours pas disponible : ${reason}`,
  importCounts: (projects: number, sessions: number) =>
    `${frPlural(projects, `${projects} projet`, `${projects} projets`)} et ${frPlural(sessions, `${sessions} session`, `${sessions} sessions`)}`,
  importNotPossible: (detail: string) => `Import impossible : ${detail}`,
  importFailed: (detail: string) => `Échec de l'import : ${detail} Vos données actuelles ont été conservées.`,
  importSuccess: (counts: string) =>
    `${counts} importés. La base de données de développement a été copiée, pas modifiée.`,

  tmuxMissing: {
    title: 'TermHub a besoin de tmux',
    description:
      "Chaque session TermHub tourne dans tmux, qui la garde en vie quand vous fermez un onglet ou quittez TermHub. tmux n'est pas installé avec TermHub : installez-le une fois, puis vérifiez à nouveau. Vos projets restent disponibles dans la barre latérale en attendant.",
    homebrewStep: "Seulement si Homebrew n'est pas installé : installer Homebrew",
    homebrewHint:
      "À exécuter dans Terminal. C'est la commande officielle de brew.sh ; elle demande votre mot de passe et peut installer les Command Line Tools de Xcode. Ignorez cette étape si ",
    homebrewHintAfter: ' fonctionne déjà.',
    tmuxStep: 'Installer tmux',
    recheckStep: 'Vérifier à nouveau',
    checking: 'Vérification…',
    checkAgain: 'Vérifier à nouveau',
    dismiss: 'Ignorer',
    linux: {
      step: 'Installer tmux avec votre gestionnaire de paquets',
      hint: 'Exécutez celle qui correspond à votre distribution, dans un terminal :',
      debian: 'Debian, Ubuntu et dérivées',
      fedora: 'Fedora et dérivées',
      arch: 'Arch et dérivées',
    },
    wsl: {
      title: 'TermHub a besoin de WSL et de tmux',
      description:
        "Sous Windows, chaque session TermHub tourne dans tmux à l'intérieur de WSL (Windows Subsystem for Linux), qui la garde en vie quand vous fermez un onglet ou quittez TermHub. TermHub n'installe rien tout seul : exécutez les commandes ci-dessous dans un terminal Windows (PowerShell), puis vérifiez à nouveau.",
      problems: {
        'wsl-missing': "WSL n'est pas installé",
        'no-distro': "WSL n'a aucune distribution Linux",
        'distro-not-found': "Ubuntu est introuvable dans WSL",
        'distro-unavailable': 'La distribution WSL ne démarre pas',
        'tmux-missing': 'tmux est absent de la distribution WSL',
      },
      commandsStep: 'Exécutez ces commandes, dans l\'ordre',
      restartHint: "L'installation de WSL peut demander de redémarrer Windows.",
      installButton: 'Installer pour moi',
      installIntro: "TermHub peut faire ces étapes à votre place. Rien ne démarre avant votre confirmation.",
      installWillDo: [
        "Installer WSL et Ubuntu depuis Microsoft (quelques centaines de Mo). Windows demande l'accord d'un administrateur et peut demander un redémarrage.",
        'Préparer Ubuntu avec un utilisateur Linux normal portant le nom de votre compte Windows.',
        'Installer tmux dans Ubuntu.',
      ],
      installConfirm: 'Confirmer et installer',
      installCancel: 'Annuler',
      installContinue: "Continuer l'installation",
      installRunning: 'Installation…',
      installSteps: { wsl: 'WSL', distro: 'Ubuntu', init: "Préparer Ubuntu", tmux: 'tmux' },
      installNeedsRestart: 'Redémarrage nécessaire',
      installFailed: "Installation interrompue",
      installMessages: {
        restart: 'Windows doit redémarrer pour terminer l\'activation de WSL. Redémarrez Windows, rouvrez TermHub puis cliquez sur « Continuer l\'installation ».',
        'step-wsl': "WSL n'a pas pu être installé (l'accord administrateur a été refusé, la virtualisation est désactivée ou le téléchargement a échoué). Rien d'autre n'a été modifié.",
        'step-distro': "Ubuntu n'a pas pu être installé (vérifiez votre connexion Internet). Rien d'autre n'a été modifié.",
        'step-init': "Ubuntu a été téléchargé mais n'a pas pu être initialisé. Redémarrez Windows puis réessayez.",
        'step-tmux': "tmux n'a pas pu être installé dans Ubuntu (vérifiez votre connexion Internet).",
        unexpected: "L'installation s'est arrêtée de façon inattendue. Rien d'autre n'a été modifié.",
        unsupported: "TermHub ne peut pas installer cette configuration seul. Utilisez plutôt les commandes affichées.",
        'still-incomplete': "L'installation est terminée mais la configuration reste incomplète. Utilisez plutôt les commandes affichées.",
      },
    },
  },

  copy: {
    copied: 'Copié',
    copyCommand: 'Copier la commande',
    failed: 'Échec de la copie : sélectionnez la commande et appuyez sur ⌘C.',
  },

  importDialog: {
    title: 'Importer vos projets et sessions depuis la version de développement ?',
    doneDescription: 'Vos projets et sessions sont maintenant dans cette app.',
    found: (counts: string) => `Trouvé dans la version de développement : ${counts}.`,
    reattachNote:
      'Les sessions tmux encore en cours se rattachent ; les autres sont listées comme interrompues.',
    copiedNote: "La base de données de développement est copiée ; elle n'est ni modifiée ni déplacée.",
    nothingReplaced: "Cette app n'a encore aucun projet, donc rien n'est remplacé.",
    noRestart:
      "Les sessions encore en cours dans tmux se rattachent après l'import. Aucune commande ni aucun agent n'est lancé.",
    done: 'Terminé',
    close: 'Fermer',
    notNow: 'Plus tard',
    importing: 'Import…',
    tryAgain: 'Réessayer',
    import: 'Importer',
  },
};
