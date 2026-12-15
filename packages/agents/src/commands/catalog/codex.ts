/**
 * Codex CLI command catalog (static data, T3). Written from the official
 * Markdown page read on 2026-12-15 and compared with the top-level
 * `codex --help` of codex-cli 0.174.0-alpha.17. Summaries are our own words.
 * Validated by schema.ts (test: commands-catalog.test.ts).
 *
 * Global options: the official "Global flags" table is an interactive
 * component absent from the Markdown. Options the readable text describes are
 * `documented`; the others are `unknown`, summarised from the local help.
 * Subcommands the help lists without a documentation section (apply, cloud,
 * debug, exec-server, migrate-rollouts, migrate-nfs-db, help) are left to the
 * engine's "detected locally, not documented" path.
 */
import type {
  AgentCatalog,
  CatalogEntry,
  CommandCategory,
  CommandCondition,
  CommandEffect,
  CommandEffectNote,
  CommandParam,
  LocalizedText,
} from '@termhub/shared/commands';

const PAGE = 'https://learn.chatgpt.com/docs/developer-commands?surface=cli';

const t = (en: string, fr: string): LocalizedText => ({ en, fr });
const documented = (kind: CommandEffect): CommandEffectNote => ({ kind, basis: 'documented', note: null });
const inferred = (kind: CommandEffect, note: LocalizedText): CommandEffectNote => ({ kind, basis: 'inferred', note });
const condition = (kind: CommandCondition['kind'], note: LocalizedText): CommandCondition => ({ kind, note });
const param = (name: string, required: boolean, summary: LocalizedText | null = null): CommandParam => ({ name, required, summary });

interface Extra {
  aliases?: string[];
  syntax?: string;
  params?: CommandParam[];
  example?: string | null;
  conditions?: CommandCondition[];
  effects?: CommandEffectNote[];
  notes?: LocalizedText[];
  related?: string[];
}

function base(
  id: string,
  kind: CatalogEntry['kind'],
  category: CommandCategory,
  name: string,
  summary: LocalizedText,
  source: CatalogEntry['source'],
  extra: Extra,
): CatalogEntry {
  return {
    id,
    agent: 'codex',
    kind,
    category,
    name,
    aliases: extra.aliases ?? [],
    syntax: extra.syntax ?? name,
    summary,
    params: extra.params ?? [],
    example: extra.example ?? null,
    source,
    docStatus: 'documented',
    minVersion: null,
    removedIn: null,
    maturity: null,
    conditions: extra.conditions ?? [],
    effects: extra.effects ?? [],
    notes: extra.notes ?? [],
    helpMatch: null,
    related: extra.related ?? [],
  };
}

/** Slash command; `anchor`/`section` are the "Control your session with slash commands" subsection. */
function slash(
  name: string,
  category: CommandCategory,
  anchor: string,
  section: string,
  summary: LocalizedText,
  extra: Extra = {},
): CatalogEntry {
  return base(`cx.slash.${name.slice(1)}`, 'slash-command', category, name, summary, { url: `${PAGE}#${anchor}`, section }, extra);
}

/** CLI command from a `### codex …` detail section; `sub` is the first-level subcommand to look for in --help. */
function command(
  name: string,
  category: CommandCategory,
  anchor: string,
  section: string,
  summary: LocalizedText,
  sub: string | null,
  extra: Extra = {},
): CatalogEntry {
  const slug = name === 'codex' ? 'codex' : name.slice('codex '.length).replace(/ /g, '-');
  const entry = base(`cx.cmd.${slug}`, 'cli-command', category, name, summary, { url: `${PAGE}#${anchor}`, section }, extra);
  return { ...entry, helpMatch: sub === null ? null : { subcommand: sub } };
}

/** Global option described by the readable page text. */
function documentedOption(
  name: string,
  category: CommandCategory,
  anchor: string,
  section: string,
  summary: LocalizedText,
  extra: Extra = {},
): CatalogEntry {
  const entry = base(`cx.opt.${name.slice(2).toLowerCase()}`, 'cli-option', category, name, summary, { url: `${PAGE}#${anchor}`, section }, extra);
  return { ...entry, helpMatch: { option: name } };
}

const UNKNOWN_NOTE = t(
  'Summary based on the local help of codex-cli 0.174.0-alpha.17; the official table could not be read.',
  'Résumé fondé sur l’aide locale de codex-cli 0.174.0-alpha.17 ; le tableau officiel n’a pas pu être lu.',
);

/** Global option only listed in the unreadable "Global flags" table: summary from the local help. */
function unknownOption(name: string, category: CommandCategory, summary: LocalizedText, extra: Extra = {}): CatalogEntry {
  const entry = base(
    `cx.opt.${name.slice(2).toLowerCase()}`,
    'cli-option',
    category,
    name,
    summary,
    { url: `${PAGE}#global-flags`, section: 'Global flags (table not readable in the Markdown)' },
    { ...extra, notes: [UNKNOWN_NOTE, ...(extra.notes ?? [])] },
  );
  return { ...entry, docStatus: 'unknown', helpMatch: { option: name } };
}

const helpSays = (en: string, fr: string): LocalizedText => t(`Inferred from the local help line: ${en}`, `Déduit de la ligne d’aide locale : ${fr}`);

// ---------------------------------------------------------------------------
// Slash commands (table "Built-in slash commands")
// ---------------------------------------------------------------------------

