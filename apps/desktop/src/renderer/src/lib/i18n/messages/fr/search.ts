import type { search as en } from '../en/search';

/**
 * Messages français : search (même forme que en/search.ts, vérifiée par TypeScript).
 * Les mots-clés des actions gardent aussi les mots anglais, pour que les deux
 * langues trouvent l'action.
 */
export const search: typeof en = {
  actions: {
    'new-session': {
      name: 'Nouvelle session…',
      keywords: 'créer, terminal, agent, create',
    },
    'new-project': { name: 'Nouveau projet…', keywords: 'créer, ajouter, dossier, create, add, folder' },
    'new-tab': { name: 'Nouvel onglet', keywords: 'espace de travail, ouvrir, workspace, open, tab' },
    'split-right': {
      name: 'Diviser à droite',
      keywords: 'volet, côte à côte, vertical, colonnes, pane, split',
    },
    'split-down': {
      name: 'Diviser vers le bas',
      keywords: 'volet, haut et bas, horizontal, lignes, pane, split',
    },
    'next-tab': { name: 'Onglet suivant', keywords: 'changer, onglets, tabs' },
    'previous-tab': { name: 'Onglet précédent', keywords: 'changer, onglets, tabs' },
    find: { name: 'Rechercher dans le terminal…', keywords: 'chercher, texte, find, search' },
    'clear-terminal': { name: 'Effacer le terminal', keywords: 'effacer, réinitialiser, écran, clear' },
    'open-changes': {
      name: 'Ouvrir Changements',
      keywords: 'git, diff, fichiers, modifiés, indexés, revue, changes, files',
    },
    'open-skills': {
      name: 'Ouvrir les skills',
      keywords: 'agents, skills, commandes, claude, codex, SKILL.md, commands',
    },
    'open-commands': {
      name: 'Ouvrir les commandes',
      keywords: 'agents, commandes, slash, options, cli, référence, claude, codex, termhub, commands, flags',
    },
    'inspect-session': {
      name: 'Inspecter la session active',
      keywords: 'inspecteur, session, tmux, agent, détails, lecture seule, statut, inspector',
    },
    settings: { name: 'Réglages', keywords: 'préférences, options, settings' },
    'keyboard-shortcuts': {
      name: 'Raccourcis clavier',
      keywords: 'touches, aide, réglages, shortcuts, keys',
    },
  },
  unlinkedKeywords: 'non liée, unlinked, tmux',
  /** components/search/CommandPalette.tsx */
  palette: {
    kind: {
      session: 'Session',
      unlinked: 'Non liée',
      project: 'Projet',
      action: 'Action',
      'settings-section': 'Réglages',
      'agent-command': 'Commande d’agent',
      skill: 'Skill',
    },
    source: {
      termhub: 'TermHub',
      tmux: 'tmux',
      'official-docs': 'Documentation officielle',
      'local-help': 'Aide locale',
      'local-file': 'Fichier local',
    },
    verification: {
      verified: 'Documentée',
      unverified: 'Non vérifiée',
      'version-unconfirmed': 'Version non confirmée',
      removed: 'Retirée',
      'requires-newer': 'Exige une version plus récente',
      'not-applicable': 'Sans objet',
    },
    commandCategory: {
      'cli-command': (agent: string) => `Commande CLI ${agent}`,
      'cli-option': (agent: string) => `Option ${agent}`,
      'slash-command': (agent: string) => `Commande ${agent}`,
      skill: (agent: string) => `Skill ${agent}`,
      workflow: (agent: string) => `Workflow ${agent}`,
      'termhub-action': (agent: string) => `Action ${agent}`,
    },
    skillCategory: 'Skill',
    settingsCategory: 'Réglages',
    localSkillDetail: (agent: string) => `Fichier de skill sur ce Mac · ${agent}`,
    inSessionHint: 'À taper dans la session de l’agent',
    sameNameAs: (other: string) => `Même nom que ${other}`,
    sameNameLocalSkill: 'un skill local',
    sameNameCatalogEntry: (syntax: string) => `l’entrée du catalogue ${syntax}`,
    hiddenMore: (count: number) => `${count} ${count === 1 ? 'résultat masqué' : 'résultats masqués'} de plus — affinez la recherche`,
    loading: { commands: 'Chargement des commandes des agents…', skills: 'Chargement des skills…' },
    error: {
      commands: 'Les commandes des agents n’ont pas pu être chargées. Dernières données affichées, le cas échéant.',
      skills: 'Les skills n’ont pas pu être chargés. Dernières données affichées, le cas échéant.',
    },
    hints: { openSheet: 'ouvrir la fiche', copySyntax: 'copier la syntaxe', openSection: 'ouvrir la section' },
    neverRuns: 'Sélectionner ne lance jamais une commande',
    copyFailed: 'La syntaxe n’a pas pu être copiée.',

    title: 'Rechercher',
    inputLabel: 'Rechercher des projets, sessions et actions',
    placeholder: 'Rechercher des projets, sessions et actions…',
    results: 'Résultats',
    noResults: (query: string) => `Aucun résultat pour « ${query} ».`,
    nothing: 'Rien à rechercher pour le moment.',
    navigate: 'naviguer',
    open: 'ouvrir',
    openTarget: (target: string) => `ouvrir ${target}`,
    clientAttached: 'Client attaché',
    noClientAttached: 'Aucun client attaché',
    unlinkedDetail: 'Session tmux non liée',
  },
};