const SLASH_COMMANDS: CatalogEntry[] = [
  slash(
    '/permissions',
    'permissions',
    'update-permissions-with-permissions',
    'Update permissions with /permissions',
    t(
      'Chooses what Codex may do without asking first, from approval presets or a named permission profile.',
      'Choisit ce que Codex peut faire sans demander, via un préréglage d’approbation ou un profil de permissions nommé.',
    ),
    {
      syntax: '/permissions <profile-id> [--approval-policy=<policy>] [--reviewer=user|auto_review]',
      params: [
        param('<profile-id>', false, t('Profile to select for this session; without it a picker opens.', 'Profil à sélectionner pour cette session ; sans lui, un sélecteur s’ouvre.')),
        param('[--approval-policy=<policy>]', false),
        param('[--reviewer=user|auto_review]', false),
      ],
      example: '/permissions :workspace --approval-policy=on-request --reviewer=user',
      effects: [documented('permissions')],
      related: ['cx.slash.approve', 'cx.opt.sandbox', 'cx.opt.ask-for-approval'],
    },
  ),
  slash(
    '/ide',
    'context',
    'include-ide-context-with-ide',
    'Include IDE context with /ide',
    t(
      'Adds the open files, the current selection and other IDE context to the next prompt.',
      'Ajoute au prochain prompt les fichiers ouverts, la sélection courante et le reste du contexte de l’IDE.',
    ),
  ),
  slash(
    '/config',
    'configuration',
    'change-terminal-preferences-with-config',
    'Change terminal preferences with /config',
    t(
      'Opens the terminal preferences to browse or search settings; changes are saved automatically.',
      'Ouvre les préférences du terminal pour parcourir ou chercher des réglages ; les changements sont enregistrés automatiquement.',
    ),
    { effects: [documented('config')], related: ['cx.slash.debug-config'] },
  ),
  slash(
    '/keymap',
    'interface',
    'remap-tui-shortcuts-with-keymap',
    'Remap TUI shortcuts with /keymap',
    t(
      'Inspects and changes the TUI keyboard shortcuts and writes custom bindings to config.toml.',
      'Inspecte et modifie les raccourcis clavier de la TUI et écrit les liaisons personnalisées dans config.toml.',
    ),
    { effects: [documented('config')] },
  ),
  slash(
    '/vim',
    'interface',
    'toggle-vim-mode-with-vim',
    'Toggle Vim mode with /vim',
    t('Turns Vim editing mode on or off in the composer for the current session.', 'Active ou désactive le mode d’édition Vim du compositeur pour la session courante.'),
    {
      notes: [
        t(
          'The default for new sessions comes from tui.vim_mode_default in config.toml, not from this command.',
          'La valeur par défaut des nouvelles sessions vient de tui.vim_mode_default dans config.toml, pas de cette commande.',
        ),
      ],
    },
  ),
  slash(
    '/setup-default-sandbox',
    'permissions',
    'set-up-the-elevated-windows-sandbox-with-setup-default-sandbox',
    'Set up the elevated Windows sandbox with /setup-default-sandbox',
    t(
      'Runs the administrator setup of the elevated Windows sandbox and selects the matching automatic approval preset.',
      'Lance la configuration administrateur du bac à sable Windows élevé et sélectionne le préréglage d’approbation automatique associé.',
    ),
    {
      conditions: [
        condition(
          'platform',
          t(
            'Windows only, shown when Codex is using the degraded restricted-token sandbox.',
            'Windows uniquement, affichée quand Codex utilise le bac à sable dégradé à jeton restreint.',
          ),
        ),
      ],
      effects: [documented('permissions')],
    },
  ),
  slash(
    '/agents',
    'sessions',
    'manage-chats-with-agents',
    'Manage chats with /agents',
    t('Opens the agent command center to find chats and switch between agents on the connected server.', 'Ouvre le centre de commande des agents pour retrouver des chats et passer d’un agent à l’autre sur le serveur connecté.'),
    {
      notes: [
        t(
          'The docs describe an experimental Cloud connection for eligible local sessions (macOS and Linux) behind features.tui_multi_backend.',
          'La documentation décrit une connexion Cloud expérimentale pour les sessions locales éligibles (macOS et Linux), derrière features.tui_multi_backend.',
        ),
      ],
      related: ['cx.cmd.agents', 'cx.slash.subagents'],
    },
  ),
  slash(
    '/subagents',
    'sessions',
    'switch-agent-threads-with-subagents',
    'Switch agent threads with /subagents',
    t('Switches the active thread to a subagent so its work can be inspected or continued.', 'Bascule le fil actif vers un sous-agent pour inspecter ou poursuivre son travail.'),
    { related: ['cx.slash.agents'] },
  ),
  slash(
    '/apps',
    'extensions',
    'browse-apps-with-apps',
    'Browse apps with /apps',
    t('Lists apps (connectors) and inserts the chosen one into the composer as a $app-slug mention.', 'Liste les apps (connecteurs) et insère celle choisie dans le compositeur sous forme de mention $app-slug.'),
  ),
  slash(
    '/plugins',
    'extensions',
    'browse-plugins-with-plugins',
    'Browse plugins with /plugins',
    t(
      'Opens the plugin browser to review installed and discoverable plugins and toggle installed ones.',
      'Ouvre le navigateur de plugins pour examiner les plugins installés ou disponibles et activer ou désactiver ceux installés.',
    ),
    { related: ['cx.cmd.plugin'] },
  ),
  slash(
    '/hooks',
    'extensions',
    'view-and-manage-lifecycle-hooks-with-hooks',
    'View and manage lifecycle hooks with /hooks',
    t(
      'Opens the hook browser to review lifecycle hooks and trust, disable or re-enable non-managed ones.',
      'Ouvre le navigateur de hooks pour examiner les hooks de cycle de vie et approuver, désactiver ou réactiver ceux non gérés.',
    ),
    {
      effects: [
        inferred(
          'permissions',
          t(
            'The docs say it trusts or disables hooks, which decides whether those hooks may run.',
            'La documentation indique qu’elle approuve ou désactive des hooks, ce qui décide s’ils peuvent s’exécuter.',
          ),
        ),
      ],
      notes: [t('Managed hooks cannot be disabled from this browser.', 'Les hooks gérés ne peuvent pas être désactivés depuis ce navigateur.')],
      related: ['cx.opt.dangerously-bypass-hook-trust'],
    },
  ),
  slash(
    '/clear',
    'sessions',
    'clear-the-terminal-and-start-a-new-chat-with-clear',
    'Clear the terminal and start a new chat with /clear',
    t('Clears the terminal and the visible transcript, then starts a fresh chat in the same CLI session.', 'Efface le terminal et la transcription visible, puis démarre un nouveau chat dans la même session CLI.'),
    {
      example: '/clear release prep',
      notes: [
        t(
          'Unlike Ctrl+L, which only clears the view, /clear starts a new chat; both are disabled while a task runs.',
          'Contrairement à Ctrl+L, qui n’efface que l’affichage, /clear démarre un nouveau chat ; les deux sont désactivés pendant une tâche.',
        ),
      ],
      related: ['cx.slash.new'],
    },
  ),
  slash(
    '/rename',
    'sessions',
    'rename-the-current-chat-with-rename',
    'Rename the current chat with /rename',
    t('Gives the current chat a new saved name without touching its transcript.', 'Donne un nouveau nom enregistré au chat courant sans modifier sa transcription.'),
    {
      syntax: '/rename <name>',
      params: [param('<name>', false, t('New name; without it a naming prompt opens.', 'Nouveau nom ; sans lui, une invite de saisie s’ouvre.'))],
    },
  ),
  slash(
    '/archive',
    'sessions',
    'archive-the-current-session-with-archive',
    'Archive the current session with /archive',
    t(
      'Archives the current session after confirmation, hiding it from active lists while keeping its transcript.',
      'Archive la session courante après confirmation : elle disparaît des listes actives mais sa transcription est conservée.',
    ),
    {
      notes: [
        t(
          'A running turn is stopped before archiving; without a shared server, Codex exits afterwards.',
          'Un tour en cours est arrêté avant l’archivage ; sans serveur partagé, Codex se ferme ensuite.',
        ),
      ],
      related: ['cx.cmd.archive', 'cx.cmd.unarchive', 'cx.slash.delete'],
    },
  ),
  slash(
    '/delete',
    'sessions',
    'delete-the-current-session-with-delete',
    'Delete the current session with /delete',
    t(
      'Permanently deletes the current session, its saved side chats and spawned descendant sessions, after confirmation.',
      'Supprime définitivement la session courante, ses chats annexes enregistrés et les sessions descendantes, après confirmation.',
    ),
    {
      conditions: [condition('other', t('Unavailable while a chat is running or inside a side chat.', 'Indisponible pendant l’exécution d’un chat ou dans un chat annexe.'))],
      effects: [documented('destructive')],
      related: ['cx.cmd.delete', 'cx.slash.archive'],
    },
  ),
  slash(
    '/compact',
    'context',
    'keep-transcripts-lean-with-compact',
    'Keep transcripts lean with /compact',
    t('Replaces earlier turns with a summary to free context while keeping the key details.', 'Remplace les tours précédents par un résumé pour libérer du contexte tout en gardant l’essentiel.'),
    { related: ['cx.slash.recap'] },
  ),
  slash(
    '/copy',
    'interface',
    'copy-the-latest-response-with-copy',
    'Copy the latest response with /copy',
    t('Copies the whole latest completed response, one of its code blocks or a quote.', 'Copie la dernière réponse terminée en entier, l’un de ses blocs de code ou une citation.'),
    { notes: [t('Ctrl+O copies the latest completed response directly.', 'Ctrl+O copie directement la dernière réponse terminée.')] },
  ),
  slash(
    '/diff',
    'git-review',
    'review-changes-with-diff',
    'Review changes with /diff',
    t('Shows the Git diff, including staged and unstaged changes and untracked files.', 'Affiche le diff Git, y compris les changements indexés ou non et les fichiers non suivis.'),
    { effects: [documented('read-only')], related: ['cx.slash.review'] },
  ),
  slash(
    '/exit',
    'sessions',
    'exit-the-cli-with-quit-or-exit',
    'Exit the CLI with /quit or /exit',
    t('Leaves the CLI; another spelling of /quit.', 'Quitte la CLI ; autre écriture de /quit.'),
    {
      notes: [t('Codex exits immediately: save or commit important work first.', 'Codex se ferme immédiatement : enregistrez ou committez le travail important avant.')],
      related: ['cx.slash.quit'],
    },
  ),
  slash(
    '/experimental',
    'configuration',
    'toggle-experimental-features-with-experimental',
    'Toggle experimental features with /experimental',
    t('Turns experimental features on or off and saves the choice to config, applied after a restart.', 'Active ou désactive des fonctions expérimentales et enregistre le choix dans la config, appliqué après redémarrage.'),
    { effects: [documented('config')], related: ['cx.cmd.features'] },
  ),
  slash(
    '/approve',
    'permissions',
    'approve-an-auto-review-denial-with-approve',
    'Approve an auto review denial with /approve',
    t('Lets Codex retry once an action that the automatic reviewer recently denied, after confirmation.', 'Permet à Codex de réessayer une fois une action récemment refusée par la revue automatique, après confirmation.'),
    { effects: [documented('permissions')], related: ['cx.slash.permissions'] },
  ),
  slash(
    '/memories',
    'context',
    'configure-memories-with-memories',
    'Configure memories with /memories',
    t('Chooses whether Codex uses existing memories, generates new ones, or keeps memory off for future sessions.', 'Choisit si Codex utilise les mémoires existantes, en génère de nouvelles ou garde la mémoire désactivée pour les prochaines sessions.'),
    { effects: [documented('config')] },
  ),
  slash(
    '/skills',
    'extensions',
    'use-skills-with-skills',
    'Use skills with /skills',
    t('Picks a local skill whose context is inserted so the next request follows its instructions.', 'Choisit une skill locale dont le contexte est inséré pour que la prochaine requête suive ses instructions.'),
  ),
  slash(
    '/import',
    'configuration',
    'import-claude-code-or-cursor-setup-with-import',
    'Import Claude Code or Cursor setup with /import',
    t('Migrates Claude Code or Cursor setup, project files or recent chats into Codex.', 'Migre la configuration, les fichiers de projet ou les chats récents de Claude Code ou Cursor vers Codex.'),
    {
      effects: [documented('config'), documented('files')],
      notes: [
        t(
          'Looks for up to 50 chats from the last 30 days; with a daemon or remote server, files are read and written on that machine.',
          'Recherche jusqu’à 50 chats des 30 derniers jours ; avec un démon ou un serveur distant, les fichiers sont lus et écrits sur cette machine.',
        ),
      ],
    },
  ),
  slash(
    '/feedback',
    'diagnostics',
    'send-feedback-with-feedback',
    'Send feedback with /feedback',
    t('Sends feedback, optionally with logs, or saves a diagnostic ZIP on a local connection.', 'Envoie un retour, avec ou sans journaux, ou enregistre un ZIP de diagnostic sur une connexion locale.'),
    { effects: [documented('files')] },
  ),
  slash(
    '/init',
    'context',
    'generate-agentsmd-with-init',
    'Generate AGENTS.md with /init',
    t('Creates an AGENTS.md scaffold in the current directory for persistent instructions.', 'Crée un squelette AGENTS.md dans le dossier courant pour des instructions persistantes.'),
    { effects: [documented('files')] },
  ),
  slash(
    '/logout',
    'account',
    'sign-out-with-logout',
    'Sign out with /logout',
    t('Signs out of Codex by clearing the local credentials of the current user session.', 'Déconnecte Codex en effaçant les identifiants locaux de la session utilisateur courante.'),
    {
      effects: [
        documented('account'),
        inferred('destructive', t('The docs say it clears local credentials; you must sign in again afterwards.', 'La documentation indique qu’elle efface les identifiants locaux ; il faut se reconnecter ensuite.')),
      ],
      related: ['cx.cmd.logout'],
    },
  ),
  slash(
    '/mcp',
    'extensions',
    'list-mcp-tools-with-mcp',
    'List MCP tools with /mcp',
    t('Lists the configured MCP servers and tools Codex can call in this session.', 'Liste les serveurs et outils MCP configurés que Codex peut appeler dans cette session.'),
    {
      example: '/mcp verbose',
      effects: [documented('account')],
      notes: [
        t(
          '/mcp verbose adds server diagnostics; /mcp login <name> signs in to a configured MCP server.',
          '/mcp verbose ajoute des diagnostics serveur ; /mcp login <name> connecte à un serveur MCP configuré.',
        ),
      ],
      related: ['cx.cmd.mcp'],
    },
  ),
  slash(
    '/mention',
    'context',
    'highlight-files-with-mention',
    'Highlight files with /mention',
    t('Attaches a file or folder to the chat so later turns refer to it directly.', 'Joint un fichier ou un dossier au chat pour que les tours suivants s’y réfèrent directement.'),
    { example: '/mention src/lib/api.ts' },
  ),
  slash(
    '/model',
    'models',
    'set-the-active-model-with-model',
    'Set the active model with /model',
    t('Chooses the active model and, when supported, its reasoning effort and speed tier.', 'Choisit le modèle actif et, si possible, son effort de raisonnement et son niveau de vitesse.'),
    {
      syntax: '/model [model] [--reasoning=<level>] [--speed=<tier>]',
      params: [param('[model]', false), param('[--reasoning=<level>]', false), param('[--speed=<tier>]', false)],
      example: '/model --reasoning=high',
      conditions: [condition('plan', t('The picker shows only the models available to your account and workspace.', 'Le sélecteur n’affiche que les modèles disponibles pour votre compte et votre espace de travail.'))],
      related: ['cx.opt.model', 'cx.slash.fast'],
    },
  ),
  slash(
    '/presets',
    'other',
    'reuse-prompts-and-commands-with-presets',
    'Reuse prompts and commands with /presets',
    t('Saves prompts or slash commands in numbered slots and runs them again.', 'Enregistre des prompts ou des commandes slash dans des emplacements numérotés et les relance.'),
  ),
  slash(
    '/fast',
    'models',
    'toggle-fast-mode-with-fast',
    'Toggle Fast mode with /fast',
    t('Turns the current model’s Fast service tier on or off and saves the selection.', 'Active ou désactive le niveau de service Fast du modèle courant et enregistre le choix.'),
    {
      conditions: [condition('other', t('Shown only when the current model advertises a Fast tier.', 'Affichée seulement si le modèle courant propose un niveau Fast.'))],
      effects: [documented('config')],
      related: ['cx.slash.model'],
    },
  ),
  slash(
    '/daybreak',
    'models',
    'toggle-daybreak',
    'Toggle Daybreak',
    t('Turns Daybreak on or off for the chat and saves it as the default for future chats.', 'Active ou désactive Daybreak pour le chat et l’enregistre comme valeur par défaut des prochains chats.'),
    {
      conditions: [
        condition('provider', t('Requires the OpenAI provider.', 'Nécessite le fournisseur OpenAI.')),
        condition('plan', t('Your account and model must have Daybreak access.', 'Votre compte et votre modèle doivent avoir accès à Daybreak.')),
      ],
      effects: [documented('config')],
    },
  ),
  slash(
    '/voice',
    'interface',
    'talk-to-codex-with-voice',
    'Talk to Codex with /voice',
    t('Starts or stops a voice conversation; mute, stop and settings variants exist.', 'Démarre ou arrête une conversation vocale ; des variantes mute, stop et settings existent.'),
    {
      example: '/voice mute',
      conditions: [condition('other', t('Only when the CLI build and the session support voice.', 'Seulement si la version de la CLI et la session prennent en charge la voix.'))],
      notes: [t('F8 also starts or stops voice.', 'F8 démarre ou arrête aussi la voix.')],
    },
  ),
  slash(
    '/plan',
    'sessions',
    'switch-to-plan-mode-with-plan',
    'Switch to plan mode with /plan',
    t('Puts the active chat in plan mode, optionally with an inline prompt as the first planning request.', 'Passe le chat actif en mode plan, avec en option un prompt en ligne comme première demande de planification.'),
    {
      example: '/plan Propose a migration plan for this service',
      conditions: [condition('other', t('Temporarily unavailable while Codex is working.', 'Temporairement indisponible pendant que Codex travaille.'))],
    },
  ),
  slash(
    '/goal',
    'sessions',
    'set-or-view-a-task-goal-with-goal',
    'Set or view a task goal with /goal',
    t('Sets, views, edits, pauses, resumes or clears a goal attached to the active chat.', 'Définit, affiche, modifie, met en pause, reprend ou efface un objectif attaché au chat actif.'),
    {
      syntax: '/goal <objective>',
      params: [param('<objective>', false, t('Goal text, at most 4,000 characters; without it the current goal is shown.', 'Texte de l’objectif, 4 000 caractères au plus ; sans lui, l’objectif courant est affiché.'))],
      example: '/goal Finish the migration and keep tests green',
      notes: [t('Sub-actions: /goal edit, /goal pause, /goal resume, /goal clear.', 'Sous-actions : /goal edit, /goal pause, /goal resume, /goal clear.')],
    },
  ),
  slash(
    '/ps',
    'sessions',
    'check-background-terminals-with-ps',
    'Check background terminals with /ps',
    t('Shows each background terminal’s command with up to three recent output lines.', 'Affiche la commande de chaque terminal d’arrière-plan avec jusqu’à trois lignes de sortie récentes.'),
    {
      effects: [documented('read-only')],
      notes: [t('Background terminals appear when unified_exec is in use; otherwise the list may be empty.', 'Les terminaux d’arrière-plan apparaissent avec unified_exec ; sinon la liste peut être vide.')],
      related: ['cx.slash.stop'],
    },
  ),
  slash(
    '/stop',
    'sessions',
    'stop-background-terminals-with-stop',
    'Stop background terminals with /stop',
    t('Stops every background terminal started by the current session.', 'Arrête tous les terminaux d’arrière-plan lancés par la session courante.'),
    {
      effects: [
        inferred(
          'destructive',
          t('Stopping the background terminals interrupts the commands still running in them.', 'Arrêter les terminaux d’arrière-plan interrompt les commandes qui y tournent encore.'),
        ),
      ],
      aliases: ['/clean'],
      related: ['cx.slash.ps'],
    },
  ),
  slash(
    '/fork',
    'sessions',
    'fork-the-current-chat-with-fork',
    'Fork the current chat with /fork',
    t('Clones the current chat into a new one with a fresh ID, leaving the original untouched.', 'Clone le chat courant dans un nouveau chat avec un nouvel identifiant, sans toucher à l’original.'),
    { related: ['cx.cmd.fork'] },
  ),
  slash(
    '/app',
    'sessions',
    'continue-in-the-desktop-app-with-app',
    'Continue in the desktop app with /app',
    t('Opens the current session in the ChatGPT desktop app to continue there.', 'Ouvre la session courante dans l’application de bureau ChatGPT pour y continuer.'),
    {
      conditions: [condition('platform', t('macOS and Windows; the desktop app must be installed and running.', 'macOS et Windows ; l’application de bureau doit être installée et lancée.'))],
      related: ['cx.cmd.app'],
    },
  ),
  slash(
    '/side',
    'sessions',
    'start-a-side-chat-with-side',
    'Start a side chat with /side',
    t('Opens a separate side chat for a focused follow-up while the main chat continues.', 'Ouvre un chat annexe séparé pour une question ciblée pendant que le chat principal continue.'),
    {
      aliases: ['/btw'],
      example: '/side Check whether this plan has an obvious risk',
      conditions: [condition('other', t('Unavailable inside another side chat and during review mode.', 'Indisponible dans un autre chat annexe et en mode revue.'))],
      notes: [t('Side chats are temporary by default.', 'Les chats annexes sont temporaires par défaut.')],
    },
  ),
  slash(
    '/raw',
    'interface',
    'toggle-raw-scrollback-with-raw',
    'Toggle raw scrollback with /raw',
    t('Toggles raw scrollback mode so terminal selection and copying are more direct.', 'Bascule le défilement brut pour une sélection et une copie plus directes dans le terminal.'),
    { example: '/raw on', notes: [t('Also bound to Alt+R by default.', 'Également lié à Alt+R par défaut.')] },
  ),
  slash(
    '/resume',
    'sessions',
    'resume-a-saved-chat-with-resume',
    'Resume a saved chat with /resume',
    t('Opens a picker to reload a saved chat’s transcript and continue it.', 'Ouvre un sélecteur pour recharger la transcription d’un chat enregistré et le poursuivre.'),
    { related: ['cx.cmd.resume'] },
  ),
  slash(
    '/new',
    'sessions',
    'start-a-new-chat-with-new',
    'Start a new chat with /new',
    t('Starts a fresh chat in the same CLI session without clearing the terminal view.', 'Démarre un nouveau chat dans la même session CLI sans effacer l’affichage du terminal.'),
    { example: '/new bug bash', related: ['cx.slash.clear'] },
  ),
  slash(
    '/quit',
    'sessions',
    'exit-the-cli-with-quit-or-exit',
    'Exit the CLI with /quit or /exit',
    t('Leaves the CLI.', 'Quitte la CLI.'),
    {
      notes: [t('Codex exits immediately: save or commit important work first.', 'Codex se ferme immédiatement : enregistrez ou committez le travail important avant.')],
      related: ['cx.slash.exit'],
    },
  ),
  slash(
    '/review',
    'git-review',
    'ask-for-a-working-tree-review-with-review',
    'Ask for a working tree review with /review',
    t('Asks Codex to review the working tree, focusing on behavior changes and missing tests.', 'Demande à Codex de relire l’arbre de travail, en se concentrant sur les changements de comportement et les tests manquants.'),
    {
      notes: [t('Uses the session model unless review_model is set in config.toml.', 'Utilise le modèle de la session sauf si review_model est défini dans config.toml.')],
      related: ['cx.cmd.review', 'cx.slash.diff'],
    },
  ),
  slash(
    '/status',
    'diagnostics',
    'inspect-the-session-with-status',
    'Inspect the session with /status',
    t('Prints the active model, approval policy, writable roots and token usage of the session.', 'Affiche le modèle actif, la politique d’approbation, les racines accessibles en écriture et l’usage de jetons de la session.'),
    { effects: [documented('read-only')], related: ['cx.slash.debug-config'] },
  ),
  slash(
    '/usage',
    'account',
    'view-account-usage-with-usage',
    'View account usage with /usage',
    t('Shows account token activity or redeems an available earned rate-limit reset.', 'Affiche l’activité de jetons du compte ou utilise une réinitialisation de limite disponible.'),
    {
      example: '/usage daily',
      conditions: [condition('other', t('Requires Codex service account auth; otherwise a sign-in requirement is shown.', 'Nécessite une authentification de compte de service Codex ; sinon une demande de connexion s’affiche.'))],
      effects: [documented('account')],
    },
  ),
  slash(
    '/debug-config',
    'diagnostics',
    'inspect-config-layers-with-debug-config',
    'Inspect config layers with /debug-config',
    t('Prints the config layer order, on/off state and policy sources to explain effective settings.', 'Affiche l’ordre des couches de configuration, leur état et les sources de politiques pour expliquer les réglages effectifs.'),
    { effects: [documented('read-only')], related: ['cx.slash.status', 'cx.slash.config'] },
  ),
  slash(
    '/statusline',
    'interface',
    'configure-footer-items-with-statusline',
    'Configure footer items with /statusline',
    t('Picks and orders the footer status-line items and persists them to config.toml.', 'Choisit et ordonne les éléments de la ligne d’état du pied de page et les enregistre dans config.toml.'),
    {
      example: '/statusline model project-name',
      effects: [documented('config')],
      notes: [
        t(
          'Listing items inline sets the footer for this session only; /statusline --clear hides all items for the session.',
          'Lister des éléments en ligne ne règle le pied de page que pour la session ; /statusline --clear masque tout pour la session.',
        ),
      ],
      related: ['cx.slash.title'],
    },
  ),
  slash(
    '/title',
    'interface',
    'configure-terminal-title-items-with-title',
    'Configure terminal title items with /title',
    t('Picks and orders the terminal window or tab title items and persists them to config.toml.', 'Choisit et ordonne les éléments du titre de fenêtre ou d’onglet et les enregistre dans config.toml.'),
    {
      example: '/title project-name model',
      effects: [documented('config')],
      notes: [
        t(
          'Listing items inline sets the title for this session only; /title --clear clears the items for the session.',
          'Lister des éléments en ligne ne règle le titre que pour la session ; /title --clear les efface pour la session.',
        ),
      ],
      related: ['cx.slash.statusline'],
    },
  ),
  slash(
    '/theme',
    'interface',
    'choose-a-syntax-theme-with-theme',
    'Choose a syntax theme with /theme',
    t('Previews and saves a syntax-highlighting theme to config.toml.', 'Prévisualise et enregistre un thème de coloration syntaxique dans config.toml.'),
    { effects: [documented('config')] },
  ),
  slash(
    '/pets',
    'interface',
    'choose-a-terminal-pet-with-pets',
    'Choose a terminal pet with /pets',
    t('Chooses a built-in or custom terminal pet, or hides it, and keeps the selection.', 'Choisit un compagnon de terminal intégré ou personnalisé, ou le masque, et conserve le choix.'),
    { aliases: ['/pet'], example: '/pets off', effects: [documented('config')] },
  ),
  slash(
    '/tui',
    'interface',
    'choose-the-terminal-mode-with-tui',
    'Choose the terminal mode with /tui',
    t('Saves scrollback or fullscreen terminal mode for the next launch.', 'Enregistre le mode terminal (défilement ou plein écran) pour le prochain lancement.'),
    {
      effects: [documented('config')],
      notes: [t('Takes effect after restarting Codex; launch overrides such as --no-alt-screen still apply.', 'Prend effet après redémarrage de Codex ; les options de lancement comme --no-alt-screen s’appliquent toujours.')],
      related: ['cx.opt.no-alt-screen'],
    },
  ),
  slash(
    '/export',
    'sessions',
    'export-a-conversation-with-export',
    'Export a conversation with /export',
    t('Exports the complete conversation as Markdown to the clipboard or to a file.', 'Exporte la conversation complète en Markdown vers le presse-papiers ou un fichier.'),
    {
      example: '/export session.md',
      effects: [documented('files')],
      notes: [t('Wait for the current turn to finish before exporting.', 'Attendez la fin du tour en cours avant d’exporter.')],
    },
  ),
  slash(
    '/recap',
    'context',
    'summarize-the-chat-with-recap',
    'Summarize the chat with /recap',
    t('Generates a summary of the conversation without compacting its context.', 'Génère un résumé de la conversation sans compacter son contexte.'),
    { related: ['cx.slash.compact'] },
  ),
  slash(
    '/cd',
    'sessions',
    'change-directories-with-cd',
    'Change directories with /cd',
    t('Moves the chat to another working directory, or to the home directory without an argument.', 'Déplace le chat vers un autre dossier de travail, ou vers le dossier personnel sans argument.'),
    {
      syntax: '/cd <path>',
      params: [param('<path>', false, t('Target directory; without it the home directory is used.', 'Dossier cible ; sans lui, le dossier personnel est utilisé.'))],
      conditions: [
        condition('other', t('Requires an idle primary session with no queued input or background terminals.', 'Nécessite une session principale inactive, sans saisie en attente ni terminal d’arrière-plan.')),
      ],
      related: ['cx.slash.pwd', 'cx.opt.cd'],
    },
  ),
  slash(
    '/pwd',
    'sessions',
    'change-directories-with-cd',
    'Change directories with /cd',
    t('Shows the working directory used by the active session.', 'Affiche le dossier de travail utilisé par la session active.'),
    { aliases: ['/cwd'], effects: [documented('read-only')], related: ['cx.slash.cd'] },
  ),
  slash(
    '/worktree',
    'git-review',
    'continue-in-a-worktree-with-worktree',
    'Continue in a worktree with /worktree',
    t('Creates a managed Git worktree and starts or continues a chat in it; can also browse existing worktrees.', 'Crée un worktree Git géré et y démarre ou poursuit un chat ; permet aussi de parcourir les worktrees existants.'),
    {
      conditions: [
        condition('other', t('Requires a local Git repository with worktree support; unavailable while a task runs.', 'Nécessite un dépôt Git local avec prise en charge des worktrees ; indisponible pendant une tâche.')),
      ],
      effects: [documented('files')],
      related: ['cx.opt.worktree'],
    },
  ),
  slash(
    '/daemon',
    'maintenance',
    'manage-the-background-server-with-daemon',
    'Manage the background server with /daemon',
    t('Shows the background server connection and offers to update or restart a local server owned by Codex.', 'Affiche la connexion au serveur d’arrière-plan et propose de mettre à jour ou redémarrer un serveur local géré par Codex.'),
    {
      effects: [
        inferred(
          'destructive',
          t(
            'The docs say confirming an update exits Codex and a restart may interrupt active or queued work in other chats.',
            'La documentation indique que confirmer une mise à jour ferme Codex et qu’un redémarrage peut interrompre le travail en cours ou en attente d’autres chats.',
          ),
        ),
        inferred('files', t('The docs say it can install the latest stable release for the local server.', 'La documentation indique qu’elle peut installer la dernière version stable pour le serveur local.')),
      ],
      notes: [t('For a remote connection, manage the server on its host.', 'Pour une connexion distante, gérez le serveur sur sa machine.')],
      related: ['cx.opt.no-daemon'],
    },
  ),
  slash(
    '/warnings',
    'diagnostics',
    'inspect-warnings-with-warnings',
    'Inspect warnings with /warnings',
    t('Shows the warnings retained during the session with their diagnostic details.', 'Affiche les avertissements conservés pendant la session avec leurs détails de diagnostic.'),
    { effects: [documented('read-only')] },
  ),
];

// ---------------------------------------------------------------------------
// CLI commands ("Command details" sections)
// ---------------------------------------------------------------------------

const COMMANDS: CatalogEntry[] = [
  command(
    'codex',
    'sessions',
    'codex-interactive',
    'codex (interactive)',
    t('Launches the interactive terminal UI; accepts the global flags and image attachments.', 'Lance l’interface terminal interactive ; accepte les options globales et des images jointes.'),
    null,
    {
      notes: [
        t(
          'Web search defaults to cached mode; --remote connects the TUI to an app server.',
          'La recherche web est en mode cache par défaut ; --remote connecte la TUI à un serveur d’application.',
        ),
      ],
      related: ['cx.opt.search', 'cx.opt.remote'],
    },
  ),
  command(
    'codex agents',
    'sessions',
    'codex-agents',
    'codex agents',
    t('Opens the command center to browse chats and switch between agents on a shared server.', 'Ouvre le centre de commande pour parcourir les chats et passer d’un agent à l’autre sur un serveur partagé.'),
    'agents',
    {
      notes: [t('Accepts --remote and --cd; does not support --no-daemon.', 'Accepte --remote et --cd ; ne prend pas en charge --no-daemon.')],
      related: ['cx.slash.agents'],
    },
  ),
  command(
    'codex queue',
    'sessions',
    'codex-queue',
    'codex queue',
    t('Queues a text message for an existing session, optionally resuming it.', 'Met en file un message texte pour une session existante, avec reprise de celle-ci en option.'),
    'queue',
    {
      example: 'codex queue --thread <SESSION_ID> --message "Run the remaining checks"',
      notes: [
        t(
          '--resume needs a running local daemon or a server selected with --remote; if resuming fails, it warns and still exits successfully.',
          '--resume exige un démon local actif ou un serveur choisi avec --remote ; si la reprise échoue, un avertissement s’affiche et la sortie reste un succès.',
        ),
      ],
    },
  ),
  command(
    'codex app-server',
    'other',
    'codex-app-server',
    'codex app-server',
    t('Starts the Codex app server locally, mainly for development and debugging.', 'Démarre localement le serveur d’application Codex, surtout pour le développement et le débogage.'),
    'app-server',
    {
      notes: [
        t('The docs say it may change without notice.', 'La documentation indique qu’il peut changer sans préavis.'),
        t(
          '--listen chooses the transport (stdio://, ws://, unix://); --stdio is an alias of the stdio transport.',
          '--listen choisit le transport (stdio://, ws://, unix://) ; --stdio est un alias du transport stdio.',
        ),
      ],
      related: ['cx.cmd.remote-control', 'cx.cmd.debug-app-server-send-message-v2'],
    },
  ),
  command(
    'codex remote-control',
    'cloud',
    'codex-remote-control',
    'codex remote-control',
    t('Starts remote control through the managed background server, with start, stop and pair actions.', 'Lance le contrôle à distance via le serveur d’arrière-plan géré, avec les actions start, stop et pair.'),
    'remote-control',
    {
      effects: [
        inferred(
          'cloud',
          t('It enables remote control of the local app-server daemon for managed remote clients.', 'Elle active le contrôle à distance du démon app-server local pour des clients distants gérés.'),
        ),
      ],
      notes: [
        t(
          '--no-daemon applies only to the bare command; pair prints a short-lived pairing code; --json gives machine-readable output.',
          '--no-daemon ne s’applique qu’à la commande seule ; pair affiche un code d’appairage temporaire ; --json donne une sortie lisible par machine.',
        ),
      ],
      related: ['cx.cmd.app-server'],
    },
  ),
  command(
    'codex app',
    'other',
    'codex-app',
    'codex app',
    t('Launches the ChatGPT desktop app from the terminal, or its installer when it is missing.', 'Lance l’application de bureau ChatGPT depuis le terminal, ou son installateur si elle est absente.'),
    'app',
    {
      conditions: [condition('platform', t('macOS or Windows; on Windows the workspace path is printed instead of opened.', 'macOS ou Windows ; sous Windows, le chemin de l’espace de travail est affiché au lieu d’être ouvert.'))],
      related: ['cx.slash.app'],
    },
  ),
  command(
    'codex debug app-server send-message-v2',
    'diagnostics',
    'codex-debug-app-server-send-message-v2',
    'codex debug app-server send-message-v2',
    t('Sends one message through the app server V2 thread flow with the built-in test client to inspect the protocol.', 'Envoie un message via le flux de fils V2 du serveur d’application avec le client de test intégré pour inspecter le protocole.'),
    null,
    { related: ['cx.cmd.app-server'] },
  ),
  command(
    'codex debug models',
    'diagnostics',
    'codex-debug-models',
    'codex debug models',
    t('Prints the raw model catalog seen by Codex as JSON.', 'Affiche en JSON le catalogue brut des modèles vu par Codex.'),
    null,
    {
      effects: [documented('read-only')],
      notes: [t('--bundled shows only the catalog shipped with the binary, without a remote refresh.', '--bundled n’affiche que le catalogue fourni avec le binaire, sans actualisation distante.')],
    },
  ),
  command(
    'codex debug prompt-input',
    'diagnostics',
    'codex-debug-prompt-input',
    'codex debug prompt-input',
    t('Renders the exact prompt input list the model sees, as JSON.', 'Restitue en JSON la liste exacte des entrées de prompt vue par le modèle.'),
    null,
    { effects: [documented('read-only')] },
  ),
  command(
    'codex review',
    'git-review',
    'codex-review',
    'codex review',
    t('Runs a non-interactive code review of one target or with custom instructions.', 'Lance une revue de code non interactive sur une cible ou avec des instructions personnalisées.'),
    'review',
    {
      notes: [
        t(
          '--uncommitted, --base, --commit and a custom prompt are mutually exclusive; --title only goes with --commit.',
          '--uncommitted, --base, --commit et un prompt personnalisé s’excluent ; --title ne s’emploie qu’avec --commit.',
        ),
      ],
      related: ['cx.slash.review'],
    },
  ),
  command(
    'codex archive',
    'sessions',
    'codex-archive-and-codex-unarchive',
    'codex archive and codex unarchive',
    t('Archives a saved session by ID or name, hiding it from the picker without deleting the transcript.', 'Archive une session enregistrée par identifiant ou nom, la retirant du sélecteur sans supprimer la transcription.'),
    'archive',
    {
      syntax: 'codex archive <SESSION>',
      params: [param('<SESSION>', true, t('Session ID or name; IDs take precedence.', 'Identifiant ou nom de session ; les identifiants priment.'))],
      notes: [t('Codex also tries to archive the subagent sessions it spawned.', 'Codex tente aussi d’archiver les sessions de sous-agents qu’il a lancées.')],
      related: ['cx.cmd.unarchive', 'cx.slash.archive'],
    },
  ),
  command(
    'codex unarchive',
    'sessions',
    'codex-archive-and-codex-unarchive',
    'codex archive and codex unarchive',
    t('Restores an archived session by ID or name.', 'Restaure une session archivée par identifiant ou nom.'),
    'unarchive',
    {
      syntax: 'codex unarchive <SESSION>',
      params: [param('<SESSION>', true, t('Session ID or name; IDs take precedence.', 'Identifiant ou nom de session ; les identifiants priment.'))],
      notes: [t('Codex also tries to restore the subagent sessions it spawned.', 'Codex tente aussi de restaurer les sessions de sous-agents qu’il a lancées.')],
      related: ['cx.cmd.archive'],
    },
  ),
  command(
    'codex delete',
    'sessions',
    'codex-delete',
    'codex delete',
    t('Permanently deletes a saved session and its transcript by ID or name.', 'Supprime définitivement une session enregistrée et sa transcription, par identifiant ou nom.'),
    'delete',
    {
      syntax: 'codex delete <SESSION>',
      params: [param('<SESSION>', true, t('Session ID or name.', 'Identifiant ou nom de session.'))],
      example: 'codex delete <SESSION_UUID> --force',
      effects: [documented('destructive')],
      notes: [
        t(
          '--force works only with a session UUID; named sessions still ask for confirmation.',
          '--force ne fonctionne qu’avec un UUID de session ; les sessions nommées demandent toujours confirmation.',
        ),
      ],
      related: ['cx.slash.delete', 'cx.cmd.archive'],
    },
  ),
  command(
    'codex completion',
    'interface',
    'codex-completion',
    'codex completion',
    t('Generates shell completion scripts to redirect to the right location.', 'Génère des scripts d’autocomplétion pour le shell, à rediriger vers le bon emplacement.'),
    'completion',
    { example: 'codex completion zsh > "${fpath[1]}/_codex"' },
  ),
  command(
    'codex doctor',
    'diagnostics',
    'codex-doctor',
    'codex doctor',
    t(
      'Produces a local diagnostic report on installation, config, auth, runtime, Git, terminal, app server and threads.',
      'Produit un rapport de diagnostic local sur l’installation, la config, l’authentification, l’exécution, Git, le terminal, le serveur et les fils.',
    ),
    'doctor',
  ),
  command(
    'codex features',
    'configuration',
    'codex-features',
    'codex features',
    t('Manages feature flags stored in $CODEX_HOME/config.toml; enable and disable persist for future sessions.', 'Gère les drapeaux de fonctions stockés dans $CODEX_HOME/config.toml ; enable et disable persistent pour les prochaines sessions.'),
    'features',
    {
      effects: [documented('config')],
      notes: [t('Does not accept --profile.', 'N’accepte pas --profile.')],
      related: ['cx.slash.experimental', 'cx.opt.enable', 'cx.opt.disable'],
    },
  ),
  command(
    'codex exec',
    'prompt-output',
    'codex-exec',
    'codex exec',
    t('Runs Codex non-interactively for scripts or CI, with resume and fork subcommands.', 'Exécute Codex sans interaction pour des scripts ou la CI, avec les sous-commandes resume et fork.'),
    'exec',
    {
      aliases: ['codex e'],
      example: 'codex exec --worktree "implement the next step"',
      notes: [
        t(
          'A prompt is required with images, --output-schema, --output-last-message or --ephemeral.',
          'Un prompt est requis avec des images, --output-schema, --output-last-message ou --ephemeral.',
        ),
        t(
          '--worktree needs local execution and cannot be combined with resume, review, --ephemeral or --ignore-user-config.',
          '--worktree exige une exécution locale et ne se combine pas avec resume, review, --ephemeral ou --ignore-user-config.',
        ),
      ],
    },
  ),
  command(
    'codex execpolicy',
    'permissions',
    'codex-execpolicy',
    'codex execpolicy',
    t('Checks execpolicy rule files and reports the strictest decision and matching rules as JSON.', 'Vérifie des fichiers de règles execpolicy et rapporte en JSON la décision la plus stricte et les règles correspondantes.'),
    'execpolicy',
    {
      notes: [
        t('The docs say the command is currently in preview.', 'La documentation indique que la commande est actuellement en préversion.'),
        t(
          'Used as codex execpolicy check with one or more --rules; --pretty formats the output. Not listed by the local top-level help.',
          'S’utilise via codex execpolicy check avec un ou plusieurs --rules ; --pretty met en forme la sortie. Absente de l’aide locale de premier niveau.',
        ),
      ],
    },
  ),
  command(
    'codex login',
    'account',
    'codex-login',
    'codex login',
    t('Authenticates the CLI with a ChatGPT account, an API key or an access token.', 'Authentifie la CLI avec un compte ChatGPT, une clé d’API ou un jeton d’accès.'),
    'login',
    {
      effects: [documented('account')],
      notes: [
        t(
          'Without flags it opens a browser for ChatGPT OAuth; codex login status exits with 0 when credentials are present.',
          'Sans option, il ouvre un navigateur pour l’OAuth ChatGPT ; codex login status renvoie 0 si des identifiants sont présents.',
        ),
      ],
      related: ['cx.cmd.logout'],
    },
  ),
  command(
    'codex logout',
    'account',
    'codex-logout',
    'codex logout',
    t('Removes the saved credentials for both API key and ChatGPT authentication.', 'Supprime les identifiants enregistrés, pour la clé d’API comme pour l’authentification ChatGPT.'),
    'logout',
    {
      effects: [
        documented('account'),
        inferred('destructive', t('The docs say it removes the saved credentials; you must sign in again afterwards.', 'La documentation indique qu’elle supprime les identifiants enregistrés ; il faut se reconnecter ensuite.')),
      ],
      related: ['cx.cmd.login', 'cx.slash.logout'],
    },
  ),
  command(
    'codex mcp',
    'extensions',
    'codex-mcp',
    'codex mcp',
    t('Manages the MCP server entries stored in ~/.codex/config.toml, over stdio or streamable HTTP.', 'Gère les entrées de serveurs MCP stockées dans ~/.codex/config.toml, en stdio ou HTTP streamable.'),
    'mcp',
    {
      effects: [documented('config'), documented('account')],
      notes: [
        t(
          'OAuth login and logout only work with streamable HTTP servers that support OAuth.',
          'Les actions OAuth login et logout ne fonctionnent qu’avec des serveurs HTTP streamable qui prennent en charge OAuth.',
        ),
      ],
      related: ['cx.slash.mcp'],
    },
  ),
  command(
    'codex plugin',
    'extensions',
    'codex-plugin',
    'codex plugin',
    t('Installs, lists and removes plugins from the configured marketplaces.', 'Installe, liste et supprime des plugins depuis les marketplaces configurées.'),
    'plugin',
    {
      effects: [
        inferred('files', t('The docs say it installs and removes plugins, which reports an installed path.', 'La documentation indique qu’elle installe et supprime des plugins, avec un chemin d’installation rapporté.')),
      ],
      notes: [t('add, list and remove accept --json.', 'add, list et remove acceptent --json.')],
      related: ['cx.cmd.plugin-marketplace', 'cx.slash.plugins'],
    },
  ),
  command(
    'codex plugin marketplace',
    'extensions',
    'codex-plugin-marketplace',
    'codex plugin marketplace',
    t('Manages the plugin marketplace sources Codex can browse and install from.', 'Gère les sources de marketplaces de plugins que Codex peut parcourir et utiliser pour installer.'),
    null,
    {
      effects: [
        inferred(
          'files',
          t('The docs say add can check out Git-backed marketplace repositories (with --ref and --sparse).', 'La documentation indique que add peut extraire des dépôts Git de marketplace (avec --ref et --sparse).'),
        ),
      ],
      notes: [
        t(
          'Sources: GitHub owner/repo[@ref], HTTP(S) or SSH Git URLs, or local marketplace roots; add, list, upgrade and remove accept --json.',
          'Sources : GitHub owner/repo[@ref], URL Git HTTP(S) ou SSH, ou dossiers racines locaux ; add, list, upgrade et remove acceptent --json.',
        ),
      ],
      related: ['cx.cmd.plugin'],
    },
  ),
  {
    ...command(
      'codex mcp-server',
      'extensions',
      'codex-mcp-server',
      'codex mcp-server',
      t('Former command that ran Codex as an MCP server; the docs point to the Codex app server instead.', 'Ancienne commande qui exécutait Codex comme serveur MCP ; la documentation renvoie vers le serveur d’application Codex.'),
      null,
      {
        notes: [
          t(
            'The docs say this command and the standalone codex-mcp-server binary have been removed, without giving a version.',
            'La documentation indique que cette commande et le binaire autonome codex-mcp-server ont été supprimés, sans préciser de version.',
          ),
        ],
        related: ['cx.cmd.app-server'],
      },
    ),
    docStatus: 'removed',
  },
  command(
    'codex resume',
    'sessions',
    'codex-resume',
    'codex resume',
    t('Continues an interactive session by ID or the most recent one, with model and sandbox overrides.', 'Reprend une session interactive par identifiant ou la plus récente, avec des surcharges de modèle et de bac à sable.'),
    'resume',
    {
      notes: [
        t(
          '--last is scoped to the current directory unless --all; --worktree is not accepted; tui.resume_cwd avoids the directory prompt.',
          '--last se limite au dossier courant sauf avec --all ; --worktree n’est pas accepté ; tui.resume_cwd évite la question sur le dossier.',
        ),
      ],
      related: ['cx.slash.resume', 'cx.cmd.fork'],
    },
  ),
  command(
    'codex fork',
    'sessions',
    'codex-fork',
    'codex fork',
    t('Forks a previous interactive session into a new chat, from the picker or with --last.', 'Duplique une session interactive précédente dans un nouveau chat, via le sélecteur ou avec --last.'),
    'fork',
    {
      notes: [
        t(
          'Forking into a managed worktree needs an explicit session ID and local execution (no --last, no picker).',
          'Dupliquer vers un worktree géré exige un identifiant de session explicite et une exécution locale (ni --last, ni sélecteur).',
        ),
      ],
      related: ['cx.slash.fork', 'cx.cmd.resume'],
    },
  ),
  command(
    'codex sandbox',
    'permissions',
    'codex-sandbox',
    'codex sandbox',
    t('Runs a command under the same sandbox policies Codex uses internally (macOS, Linux, Windows).', 'Exécute une commande avec les mêmes politiques de bac à sable que Codex en interne (macOS, Linux, Windows).'),
    'sandbox',
    {
      effects: [
        inferred('permissions', t('The command it runs is restricted by the Codex sandbox policies.', 'La commande lancée est restreinte par les politiques de bac à sable de Codex.')),
        documented('destructive'),
      ],
      notes: [
        t(
          'codex sandbox uninstall, run as administrator, removes the machine-wide Windows sandbox accounts and network rules.',
          'codex sandbox uninstall, lancé en administrateur, supprime les comptes et règles réseau du bac à sable Windows au niveau machine.',
        ),
      ],
      related: ['cx.opt.sandbox'],
    },
  ),
  command(
    'codex update',
    'maintenance',
    'codex-update',
    'codex update',
    t('Checks for and applies a Codex CLI update when the installed release supports self-update.', 'Recherche et applique une mise à jour de la CLI Codex si la version installée sait se mettre à jour.'),
    'update',
    {
      effects: [inferred('files', t('Applying an update replaces the installed Codex CLI.', 'Appliquer une mise à jour remplace la CLI Codex installée.'))],
      notes: [t('Debug builds only print a message asking for a release build.', 'Les versions de débogage affichent seulement un message demandant une version publiée.')],
    },
  ),
];

// ---------------------------------------------------------------------------
// Global options (top-level `codex --help`)
// ---------------------------------------------------------------------------

const OPTIONS: CatalogEntry[] = [
  unknownOption(
    '--config',
    'configuration',
    t('Overrides one configuration value for this invocation, taking precedence over config.toml.', 'Surcharge une valeur de configuration pour cette invocation, en priorité sur config.toml.'),
    {
      aliases: ['-c'],
      syntax: '--config <key=value>',
      params: [param('<key=value>', true, t('Dotted key; the value is parsed as TOML.', 'Clé pointée ; la valeur est lue comme du TOML.'))],
      notes: [
        t(
          'The section "How to read this reference" says -c key=value overrides take precedence for that invocation; it does not name the long form.',
          'La section « How to read this reference » indique que les surcharges -c key=value priment pour cette invocation ; elle ne nomme pas la forme longue.',
        ),
      ],
    },
  ),
  unknownOption(
    '--enable',
    'configuration',
    t('Turns a feature on for this run; can be repeated.', 'Active une fonction pour cette exécution ; option répétable.'),
    { syntax: '--enable <FEATURE>', params: [param('<FEATURE>', true)], related: ['cx.cmd.features', 'cx.opt.disable'] },
  ),
  unknownOption(
    '--disable',
    'configuration',
    t('Turns a feature off for this run; can be repeated.', 'Désactive une fonction pour cette exécution ; option répétable.'),
    { syntax: '--disable <FEATURE>', params: [param('<FEATURE>', true)], related: ['cx.cmd.features', 'cx.opt.enable'] },
  ),
  documentedOption(
    '--remote',
    'sessions',
    'codex-interactive',
    'codex (interactive)',
    t('Connects the TUI to an app server over ws://, wss:// or a Unix socket.', 'Connecte la TUI à un serveur d’application via ws://, wss:// ou un socket Unix.'),
    { syntax: '--remote <ADDR>', params: [param('<ADDR>', true)], related: ['cx.opt.remote-auth-token-env', 'cx.cmd.app-server'] },
  ),
  documentedOption(
    '--remote-auth-token-env',
    'sessions',
    'codex-interactive',
    'codex (interactive)',
    t('Names the environment variable holding the bearer token for a remote app server.', 'Indique la variable d’environnement contenant le jeton bearer pour un serveur d’application distant.'),
    { syntax: '--remote-auth-token-env <ENV_VAR>', params: [param('<ENV_VAR>', true)], related: ['cx.opt.remote'] },
  ),
  unknownOption(
    '--strict-config',
    'configuration',
    t('Fails when config.toml contains fields this version does not recognize.', 'Échoue si config.toml contient des champs inconnus de cette version.'),
  ),
  unknownOption(
    '--cloud',
    'cloud',
    t('Opens the session on Codex Cloud.', 'Ouvre la session sur Codex Cloud.'),
    {
      effects: [inferred('cloud', helpSays('"Open the session on Codex Cloud".', '« Open the session on Codex Cloud ».'))],
      related: ['cx.opt.env'],
    },
  ),
  unknownOption(
    '--env',
    'cloud',
    t('Selects a saved Cloud environment for a thread started with --cloud.', 'Choisit un environnement Cloud enregistré pour un fil démarré avec --cloud.'),
    {
      syntax: '--env <ENV_ID>',
      params: [param('<ENV_ID>', true)],
      effects: [inferred('cloud', helpSays('it applies to threads started with --cloud.', 'elle s’applique aux fils démarrés avec --cloud.'))],
      related: ['cx.opt.cloud'],
    },
  ),
  unknownOption(
    '--image',
    'prompt-output',
    t('Attaches one or more images to the initial prompt.', 'Joint une ou plusieurs images au prompt initial.'),
    {
      aliases: ['-i'],
      syntax: '--image <FILE>...',
      params: [param('<FILE>...', true)],
      notes: [t('The docs mention --image only for codex exec fork.', 'La documentation ne mentionne --image que pour codex exec fork.')],
    },
  ),
  unknownOption(
    '--model',
    'models',
    t('Sets the model the agent uses.', 'Définit le modèle utilisé par l’agent.'),
    { aliases: ['-m'], syntax: '--model <MODEL>', params: [param('<MODEL>', true)], related: ['cx.slash.model'] },
  ),
  unknownOption(
    '--oss',
    'models',
    t('Uses the open-source provider.', 'Utilise le fournisseur open source.'),
    {
      notes: [
        t(
          'The readable docs only cite it as an example of a global flag propagating to a command (codex exec --oss).',
          'La documentation lisible ne la cite que comme exemple d’option globale propagée à une commande (codex exec --oss).',
        ),
      ],
      related: ['cx.opt.local-provider'],
    },
  ),
  unknownOption(
    '--local-provider',
    'models',
    t('Chooses the local provider (lmstudio or ollama) used with --oss.', 'Choisit le fournisseur local (lmstudio ou ollama) utilisé avec --oss.'),
    { syntax: '--local-provider <OSS_PROVIDER>', params: [param('<OSS_PROVIDER>', true)], related: ['cx.opt.oss'] },
  ),
  unknownOption(
    '--profile',
    'configuration',
    t('Layers a named profile config file from $CODEX_HOME on top of the user config.', 'Superpose un fichier de configuration de profil nommé, dans $CODEX_HOME, à la configuration utilisateur.'),
    {
      aliases: ['-p'],
      syntax: '--profile <CONFIG_PROFILE_V2>',
      params: [param('<CONFIG_PROFILE_V2>', true)],
      notes: [t('The docs say codex features does not accept --profile.', 'La documentation indique que codex features n’accepte pas --profile.')],
    },
  ),
  documentedOption(
    '--sandbox',
    'permissions',
    'flag-combinations-and-safety-tips',
    'Flag combinations and safety tips',
    t('Selects the sandbox policy for model-generated shell commands (read-only, workspace-write, danger-full-access).', 'Choisit la politique de bac à sable des commandes shell générées par le modèle (read-only, workspace-write, danger-full-access).'),
    {
      aliases: ['-s'],
      syntax: '--sandbox <SANDBOX_MODE>',
      params: [param('<SANDBOX_MODE>', true)],
      effects: [documented('permissions')],
      notes: [
        t(
          'The docs recommend workspace-write for unattended local work and --add-dir over danger-full-access.',
          'La documentation recommande workspace-write pour le travail local sans surveillance et --add-dir plutôt que danger-full-access.',
        ),
      ],
      related: ['cx.opt.ask-for-approval', 'cx.opt.add-dir', 'cx.slash.permissions', 'cx.cmd.sandbox'],
    },
  ),
  unknownOption(
    '--approve-for-me',
    'permissions',
    t('Sends approval requests to automatic review, using the workspace-write sandbox.', 'Confie les demandes d’approbation à la revue automatique, avec le bac à sable workspace-write.'),
    {
      effects: [
        inferred('permissions', helpSays('approval requests go through automatic review with the workspace-write sandbox.', 'les demandes d’approbation passent par la revue automatique avec le bac à sable workspace-write.')),
      ],
      related: ['cx.opt.ask-for-approval', 'cx.slash.approve'],
    },
  ),
  documentedOption(
    '--dangerously-bypass-approvals-and-sandbox',
    'permissions',
    'flag-combinations-and-safety-tips',
    'Flag combinations and safety tips',
    t('Skips every confirmation prompt and runs commands without any sandbox.', 'Supprime toutes les demandes de confirmation et exécute les commandes sans bac à sable.'),
    {
      effects: [documented('permissions')],
      notes: [
        t(
          'The docs advise against it unless you are inside a dedicated sandbox VM; the local help calls it extremely dangerous.',
          'La documentation la déconseille hors d’une VM bac à sable dédiée ; l’aide locale la qualifie d’extrêmement dangereuse.',
        ),
      ],
      related: ['cx.opt.sandbox', 'cx.opt.ask-for-approval'],
    },
  ),
  unknownOption(
    '--dangerously-bypass-hook-trust',
    'permissions',
    t('Runs enabled hooks without requiring persisted hook trust for this invocation.', 'Exécute les hooks activés sans exiger leur approbation enregistrée, pour cette invocation.'),
    {
      effects: [
        inferred('permissions', helpSays('hooks run without persisted trust; the help marks it DANGEROUS.', 'les hooks s’exécutent sans approbation enregistrée ; l’aide la marque DANGEROUS.')),
      ],
      related: ['cx.slash.hooks'],
    },
  ),
  documentedOption(
    '--cd',
    'sessions',
    'codex-resume',
    'codex resume',
    t('Sets the directory the agent uses as its working root.', 'Définit le dossier que l’agent utilise comme racine de travail.'),
    {
      aliases: ['-C'],
      syntax: '--cd <DIR>',
      params: [param('<DIR>', true)],
      notes: [
        t(
          'With codex resume, an explicit --cd overrides tui.resume_cwd; codex agents uses it for new remote tasks.',
          'Avec codex resume, un --cd explicite prime sur tui.resume_cwd ; codex agents l’utilise pour les nouvelles tâches distantes.',
        ),
      ],
      related: ['cx.slash.cd'],
    },
  ),
  unknownOption(
    '--worktree',
    'git-review',
    t('Runs the session in a new managed Git worktree.', 'Exécute la session dans un nouveau worktree Git géré.'),
    {
      notes: [
        t(
          'The readable docs describe --worktree for codex exec and codex fork, and say codex resume does not accept it.',
          'La documentation lisible décrit --worktree pour codex exec et codex fork, et indique que codex resume ne l’accepte pas.',
        ),
      ],
      related: ['cx.slash.worktree'],
    },
  ),
  documentedOption(
    '--add-dir',
    'permissions',
    'flag-combinations-and-safety-tips',
    'Flag combinations and safety tips',
    t('Gives Codex write access to additional directories beside the main workspace.', 'Donne à Codex un accès en écriture à des dossiers supplémentaires en plus de l’espace de travail principal.'),
    {
      syntax: '--add-dir <DIR>',
      params: [param('<DIR>', true)],
      effects: [documented('permissions')],
      notes: [t('The docs prefer it to forcing --sandbox danger-full-access.', 'La documentation la préfère au forçage de --sandbox danger-full-access.')],
      related: ['cx.opt.sandbox'],
    },
  ),
  documentedOption(
    '--ask-for-approval',
    'permissions',
    'codex-interactive',
    'codex (interactive)',
    t('Sets when the model must get human approval before running a command (for example on-request or never).', 'Définit quand le modèle doit obtenir une approbation humaine avant d’exécuter une commande (par exemple on-request ou never).'),
    {
      aliases: ['-a'],
      syntax: '--ask-for-approval <APPROVAL_POLICY>',
      params: [param('<APPROVAL_POLICY>', true)],
      effects: [inferred('permissions', helpSays('it configures when human approval is required before a command runs.', 'elle règle quand une approbation humaine est requise avant une commande.'))],
      notes: [
        t(
          'The docs suggest --sandbox workspace-write --ask-for-approval on-request for low-friction local work.',
          'La documentation suggère --sandbox workspace-write --ask-for-approval on-request pour un travail local fluide.',
        ),
      ],
      related: ['cx.opt.sandbox', 'cx.opt.approve-for-me', 'cx.slash.permissions'],
    },
  ),
  documentedOption(
    '--search',
    'other',
    'codex-interactive',
    'codex (interactive)',
    t('Switches web search from the default cached mode to live browsing.', 'Fait passer la recherche web du mode cache par défaut à la navigation en direct.'),
    { notes: [t('The local help says the web search tool then needs no per-call approval.', 'L’aide locale indique que l’outil de recherche web ne demande alors pas d’approbation à chaque appel.')] },
  ),
  documentedOption(
    '--no-alt-screen',
    'interface',
    'choose-the-terminal-mode-with-tui',
    'Choose the terminal mode with /tui',
    t('Disables the alternate screen so the TUI runs inline and keeps terminal scrollback.', 'Désactive l’écran alternatif : la TUI s’exécute en ligne et conserve l’historique du terminal.'),
    {
      notes: [t('The docs say this launch override still applies over the mode saved with /tui.', 'La documentation indique que cette option de lancement prime toujours sur le mode enregistré avec /tui.')],
      related: ['cx.slash.tui'],
    },
  ),
  unknownOption(
    '--no-daemon',
    'sessions',
    t('Runs without the shared background server, even if it is already running.', 'S’exécute sans le serveur d’arrière-plan partagé, même s’il tourne déjà.'),
    {
      notes: [t('The docs say codex agents does not support --no-daemon.', 'La documentation indique que codex agents ne prend pas en charge --no-daemon.')],
      related: ['cx.slash.daemon'],
    },
  ),
  unknownOption(
    '--help',
    'other',
    t('Prints the help; -h gives a summary.', 'Affiche l’aide ; -h en donne un résumé.'),
    { aliases: ['-h'], effects: [inferred('read-only', helpSays('"Print help".', '« Print help ».'))] },
  ),
  unknownOption(
    '--version',
    'other',
    t('Prints the installed version.', 'Affiche la version installée.'),
    { aliases: ['-V'], effects: [inferred('read-only', helpSays('"Print version".', '« Print version ».'))] },
  ),
];

export const CODEX_CATALOG: AgentCatalog = {
  meta: {
    agent: 'codex',
    verifiedOn: '2026-12-15',
    localVersionAtVerification: '0.174.0-alpha.17',
    docs: [
      {
        url: 'https://learn.chatgpt.com/docs/developer-commands?surface=cli',
        title: 'Developer commands',
        verifiedOn: '2026-12-15',
        docVersion: null,
        sha256: 'a6bd6590d8cab3bec8514de1d5e04b97f38ef28a7924f2bab6c1a4314c73e03b',
        gaps: [
          {
            en: 'The "Global flags" and "Command overview" (maturity) tables are interactive components absent from the Markdown.',
            fr: 'Les tableaux « Global flags » et « Command overview » (maturité) sont des composants interactifs absents du Markdown.',
          },
        ],
      },
    ],
  },
  entries: [...COMMANDS, ...OPTIONS, ...SLASH_COMMANDS],
};
