/** Claude Code catalog — built-in commands, bundled skills and workflows (page commands). Static data; see claude-code.ts. */
import type {
  AvailabilityCondition,
  CatalogEntry,
  CommandCategory,
  CommandCondition,
  CommandEffect,
  CommandEffectNote,
  CommandParam,
  LocalizedText,
} from "@termhub/shared/commands";

const SOURCE = {
  url: "https://code.claude.com/docs/en/commands#all-commands",
  section: "All commands",
} as const;

const t = (en: string, fr: string): LocalizedText => ({ en, fr });
const p = (
  name: string,
  required: boolean,
  summary: LocalizedText | null = null,
): CommandParam => ({ name, required, summary });
const doc = (
  kind: CommandEffect,
  note: LocalizedText | null = null,
): CommandEffectNote => ({ kind, basis: "documented", note });
const inferred = (
  kind: CommandEffect,
  note: LocalizedText,
): CommandEffectNote => ({ kind, basis: "inferred", note });
const cond = (
  kind: AvailabilityCondition,
  en: string,
  fr: string,
): CommandCondition => ({ kind, note: t(en, fr) });

/** Shared condition notes (same wording on every row that states them). */
const FEATURE_FLAGS = cond(
  "env",
  "Requires feature-flag fetching (not turned off through environment variables).",
  "Nécessite la récupération des feature flags (non désactivée par variable d’environnement).",
);
const NO_ARTIFACT_PROVIDERS = cond(
  "provider",
  "Unavailable on Amazon Bedrock, Google Cloud’s Agent Platform, Microsoft Foundry and Claude Platform on AWS (no artifacts there).",
  "Indisponible sur Amazon Bedrock, Agent Platform de Google Cloud, Microsoft Foundry et Claude Platform sur AWS (pas d’artefacts).",
);
const SUBSCRIPTION = cond(
  "plan",
  "Requires a Claude subscription.",
  "Nécessite un abonnement Claude.",
);

interface EntryInput {
  id: string;
  kind: CatalogEntry["kind"];
  category: CommandCategory;
  name: string;
  syntax: string;
  summary: LocalizedText;
  aliases?: string[];
  params?: CommandParam[];
  example?: string | null;
  docStatus?: CatalogEntry["docStatus"];
  minVersion?: string | null;
  removedIn?: string | null;
  conditions?: CommandCondition[];
  effects?: CommandEffectNote[];
  notes?: LocalizedText[];
  related?: string[];
}

function entry(input: EntryInput): CatalogEntry {
  return {
    id: input.id,
    agent: "claude-code",
    kind: input.kind,
    category: input.category,
    name: input.name,
    aliases: input.aliases ?? [],
    syntax: input.syntax,
    summary: input.summary,
    params: input.params ?? [],
    example: input.example ?? null,
    source: { ...SOURCE },
    docStatus: input.docStatus ?? "documented",
    minVersion: input.minVersion ?? null,
    removedIn: input.removedIn ?? null,
    maturity: null,
    conditions: input.conditions ?? [],
    effects: input.effects ?? [],
    notes: input.notes ?? [],
    helpMatch: null,
    related: input.related ?? [],
  };
}

const slash = (input: Omit<EntryInput, "kind">): CatalogEntry =>
  entry({ ...input, kind: "slash-command" });
const skill = (input: Omit<EntryInput, "kind">): CatalogEntry =>
  entry({ ...input, kind: "skill" });
const workflow = (input: Omit<EntryInput, "kind">): CatalogEntry =>
  entry({ ...input, kind: "workflow" });

export const CLAUDE_CODE_SESSION_ENTRIES: CatalogEntry[] = [
  slash({
    id: "cc.slash.access",
    category: "account",
    name: "/access",
    syntax: "/access",
    summary: t(
      "Shows a read-only list of the verification programs your account belongs to.",
      "Affiche en lecture seule la liste des programmes de vérification auxquels votre compte appartient.",
    ),
    conditions: [SUBSCRIPTION],
    effects: [doc("read-only")],
    minVersion: "2.1.334",
  }),
  slash({
    id: "cc.slash.add-dir",
    category: "context",
    name: "/add-dir",
    syntax: "/add-dir <path>",
    summary: t(
      "Adds another working directory that Claude can access during the session.",
      "Ajoute un autre répertoire de travail auquel Claude peut accéder pendant la session.",
    ),
    params: [p("<path>", true)],
    effects: [doc("permissions")],
    notes: [
      t(
        "Most .claude/ configuration is not discovered from the added directory, and most network paths cannot be added.",
        "La plupart de la configuration .claude/ n’est pas découverte dans le répertoire ajouté, et la plupart des chemins réseau sont refusés.",
      ),
      t(
        "DirectoryAdded hooks run after a successful add.",
        "Les hooks DirectoryAdded s’exécutent après un ajout réussi.",
      ),
    ],
    related: ["cc.slash.cd", "cc.opt.add-dir"],
  }),
  slash({
    id: "cc.slash.advisor",
    category: "models",
    name: "/advisor",
    syntax: "/advisor [model|off]",
    summary: t(
      "Turns the advisor tool on or off; it consults a second model for guidance during a task.",
      "Active ou désactive l’outil advisor, qui consulte un second modèle pour guider une tâche.",
    ),
    params: [p("[model|off]", false)],
    conditions: [
      cond(
        "other",
        "The fable advisor requires Fable access.",
        "L’advisor fable nécessite un accès à Fable.",
      ),
    ],
    notes: [
      t(
        "Passing the model or off as an argument without an interactive terminal or over Remote Control requires v2.1.260 or later.",
        "Passer le modèle ou off en argument sans terminal interactif ou via Remote Control nécessite la v2.1.260 ou ultérieure.",
      ),
    ],
    related: ["cc.opt.advisor"],
  }),
  slash({
    id: "cc.slash.agents",
    category: "extensions",
    name: "/agents",
    syntax: "/agents",
    summary: t(
      "Prints a reminder on how to create or manage subagents (ask Claude or edit the agents folders).",
      "Affiche un rappel pour créer ou gérer des sous-agents (demander à Claude ou modifier les dossiers agents).",
    ),
    effects: [doc("read-only")],
    notes: [
      t(
        "On v2.1.197 and earlier it opened an interactive interface for managing subagents.",
        "Jusqu’à la v2.1.197, il ouvrait une interface interactive de gestion des sous-agents.",
      ),
    ],
  }),
  skill({
    id: "cc.skill.artifact-capabilities",
    category: "extensions",
    name: "/artifact-capabilities",
    syntax: "/artifact-capabilities",
    summary: t(
      "Loads the reference of runtime capabilities a published artifact can use, including those your account has.",
      "Charge la référence des capacités d’exécution utilisables par un artefact publié, dont celles de votre compte.",
    ),
    conditions: [
      cond(
        "other",
        "Offered in some sessions that have artifacts.",
        "Proposé dans certaines sessions disposant des artefacts.",
      ),
    ],
  }),
  skill({
    id: "cc.skill.artifact-diagramming",
    category: "extensions",
    name: "/artifact-diagramming",
    syntax: "/artifact-diagramming",
    summary: t(
      "Loads guidance for drawing legible inline SVG diagrams in artifacts.",
      "Charge des consignes pour dessiner des diagrammes SVG lisibles dans les artefacts.",
    ),
    minVersion: "2.1.221",
    conditions: [
      cond(
        "other",
        "Offered in some sessions that have artifacts.",
        "Proposé dans certaines sessions disposant des artefacts.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.artifacts",
    category: "extensions",
    name: "/artifacts",
    syntax: "/artifacts",
    summary: t(
      "Lists your artifacts and those shared with you, to attach one, open it in the browser or copy its link.",
      "Liste vos artefacts et ceux partagés avec vous, pour en joindre un, l’ouvrir dans le navigateur ou copier son lien.",
    ),
    conditions: [
      cond(
        "other",
        "Available where artifacts are available.",
        "Disponible là où les artefacts le sont.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.auto-mode-setup",
    category: "permissions",
    name: "/auto-mode-setup",
    syntax: "/auto-mode-setup",
    summary: t(
      "Drafts auto mode environment entries from your project and recent sessions, then saves them after review.",
      "Rédige les entrées d’environnement du mode auto à partir du projet et des sessions récentes, puis les enregistre après relecture.",
    ),
    effects: [
      doc(
        "config",
        t(
          "The reviewed draft is saved to your user settings.",
          "Le brouillon relu est enregistré dans vos réglages utilisateur.",
        ),
      ),
    ],
    notes: [
      t(
        "Minimum version depends on the plan: v2.1.228 on Pro, Max, Ultra or Team (v2.1.233 on native Windows); v2.1.283 on Enterprise or with a Console API key.",
        "La version minimale dépend de l’offre : v2.1.228 sur Pro, Max, Ultra ou Team (v2.1.233 sous Windows natif) ; v2.1.283 sur Enterprise ou avec une clé API Console.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.autocompact",
    category: "context",
    name: "/autocompact",
    syntax: "/autocompact [auto|<tokens>]",
    summary: t(
      "Sets how full the context window gets before automatic compaction; without argument shows the current window.",
      "Règle le remplissage du contexte avant compaction automatique ; sans argument, affiche le seuil actuel.",
    ),
    params: [p("[auto|<tokens>]", false)],
    example: null,
    minVersion: "2.1.221",
    effects: [
      doc(
        "config",
        t(
          "The value is saved to user settings.",
          "La valeur est enregistrée dans les réglages utilisateur.",
        ),
      ),
    ],
    related: ["cc.slash.compact", "cc.opt.autocompact"],
  }),
  slash({
    id: "cc.slash.autofix-pr",
    category: "cloud",
    name: "/autofix-pr",
    syntax: "/autofix-pr [prompt]",
    summary: t(
      "Starts a cloud session that watches the current branch’s PR and pushes fixes for CI failures and review comments.",
      "Lance une session cloud qui surveille la PR de la branche courante et pousse des correctifs pour la CI et les revues.",
    ),
    params: [p("[prompt]", false)],
    example: "/autofix-pr only fix lint and type errors",
    conditions: [
      cond(
        "other",
        "Requires the gh CLI and access to cloud sessions.",
        "Nécessite la CLI gh et l’accès aux sessions cloud.",
      ),
    ],
    effects: [
      doc(
        "cloud",
        t(
          "The cloud session pushes fixes to the pull request.",
          "La session cloud pousse des correctifs sur la pull request.",
        ),
      ),
    ],
  }),
  slash({
    id: "cc.slash.background",
    category: "sessions",
    name: "/background",
    aliases: ["/bg"],
    syntax: "/background [prompt]",
    summary: t(
      "Detaches the current session to keep running as a background agent and frees the terminal.",
      "Détache la session courante pour qu’elle continue comme agent d’arrière-plan et libère le terminal.",
    ),
    params: [p("[prompt]", false)],
    related: ["cc.slash.fork", "cc.cmd.agents"],
  }),
  skill({
    id: "cc.skill.batch",
    category: "git-review",
    name: "/batch",
    syntax: "/batch <instruction>",
    summary: t(
      "Splits a large codebase change into independent units and runs each in its own worktree subagent after approval.",
      "Découpe un grand changement en unités indépendantes, chacune traitée par un sous-agent dans son worktree après validation.",
    ),
    params: [p("<instruction>", true)],
    example: "/batch migrate src/ from JavaScript to TypeScript",
    conditions: [
      cond(
        "other",
        "Requires a git repository or a WorktreeCreate hook that creates the worktrees.",
        "Nécessite un dépôt git ou un hook WorktreeCreate qui crée les worktrees.",
      ),
    ],
    effects: [
      inferred(
        "files",
        t(
          "Each subagent implements its unit in a worktree and may open a PR.",
          "Chaque sous-agent implémente son unité dans un worktree et peut ouvrir une PR.",
        ),
      ),
    ],
    notes: [
      t(
        "Outside a git repository, requires v2.1.281 or later.",
        "Hors dépôt git, nécessite la v2.1.281 ou ultérieure.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.branch",
    category: "sessions",
    name: "/branch",
    syntax: "/branch [name]",
    summary: t(
      "Creates a branch of the conversation at this point and switches into it, keeping the original.",
      "Crée une branche de la conversation à ce stade et y bascule, en conservant l’originale.",
    ),
    params: [p("[name]", false)],
    related: ["cc.slash.fork", "cc.slash.subtask", "cc.slash.resume"],
  }),
  slash({
    id: "cc.slash.btw",
    category: "sessions",
    name: "/btw",
    syntax: "/btw [question]",
    summary: t(
      "Asks a side question about the session without adding it to the conversation.",
      "Pose une question annexe sur la session sans l’ajouter à la conversation.",
    ),
    params: [p("[question]", false)],
  }),
  slash({
    id: "cc.slash.bug",
    category: "diagnostics",
    name: "/bug",
    aliases: ["/share"],
    syntax: "/bug [report]",
    summary: t(
      "Reports a bug or shares the conversation, after choosing how much history to include and confirming consent.",
      "Signale un bug ou partage la conversation, après avoir choisi l’historique inclus et confirmé le consentement.",
    ),
    params: [p("[report]", false)],
    effects: [
      doc(
        "files",
        t(
          "On a third-party provider or without Anthropic credentials, the report is written to a local archive under ~/.claude/feedback-bundles/.",
          "Sur un fournisseur tiers ou sans identifiants Anthropic, le rapport est écrit dans une archive locale sous ~/.claude/feedback-bundles/.",
        ),
      ),
    ],
    notes: [
      t(
        "Signed in to Anthropic on a first-party connection, the report is sent to Anthropic.",
        "Connecté à Anthropic en accès direct, le rapport est envoyé à Anthropic.",
      ),
      t(
        "Before v2.1.212, /bug and /share were aliases of /feedback.",
        "Avant la v2.1.212, /bug et /share étaient des alias de /feedback.",
      ),
      t(
        "In the VS Code extension it opens the extension’s own feedback dialog (v2.1.229 or later).",
        "Dans l’extension VS Code, il ouvre la fenêtre de retour propre à l’extension (v2.1.229 ou ultérieure).",
      ),
    ],
    related: ["cc.slash.feedback"],
  }),
  slash({
    id: "cc.slash.cd",
    category: "context",
    name: "/cd",
    syntax: "/cd <path>",
    summary: t(
      "Moves the session to another working directory while keeping the conversation.",
      "Déplace la session vers un autre répertoire de travail en conservant la conversation.",
    ),
    params: [p("<path>", true)],
    related: ["cc.slash.add-dir"],
  }),
  slash({
    id: "cc.slash.changelog",
    category: "diagnostics",
    name: "/changelog",
    aliases: ["/release-notes"],
    syntax: "/changelog",
    summary: t(
      "Browses and searches the release notes of each version.",
      "Parcourt et recherche les notes de version de chaque version.",
    ),
    minVersion: "2.1.345",
    effects: [doc("read-only")],
  }),
  slash({
    id: "cc.slash.chrome",
    category: "configuration",
    name: "/chrome",
    syntax: "/chrome",
    summary: t(
      "Configures the Claude in Chrome settings.",
      "Configure les réglages de Claude in Chrome.",
    ),
    effects: [doc("config")],
    related: ["cc.skill.claude-in-chrome", "cc.opt.chrome"],
  }),
  skill({
    id: "cc.skill.claude-api",
    category: "extensions",
    name: "/claude-api",
    syntax:
      "/claude-api [migrate|upgrade|api-version|managed-agents-onboard|managed-agents-secure|prompt-audit|harness-audit|cost-optimize|latency-optimize|build-eval|hillclimb|preserved-thinking-migration]",
    summary: t(
      "Loads Claude API and Managed Agents reference material for the project’s language.",
      "Charge la documentation de référence de l’API Claude et des Managed Agents pour le langage du projet.",
    ),
    params: [
      p(
        "[subcommand]",
        false,
        t(
          "Optional: migrate, upgrade, api-version, managed-agents-onboard, managed-agents-secure, prompt-audit, harness-audit, cost-optimize, latency-optimize, build-eval, hillclimb or preserved-thinking-migration.",
          "Facultatif : migrate, upgrade, api-version, managed-agents-onboard, managed-agents-secure, prompt-audit, harness-audit, cost-optimize, latency-optimize, build-eval, hillclimb ou preserved-thinking-migration.",
        ),
      ),
    ],
    notes: [
      t(
        "The optional subcommand is one of the values listed in the syntax; what each does and the version it requires are documented on the Skills page.",
        "La sous-commande optionnelle est l’une des valeurs de la syntaxe ; son rôle et la version requise sont décrits sur la page Skills.",
      ),
    ],
  }),
  skill({
    id: "cc.skill.claude-approvals",
    category: "git-review",
    name: "/claude-approvals",
    syntax: "/claude-approvals [what to change or explain]",
    summary: t(
      "Edits, explains or tunes a Claude Approvals policy file or classifier.",
      "Modifie, explique ou ajuste un fichier de politique ou un classifieur Claude Approvals.",
    ),
    params: [p("[what to change or explain]", false)],
    minVersion: "2.1.331",
    conditions: [FEATURE_FLAGS],
    effects: [
      doc(
        "files",
        t(
          "It can edit the policy file or classifier.",
          "Il peut modifier le fichier de politique ou le classifieur.",
        ),
      ),
    ],
  }),
  skill({
    id: "cc.skill.claude-in-chrome",
    category: "extensions",
    name: "/claude-in-chrome",
    syntax: "/claude-in-chrome [task]",
    summary: t(
      "Has Claude carry out a task in your browser through Claude in Chrome, such as testing a page or filling a form.",
      "Fait réaliser à Claude une tâche dans votre navigateur via Claude in Chrome, comme tester une page ou remplir un formulaire.",
    ),
    params: [p("[task]", false)],
    conditions: [
      cond(
        "setting",
        "Available when Chrome integration is enabled for the session (for example claude --chrome) or when Claude Code can offer to install the extension.",
        "Disponible quand l’intégration Chrome est activée pour la session (par exemple claude --chrome) ou quand Claude Code peut proposer d’installer l’extension.",
      ),
    ],
    related: ["cc.slash.chrome", "cc.opt.chrome"],
  }),
  slash({
    id: "cc.slash.clear",
    category: "sessions",
    name: "/clear",
    aliases: ["/reset", "/new"],
    syntax: "/clear [name]",
    summary: t(
      "Starts a new conversation with an empty context; an optional name labels the previous one in the resume picker.",
      "Démarre une nouvelle conversation au contexte vide ; un nom optionnel étiquette la précédente dans le sélecteur de reprise.",
    ),
    params: [p("[name]", false)],
    notes: [
      t(
        "The previous conversation can be resumed with /resume, or restored from the rewind menu in the same process.",
        "La conversation précédente peut être reprise avec /resume, ou restaurée depuis le menu rewind dans le même processus.",
      ),
    ],
    related: ["cc.slash.compact", "cc.slash.resume", "cc.slash.rewind"],
  }),
  skill({
    id: "cc.skill.code-review",
    category: "git-review",
    name: "/code-review",
    aliases: ["/review", "/ship:review"],
    syntax:
      "/code-review [low|medium|high|xhigh|max|ultra] [--fix] [--comment] [--max-findings n|all|default] [pr#|branch|path]",
    summary: t(
      "Reviews the current diff, or a given PR, branch or path, for correctness bugs.",
      "Relit le diff courant, ou une PR, branche ou chemin donné, à la recherche de bugs de correction.",
    ),
    params: [
      p("[low|medium|high|xhigh|max|ultra]", false),
      p("[--fix]", false),
      p("[--comment]", false),
      p("[--max-findings n|all|default]", false),
      p("[pr#|branch|path]", false),
    ],
    effects: [
      doc(
        "files",
        t(
          "Only with --fix, which has Claude apply the findings.",
          "Uniquement avec --fix, qui fait appliquer les constats par Claude.",
        ),
      ),
      doc(
        "cloud",
        t(
          "Only with ultra, which runs a deep cloud review.",
          "Uniquement avec ultra, qui lance une revue approfondie dans le cloud.",
        ),
      ),
    ],
    notes: [
      t(
        "--comment posts the findings on the GitHub PR or GitLab merge request.",
        "--comment publie les constats sur la PR GitHub ou la merge request GitLab.",
      ),
      t(
        "With no level given, /review reuses the last low to max level you typed.",
        "Sans niveau précisé, /review réutilise le dernier niveau low à max saisi.",
      ),
      t(
        "Effort levels, the --post flag and version requirements are documented on the code-review-local page.",
        "Les niveaux d’effort, l’option --post et les versions requises sont décrits sur la page code-review-local.",
      ),
    ],
    related: [
      "cc.slash.ultrareview",
      "cc.skill.simplify",
      "cc.slash.security-review",
      "cc.slash.diff",
    ],
  }),
  slash({
    id: "cc.slash.color",
    category: "interface",
    name: "/color",
    syntax: "/color [color|default]",
    summary: t(
      "Sets the prompt bar color for the session; default resets it and no argument picks a random color.",
      "Définit la couleur de la barre de saisie pour la session ; default la réinitialise, sans argument elle est aléatoire.",
    ),
    params: [p("[color|default]", false)],
  }),
  slash({
    id: "cc.slash.compact",
    category: "context",
    name: "/compact",
    syntax: "/compact [instructions]",
    summary: t(
      "Frees context by summarizing the conversation so far, with optional focus instructions.",
      "Libère du contexte en résumant la conversation jusqu’ici, avec des consignes de focalisation optionnelles.",
    ),
    params: [p("[instructions]", false)],
    related: ["cc.slash.context", "cc.slash.autocompact", "cc.slash.clear"],
  }),
  slash({
    id: "cc.slash.config",
    category: "configuration",
    name: "/config",
    aliases: ["/settings"],
    syntax: "/config [key=value ...]",
    summary: t(
      "Opens the Settings interface, or sets settings directly from key=value pairs.",
      "Ouvre l’interface des réglages, ou définit directement des réglages à partir de paires clé=valeur.",
    ),
    params: [p("[key=value ...]", false)],
    example: "/config verbose=true",
    effects: [doc("config")],
    notes: [
      t(
        "The key=value form cannot turn on a setting that needs confirmation in the panel; /config --help lists the accepted keys.",
        "La forme clé=valeur ne peut pas activer un réglage qui demande une confirmation dans le panneau ; /config --help liste les clés acceptées.",
      ),
    ],
    related: ["cc.skill.update-config"],
  }),
  slash({
    id: "cc.slash.context",
    category: "context",
    name: "/context",
    syntax: "/context [all]",
    summary: t(
      "Shows current context usage as a colored grid, with optimization suggestions and capacity warnings.",
      "Affiche l’occupation du contexte sous forme de grille colorée, avec des suggestions d’optimisation et des alertes.",
    ),
    params: [p("[all]", false)],
    effects: [doc("read-only")],
    related: ["cc.slash.compact"],
  }),
  slash({
    id: "cc.slash.copy",
    category: "interface",
    name: "/copy",
    syntax: "/copy [N]",
    summary: t(
      "Copies the last (or Nth-latest) assistant response to the clipboard, with a picker for code blocks.",
      "Copie la dernière (ou la Nième) réponse de l’assistant dans le presse-papiers, avec un sélecteur de blocs de code.",
    ),
    params: [p("[N]", false)],
    example: "/copy 2",
    effects: [
      doc(
        "files",
        t(
          "Only when you press w in the picker to write the selection to a file.",
          "Uniquement si vous appuyez sur w dans le sélecteur pour écrire la sélection dans un fichier.",
        ),
      ),
    ],
  }),
  skill({
    id: "cc.skill.dataviz",
    category: "other",
    name: "/dataviz",
    syntax: "/dataviz [request]",
    summary: t(
      "Gives Claude design guidance for charts, graphs and dashboards, including palette checks for accessibility.",
      "Donne à Claude des consignes de conception pour graphiques et tableaux de bord, dont la vérification d’accessibilité de la palette.",
    ),
    params: [p("[request]", false)],
  }),
  skill({
    id: "cc.skill.debug",
    category: "diagnostics",
    name: "/debug",
    syntax: "/debug [description]",
    summary: t(
      "Turns on debug logging for the session and troubleshoots issues from the session debug log.",
      "Active la journalisation de débogage de la session et analyse les problèmes à partir de ce journal.",
    ),
    params: [p("[description]", false)],
    notes: [
      t(
        "Logs are captured only from the moment /debug runs, unless the session was started with claude --debug.",
        "Les journaux ne sont capturés qu’à partir de l’exécution de /debug, sauf si la session a été lancée avec claude --debug.",
      ),
    ],
    related: ["cc.opt.debug", "cc.skill.doctor"],
  }),
  workflow({
    id: "cc.wf.deep-research",
    category: "other",
    name: "/deep-research",
    syntax: "/deep-research <question>",
    summary: t(
      "Runs web searches on a question, cross-checks the sources and writes a cited report.",
      "Lance des recherches web sur une question, recoupe les sources et rédige un rapport cité.",
    ),
    params: [p("<question>", true)],
  }),
  skill({
    id: "cc.skill.design",
    category: "other",
    name: "/design",
    syntax: "/design [brief]",
    summary: t(
      "Drafts UI mockups, screen flows, landing pages or posters as artboards in a Claude Design artifact.",
      "Esquisse maquettes d’interface, parcours d’écrans, pages d’accueil ou affiches sur un artefact Claude Design.",
    ),
    params: [p("[brief]", false)],
    example: "/design a settings screen for a mobile banking app",
    minVersion: "2.1.265",
    conditions: [
      cond(
        "other",
        "Requires a session where artifacts are available and an account where the Design template is available.",
        "Nécessite une session où les artefacts sont disponibles et un compte où le modèle Design est disponible.",
      ),
      NO_ARTIFACT_PROVIDERS,
    ],
    effects: [
      inferred(
        "cloud",
        t(
          "The docs say the canvas is published as an artifact.",
          "La documentation indique que le canevas est publié comme artefact.",
        ),
      ),
    ],
    related: ["cc.slash.design-consent"],
  }),
  slash({
    id: "cc.slash.design-consent",
    category: "account",
    name: "/design consent",
    aliases: ["/design revoke"],
    syntax: "/design consent",
    summary: t(
      "Grants or revokes your consent for Claude to access the standalone Claude Design site, which has closed.",
      "Accorde ou retire votre consentement à l’accès de Claude au site autonome Claude Design, désormais fermé.",
    ),
    notes: [
      t(
        "When a reply from Claude asks you to run /design consent, type it at the prompt yourself.",
        "Quand une réponse de Claude vous demande d’exécuter /design consent, tapez-le vous-même dans l’invite.",
      ),
    ],
    related: ["cc.skill.design", "cc.slash.design-login"],
  }),
  slash({
    id: "cc.slash.design-login",
    category: "account",
    name: "/design-login",
    syntax: "/design-login",
    summary: t(
      "Authorizes design-system access for /design-sync with your claude.ai account.",
      "Autorise l’accès au design system pour /design-sync avec votre compte claude.ai.",
    ),
    effects: [doc("account")],
    notes: [
      t(
        "This sign-in is for the standalone Claude Design site, which has closed; Claude may still ask for it when syncing a design system that moved.",
        "Cette connexion concerne le site autonome Claude Design, fermé ; Claude peut encore la demander pour synchroniser un design system déplacé.",
      ),
    ],
    related: ["cc.skill.design-sync", "cc.slash.design-consent"],
  }),
  skill({
    id: "cc.skill.design-sync",
    category: "other",
    name: "/design-sync",
    syntax: "/design-sync [hint]",
    summary: t(
      "Publishes the repository’s React design system to claude.ai as a Design System artifact.",
      "Publie le design system React du dépôt sur claude.ai comme artefact Design System.",
    ),
    params: [p("[hint]", false)],
    example: "/design-sync Acme DS",
    conditions: [
      cond(
        "provider",
        "Unavailable on third-party providers and through a Claude apps gateway.",
        "Indisponible sur les fournisseurs tiers et via une passerelle Claude apps.",
      ),
    ],
    effects: [
      inferred(
        "cloud",
        t(
          "The docs say it publishes an artifact to claude.ai.",
          "La documentation indique qu’il publie un artefact sur claude.ai.",
        ),
      ),
    ],
    notes: [
      t(
        "Publishing the artifact requires v2.1.329 or later and a session that meets the documented requirements; otherwise the sync stops.",
        "La publication de l’artefact nécessite la v2.1.329 ou ultérieure et une session conforme aux exigences ; sinon la synchronisation s’arrête.",
      ),
    ],
    related: ["cc.slash.design-login"],
  }),
  slash({
    id: "cc.slash.desktop",
    category: "sessions",
    name: "/desktop",
    aliases: ["/app"],
    syntax: "/desktop",
    summary: t(
      "Continues the current session in the Claude Code Desktop app.",
      "Poursuit la session courante dans l’application Claude Code Desktop.",
    ),
    conditions: [
      SUBSCRIPTION,
      cond(
        "platform",
        "Supported platforms and their minimum versions are listed in the /desktop requirements.",
        "Les plateformes prises en charge et leurs versions minimales figurent dans les prérequis de /desktop.",
      ),
    ],
    related: ["cc.opt.desktop"],
  }),
  slash({
    id: "cc.slash.diff",
    category: "git-review",
    name: "/diff",
    syntax: "/diff",
    summary: t(
      "Reviews the changes in the working tree, including the edits Claude has made.",
      "Passe en revue les changements de l’arbre de travail, y compris les modifications faites par Claude.",
    ),
    related: ["cc.skill.code-review"],
  }),
  skill({
    id: "cc.skill.doctor",
    category: "diagnostics",
    name: "/doctor",
    aliases: ["/checkup"],
    syntax: "/doctor [prompt-audit [path]]",
    summary: t(
      "Runs a setup checkup of installation, settings, extensions and CLAUDE.md, and proposes fixes.",
      "Lance un bilan de l’installation, des réglages, des extensions et de CLAUDE.md, et propose des correctifs.",
    ),
    params: [p("[prompt-audit [path]]", false)],
    effects: [
      doc(
        "config",
        t(
          "Claude applies the proposed fixes after you confirm.",
          "Claude applique les correctifs proposés après votre confirmation.",
        ),
      ),
      doc(
        "files",
        t(
          "Claude applies the proposed fixes after you confirm.",
          "Claude applique les correctifs proposés après votre confirmation.",
        ),
      ),
    ],
    notes: [
      t(
        "The prompt-audit subcommand requires v2.1.283 or later.",
        "La sous-commande prompt-audit nécessite la v2.1.283 ou ultérieure.",
      ),
    ],
    related: ["cc.skill.debug", "cc.cmd.doctor"],
  }),
  slash({
    id: "cc.slash.effort",
    category: "models",
    name: "/effort",
    syntax: "/effort [level|auto|status|ultracode [on|off]]",
    summary: t(
      "Sets the reasoning effort level, prints it with status, or turns ultracode on or off.",
      "Règle le niveau d’effort de raisonnement, l’affiche avec status, ou active ou désactive ultracode.",
    ),
    params: [p("[level|auto|status|ultracode [on|off]]", false)],
    effects: [
      doc(
        "config",
        t(
          "The ultracode key persists; max is session-only.",
          "La clé ultracode est conservée ; max ne vaut que pour la session.",
        ),
      ),
    ],
    notes: [
      t(
        "The on and off arguments require v2.1.284 or later.",
        "Les arguments on et off nécessitent la v2.1.284 ou ultérieure.",
      ),
      t(
        "Works in -p mode on v2.1.205 or later.",
        "Fonctionne en mode -p à partir de la v2.1.205.",
      ),
    ],
    related: ["cc.slash.model", "cc.opt.effort"],
  }),
  skill({
    id: "cc.skill.eval-builder",
    category: "git-review",
    name: "/eval-builder",
    syntax: "/eval-builder [question]",
    summary: t(
      "Tests /code-review on the repository’s past bugs and tunes REVIEW.md, or tests a Claude Approvals classifier.",
      "Teste /code-review sur les anciens bugs du dépôt et ajuste REVIEW.md, ou teste un classifieur Claude Approvals.",
    ),
    params: [p("[question]", false)],
    conditions: [
      cond(
        "plan",
        "Requires a Claude subscription sign-in.",
        "Nécessite une connexion avec un abonnement Claude.",
      ),
      FEATURE_FLAGS,
    ],
    effects: [
      doc(
        "files",
        t(
          "It tunes REVIEW.md from the results.",
          "Il ajuste REVIEW.md d’après les résultats.",
        ),
      ),
    ],
    minVersion: "2.1.346",
    related: ["cc.skill.code-review", "cc.skill.claude-approvals"],
  }),
  slash({
    id: "cc.slash.exit",
    category: "sessions",
    name: "/exit",
    aliases: ["/quit"],
    syntax: "/exit",
    summary: t(
      "Exits the CLI; in an attached background session it detaches instead.",
      "Quitte la CLI ; dans une session d’arrière-plan attachée, il se détache.",
    ),
    related: ["cc.slash.stop"],
  }),
  slash({
    id: "cc.slash.export",
    category: "sessions",
    name: "/export",
    syntax: "/export [filename]",
    summary: t(
      "Exports the conversation as plain text to a file, or opens a dialog to copy or save it.",
      "Exporte la conversation en texte brut dans un fichier, ou ouvre une fenêtre pour la copier ou l’enregistrer.",
    ),
    params: [p("[filename]", false)],
    effects: [doc("files")],
    notes: [
      t(
        "On v2.1.327 or later, refuses a filename that already exists.",
        "À partir de la v2.1.327, refuse un nom de fichier déjà existant.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.fast",
    category: "models",
    name: "/fast",
    syntax: "/fast [on|off]",
    summary: t(
      "Toggles fast mode on or off.",
      "Active ou désactive le mode rapide.",
    ),
    params: [p("[on|off]", false)],
    notes: [
      t(
        "Availability in -p mode is limited.",
        "La disponibilité en mode -p est limitée.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.feedback",
    category: "diagnostics",
    name: "/feedback",
    syntax: "/feedback [report]",
    summary: t(
      "Sends product feedback through the same dialog and consent step as /bug, or opens the queue of drafts Claude prepared.",
      "Envoie un retour produit via la même fenêtre et le même consentement que /bug, ou ouvre la file des brouillons de Claude.",
    ),
    params: [p("[report]", false)],
    effects: [
      doc(
        "files",
        t(
          "Same sending rules as /bug: without Anthropic credentials or on a third-party provider, the report goes to a local archive.",
          "Mêmes règles d’envoi que /bug : sans identifiants Anthropic ou sur un fournisseur tiers, le rapport va dans une archive locale.",
        ),
      ),
    ],
    related: ["cc.slash.bug"],
  }),
  skill({
    id: "cc.skill.fewer-permission-prompts",
    category: "permissions",
    name: "/fewer-permission-prompts",
    syntax: "/fewer-permission-prompts",
    summary: t(
      "Scans your transcripts for common read-only tool calls and adds an allowlist to the project settings.",
      "Analyse vos transcriptions pour repérer les appels d’outils en lecture seule fréquents et ajoute une liste d’autorisations au projet.",
    ),
    effects: [
      doc(
        "permissions",
        t(
          "Adds allow rules to project .claude/settings.json.",
          "Ajoute des règles d’autorisation dans .claude/settings.json du projet.",
        ),
      ),
      doc(
        "config",
        t(
          "Writes project .claude/settings.json.",
          "Écrit .claude/settings.json du projet.",
        ),
      ),
    ],
    related: ["cc.slash.permissions"],
  }),
  slash({
    id: "cc.slash.focus",
    category: "interface",
    name: "/focus",
    syntax: "/focus",
    summary: t(
      "Toggles the focus view, showing only your last prompt, a one-line tool summary and the final response.",
      "Bascule la vue focus, qui n’affiche que votre dernière invite, un résumé des outils et la réponse finale.",
    ),
    conditions: [
      cond(
        "setting",
        "In the terminal, requires fullscreen rendering.",
        "Dans le terminal, nécessite le rendu plein écran.",
      ),
    ],
    notes: [
      t(
        "In the terminal it stays in effect across sessions (the viewMode setting overrides it); from a Remote Control client it lasts for the session and requires v2.1.281 or later.",
        "Dans le terminal, il persiste entre les sessions (le réglage viewMode prime) ; depuis Remote Control, il dure le temps de la session et nécessite la v2.1.281.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.fork",
    category: "sessions",
    name: "/fork",
    syntax: "/fork [prompt]",
    summary: t(
      "Copies the conversation into a new background session while you keep working here.",
      "Copie la conversation dans une nouvelle session d’arrière-plan pendant que vous continuez ici.",
    ),
    params: [p("[prompt]", false)],
    notes: [
      t(
        "The instruction to create its own worktree before code changes requires v2.1.221 or later.",
        "La consigne de créer son propre worktree avant de modifier le code nécessite la v2.1.221 ou ultérieure.",
      ),
      t(
        "When agent view is turned off, /fork starts a forked subagent instead.",
        "Quand la vue agents est désactivée, /fork lance plutôt un sous-agent dérivé.",
      ),
    ],
    related: ["cc.slash.branch", "cc.slash.subtask", "cc.slash.background"],
  }),
  slash({
    id: "cc.slash.goal",
    category: "sessions",
    name: "/goal",
    syntax: "/goal [condition|clear]",
    summary: t(
      "Sets a goal so Claude keeps working across turns until the condition is met; clear removes it.",
      "Fixe un objectif pour que Claude continue sur plusieurs tours jusqu’à ce que la condition soit remplie ; clear le retire.",
    ),
    params: [p("[condition|clear]", false)],
  }),
  slash({
    id: "cc.slash.heapdump",
    category: "diagnostics",
    name: "/heapdump",
    syntax: "/heapdump",
    summary: t(
      "Writes a JavaScript heap snapshot and a memory breakdown to diagnose high memory usage.",
      "Écrit un instantané du tas JavaScript et un détail mémoire pour diagnostiquer une forte consommation.",
    ),
    conditions: [
      cond(
        "hidden",
        "Hidden from the command menu; type the full name.",
        "Masqué dans le menu des commandes ; tapez le nom complet.",
      ),
    ],
    effects: [
      doc(
        "files",
        t(
          "Writes to ~/Desktop, or the home directory on Linux without a Desktop folder.",
          "Écrit dans ~/Desktop, ou dans le dossier personnel sous Linux sans dossier Desktop.",
        ),
      ),
    ],
    notes: [
      t(
        "The .heapsnapshot file contains your full conversation and credentials: do not share it; attach only the -diagnostics.json file.",
        "Le fichier .heapsnapshot contient toute votre conversation et vos identifiants : ne le partagez pas ; joignez seulement le fichier -diagnostics.json.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.help",
    category: "diagnostics",
    name: "/help",
    syntax: "/help",
    summary: t(
      "Shows help and the available commands.",
      "Affiche l’aide et les commandes disponibles.",
    ),
    effects: [doc("read-only")],
  }),
  slash({
    id: "cc.slash.hooks",
    category: "extensions",
    name: "/hooks",
    syntax: "/hooks",
    summary: t(
      "Shows the hook configurations.",
      "Affiche la configuration des hooks.",
    ),
    effects: [doc("read-only")],
  }),
  slash({
    id: "cc.slash.ide",
    category: "interface",
    name: "/ide",
    syntax: "/ide",
    summary: t(
      "Manages IDE integrations and shows their status.",
      "Gère les intégrations IDE et affiche leur état.",
    ),
    related: ["cc.opt.ide"],
  }),
  slash({
    id: "cc.slash.import",
    category: "configuration",
    name: "/import",
    syntax: "/import [codex|gemini|cursor] [--dry-run] [--yes]",
    summary: t(
      "Brings configuration from OpenAI Codex, Gemini CLI or Cursor on this machine into Claude Code.",
      "Importe dans Claude Code la configuration d’OpenAI Codex, Gemini CLI ou Cursor présente sur la machine.",
    ),
    params: [
      p("[codex|gemini|cursor]", false),
      p("[--dry-run]", false),
      p("[--yes]", false),
    ],
    conditions: [
      cond(
        "provider",
        "Not available on Amazon Bedrock, Google Cloud’s Agent Platform, Microsoft Foundry, Claude Platform on AWS, or through a Claude apps gateway.",
        "Indisponible sur Amazon Bedrock, Agent Platform de Google Cloud, Microsoft Foundry, Claude Platform sur AWS ou via une passerelle Claude apps.",
      ),
      FEATURE_FLAGS,
    ],
    effects: [
      doc(
        "config",
        t(
          "Imports instruction files, MCP servers, commands, subagents and skills; --dry-run previews without writing.",
          "Importe fichiers d’instructions, serveurs MCP, commandes, sous-agents et skills ; --dry-run prévisualise sans rien écrire.",
        ),
      ),
    ],
    notes: [
      t(
        "Importing from Cursor requires v2.1.265 or later.",
        "L’import depuis Cursor nécessite la v2.1.265 ou ultérieure.",
      ),
      t(
        "In -p mode it lists what it found and gives the command that confirms the import.",
        "En mode -p, il liste ce qu’il a trouvé et donne la commande qui confirme l’import.",
      ),
    ],
    related: ["cc.slash.init", "cc.cmd.import"],
  }),
  slash({
    id: "cc.slash.init",
    category: "context",
    name: "/init",
    syntax: "/init",
    summary: t(
      "Initializes the project with a CLAUDE.md guide.",
      "Initialise le projet avec un guide CLAUDE.md.",
    ),
    effects: [
      doc(
        "files",
        t("Generates a CLAUDE.md file.", "Génère un fichier CLAUDE.md."),
      ),
    ],
    notes: [
      t(
        "CLAUDE_CODE_NEW_INIT=1 enables an interactive flow that also covers skills, hooks and personal memory files.",
        "CLAUDE_CODE_NEW_INIT=1 active un parcours interactif couvrant aussi skills, hooks et fichiers de mémoire personnels.",
      ),
    ],
    related: ["cc.slash.memory", "cc.slash.import"],
  }),
  slash({
    id: "cc.slash.insights",
    category: "diagnostics",
    name: "/insights",
    syntax: "/insights",
    summary: t(
      "Generates an HTML report analyzing your recent sessions on this machine and suggesting features to try.",
      "Génère un rapport HTML analysant vos sessions récentes sur cette machine et suggérant des fonctions à essayer.",
    ),
    conditions: [
      cond(
        "other",
        "Not available in cloud sessions.",
        "Indisponible dans les sessions cloud.",
      ),
    ],
    effects: [
      doc("files", t("Generates an HTML report.", "Génère un rapport HTML.")),
    ],
  }),
  slash({
    id: "cc.slash.install-github-app",
    category: "git-review",
    name: "/install-github-app",
    syntax: "/install-github-app",
    summary: t(
      "Installs the Claude GitHub App for a repository, with optional GitHub Actions workflows and secrets.",
      "Installe l’app GitHub Claude sur un dépôt, avec en option des workflows GitHub Actions et des secrets.",
    ),
    conditions: [
      cond(
        "platform",
        "Works only with github.com repositories; with a gitlab.com or bitbucket.org remote it prints a notice and exits.",
        "Fonctionne uniquement avec les dépôts github.com ; avec un remote gitlab.com ou bitbucket.org, il affiche un avis et s’arrête.",
      ),
    ],
    effects: [
      inferred(
        "permissions",
        t(
          "Installing a GitHub App on a repository grants that app access to it.",
          "Installer une app GitHub sur un dépôt lui accorde un accès à ce dépôt.",
        ),
      ),
    ],
  }),
  slash({
    id: "cc.slash.install-slack-app",
    category: "extensions",
    name: "/install-slack-app",
    syntax: "/install-slack-app",
    summary: t(
      "Installs the Claude Slack app through an OAuth flow in the browser.",
      "Installe l’app Slack Claude via un parcours OAuth dans le navigateur.",
    ),
    effects: [
      inferred(
        "account",
        t(
          "The OAuth flow authorizes the app on your Slack account.",
          "Le parcours OAuth autorise l’app sur votre compte Slack.",
        ),
      ),
    ],
  }),
  slash({
    id: "cc.slash.keybindings",
    category: "interface",
    name: "/keybindings",
    syntax: "/keybindings",
    summary: t(
      "Opens your keyboard shortcuts file.",
      "Ouvre votre fichier de raccourcis clavier.",
    ),
  }),
  slash({
    id: "cc.slash.list-agents",
    category: "sessions",
    name: "/list-agents",
    aliases: ["/peers"],
    syntax: "/list-agents",
    summary: t(
      "Lists the subagents, teammates and other sessions Claude can message, with the name to use for each.",
      "Liste les sous-agents, coéquipiers et autres sessions que Claude peut contacter, avec le nom à utiliser.",
    ),
    conditions: [
      cond(
        "setting",
        "Available only where cross-session messaging is enabled.",
        "Disponible uniquement si la messagerie entre sessions est activée.",
      ),
    ],
    effects: [doc("read-only")],
    notes: [
      t(
        "Teammate rows and the line showing this session’s own name require v2.1.239 or later.",
        "Les lignes des coéquipiers et celle indiquant le nom de la session nécessitent la v2.1.239 ou ultérieure.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.login",
    category: "account",
    name: "/login",
    syntax: "/login",
    summary: t(
      "Signs in to your Anthropic account.",
      "Connecte votre compte Anthropic.",
    ),
    effects: [doc("account")],
    related: ["cc.slash.logout", "cc.cmd.auth-login"],
  }),
  slash({
    id: "cc.slash.logout",
    category: "account",
    name: "/logout",
    syntax: "/logout",
    summary: t(
      "Signs out from your Anthropic account.",
      "Déconnecte votre compte Anthropic.",
    ),
    effects: [doc("account")],
    related: ["cc.slash.login", "cc.cmd.auth-logout"],
  }),
  skill({
    id: "cc.skill.loop",
    category: "sessions",
    name: "/loop",
    aliases: ["/proactive"],
    syntax: "/loop [interval] [prompt]",
    summary: t(
      "Runs a prompt repeatedly while the session stays open, at an interval or self-paced by Claude.",
      "Exécute une invite de façon répétée tant que la session reste ouverte, à intervalle fixe ou au rythme choisi par Claude.",
    ),
    params: [p("[interval]", false), p("[prompt]", false)],
    example: "/loop 5m check if the deploy finished",
    notes: [
      t(
        "Without a prompt, Claude runs the built-in maintenance prompt or your loop.md.",
        "Sans invite, Claude exécute l’invite de maintenance intégrée ou votre loop.md.",
      ),
    ],
    related: ["cc.slash.schedule"],
  }),
  slash({
    id: "cc.slash.mcp",
    category: "extensions",
    name: "/mcp",
    syntax: "/mcp [(reconnect|enable|disable) (<server>|all)]",
    summary: t(
      "Manages MCP server connections and OAuth; reconnect, enable or disable a server or all of them.",
      "Gère les connexions aux serveurs MCP et leur OAuth ; reconnecte, active ou désactive un serveur ou tous.",
    ),
    params: [p("[(reconnect|enable|disable) (<server>|all)]", false)],
    effects: [
      doc("config"),
      doc(
        "account",
        t(
          "Manages OAuth authentication of MCP servers.",
          "Gère l’authentification OAuth des serveurs MCP.",
        ),
      ),
    ],
    notes: [
      t(
        "In -p mode, /mcp with no argument prints a text summary of server status.",
        "En mode -p, /mcp sans argument affiche un résumé texte de l’état des serveurs.",
      ),
    ],
    related: ["cc.cmd.mcp"],
  }),
  slash({
    id: "cc.slash.memory",
    category: "context",
    name: "/memory",
    syntax: "/memory",
    summary: t(
      "Edits CLAUDE.md files, turns auto memory on or off and shows auto memory entries.",
      "Modifie les fichiers CLAUDE.md, active ou désactive la mémoire automatique et affiche ses entrées.",
    ),
    effects: [
      doc(
        "files",
        t("Edits CLAUDE.md files.", "Modifie les fichiers CLAUDE.md."),
      ),
      doc(
        "config",
        t(
          "Enables or disables auto memory.",
          "Active ou désactive la mémoire automatique.",
        ),
      ),
    ],
    related: ["cc.slash.init"],
  }),
  slash({
    id: "cc.slash.mobile",
    category: "other",
    name: "/mobile",
    aliases: ["/ios", "/android"],
    syntax: "/mobile",
    summary: t(
      "Shows a QR code to download the Claude mobile app.",
      "Affiche un QR code pour télécharger l’application mobile Claude.",
    ),
    effects: [doc("read-only")],
  }),
  slash({
    id: "cc.slash.model",
    category: "models",
    name: "/model",
    syntax: "/model [model]",
    summary: t(
      "Switches the AI model and saves it as the default for new sessions; with no argument opens a picker.",
      "Change de modèle et l’enregistre par défaut pour les nouvelles sessions ; sans argument, ouvre un sélecteur.",
    ),
    params: [p("[model]", false)],
    effects: [
      doc(
        "config",
        t(
          "Saved as the default unless you press s in the picker (current session only).",
          "Enregistré par défaut, sauf avec s dans le sélecteur (session courante seulement).",
        ),
      ),
    ],
    notes: [
      t(
        "With -p, pass a model argument; it is not saved as the default and requires v2.1.205 or later.",
        "Avec -p, passez un modèle en argument ; il n’est pas enregistré par défaut et nécessite la v2.1.205 ou ultérieure.",
      ),
    ],
    related: ["cc.slash.effort", "cc.opt.model"],
  }),
  skill({
    id: "cc.skill.motion",
    category: "other",
    name: "/motion",
    syntax: "/motion [brief]",
    summary: t(
      "Makes a new animation from your brief as a Claude Motion artifact.",
      "Crée une nouvelle animation d’après votre brief comme artefact Claude Motion.",
    ),
    params: [p("[brief]", false)],
    example: "/motion an explainer of how our deploy pipeline works",
    minVersion: "2.1.323",
    conditions: [
      cond(
        "platform",
        "Available in local Desktop app sessions and Anthropic-hosted cloud sessions, not in the terminal or IDE extensions.",
        "Disponible dans les sessions locales de l’app Desktop et les sessions cloud d’Anthropic, pas dans le terminal ni les extensions IDE.",
      ),
      cond(
        "plan",
        "Requires a Team or Enterprise account where the Motion template is available.",
        "Nécessite un compte Team ou Enterprise où le modèle Motion est disponible.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.output-style",
    category: "interface",
    name: "/output-style",
    syntax: "/output-style [style]",
    summary: t(
      "Lists output styles or switches to one.",
      "Liste les styles de sortie ou bascule vers l’un d’eux.",
    ),
    params: [p("[style]", false)],
    example: "/output-style concise",
    minVersion: "2.1.269",
  }),
  slash({
    id: "cc.slash.passes",
    category: "account",
    name: "/passes",
    syntax: "/passes",
    summary: t(
      "Shares a free week of Claude Code with friends.",
      "Partage une semaine gratuite de Claude Code avec des proches.",
    ),
    conditions: [
      cond(
        "other",
        "Only visible if your account is eligible.",
        "Visible uniquement si votre compte est éligible.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.permissions",
    category: "permissions",
    name: "/permissions",
    aliases: ["/allowed-tools"],
    syntax: "/permissions",
    summary: t(
      "Opens a dialog to view and edit allow, ask and deny rules, working directories and auto mode rules.",
      "Ouvre une fenêtre pour consulter et modifier les règles allow, ask et deny, les répertoires de travail et les règles du mode auto.",
    ),
    effects: [doc("permissions"), doc("config")],
    notes: [
      t(
        "In the desktop app, edit the settings files instead.",
        "Dans l’application de bureau, modifiez plutôt les fichiers de réglages.",
      ),
    ],
    related: [
      "cc.skill.fewer-permission-prompts",
      "cc.slash.sandbox",
      "cc.slash.add-dir",
    ],
  }),
  slash({
    id: "cc.slash.plan",
    category: "permissions",
    name: "/plan",
    syntax: "/plan [description]",
    summary: t(
      "Enters plan mode from the prompt, optionally starting right away on a described task.",
      "Passe en mode plan depuis l’invite, en démarrant éventuellement tout de suite sur une tâche décrite.",
    ),
    params: [p("[description]", false)],
    example: "/plan fix the auth bug",
  }),
  slash({
    id: "cc.slash.plugin",
    category: "extensions",
    name: "/plugin",
    syntax: "/plugin [subcommand]",
    summary: t(
      "Manages Claude Code plugins from a menu or with a subcommand such as list, install, enable or disable.",
      "Gère les plugins Claude Code depuis un menu ou par une sous-commande comme list, install, enable ou disable.",
    ),
    params: [p("[subcommand]", false)],
    effects: [
      doc(
        "config",
        t(
          "Installs, enables or disables plugins; an install can activate the plugin.",
          "Installe, active ou désactive des plugins ; une installation peut activer le plugin.",
        ),
      ),
    ],
    related: ["cc.slash.reload-plugins", "cc.cmd.plugin"],
  }),
  slash({
    id: "cc.slash.plugin-authoring",
    category: "extensions",
    name: "/plugin-authoring",
    syntax: "/plugin-authoring",
    summary: t(
      "Loads the reference Claude uses to write a mod.",
      "Charge la référence que Claude utilise pour écrire un mod.",
    ),
    minVersion: "2.1.287",
    notes: [
      t(
        "It is a skill from a built-in plugin, which can be turned off in /plugin; Claude can also load it on its own.",
        "C’est un skill d’un plugin intégré, désactivable dans /plugin ; Claude peut aussi le charger de lui-même.",
      ),
    ],
    related: ["cc.slash.plugin"],
  }),
  slash({
    id: "cc.slash.powerup",
    category: "other",
    name: "/powerup",
    syntax: "/powerup",
    summary: t(
      "Teaches Claude Code features through short interactive lessons with animated demos.",
      "Fait découvrir les fonctions de Claude Code par de courtes leçons interactives avec démos animées.",
    ),
  }),
  slash({
    id: "cc.slash.pr-comments",
    category: "git-review",
    name: "/pr-comments",
    syntax: "/pr-comments [PR]",
    summary: t(
      "Formerly fetched and displayed the comments of a GitHub pull request.",
      "Récupérait et affichait autrefois les commentaires d’une pull request GitHub.",
    ),
    params: [p("[PR]", false)],
    docStatus: "removed",
    removedIn: "2.1.91",
    notes: [
      t(
        "Ask Claude directly to view pull request comments instead.",
        "Demandez plutôt directement à Claude d’afficher les commentaires de la pull request.",
      ),
      t(
        "On earlier versions it required the gh CLI.",
        "Sur les versions antérieures, il nécessitait la CLI gh.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.privacy-settings",
    category: "account",
    name: "/privacy-settings",
    syntax: "/privacy-settings",
    summary: t(
      "Shows and updates your privacy settings, or gives a link to them on claude.ai.",
      "Affiche et met à jour vos paramètres de confidentialité, ou donne un lien vers eux sur claude.ai.",
    ),
    conditions: [
      cond(
        "plan",
        "Only for Pro, Max and Ultra plan subscribers.",
        "Réservé aux abonnés Pro, Max et Ultra.",
      ),
    ],
    effects: [doc("account")],
  }),
  slash({
    id: "cc.slash.radio",
    category: "other",
    name: "/radio",
    syntax: "/radio",
    summary: t(
      "Opens the Claude FM lo-fi radio in the browser, or prints the stream URL.",
      "Ouvre la radio lo-fi Claude FM dans le navigateur, ou affiche l’URL du flux.",
    ),
  }),
  slash({
    id: "cc.slash.rate-limit-options",
    category: "account",
    name: "/rate-limit-options",
    syntax: "/rate-limit-options",
    summary: t(
      "Shows ways to keep working when a usage limit blocks a request: wait and continue, add credits or upgrade.",
      "Propose des moyens de continuer quand une limite d’usage bloque une requête : attendre, ajouter des crédits ou changer d’offre.",
    ),
    conditions: [
      cond(
        "plan",
        "Requires a claude.ai subscription.",
        "Nécessite un abonnement claude.ai.",
      ),
    ],
    notes: [
      t(
        "The wait-and-continue rows require v2.1.234 or later.",
        "Les options d’attente et reprise nécessitent la v2.1.234 ou ultérieure.",
      ),
    ],
    related: ["cc.slash.usage-credits", "cc.slash.upgrade"],
  }),
  slash({
    id: "cc.slash.recap",
    category: "sessions",
    name: "/recap",
    syntax: "/recap",
    summary: t(
      "Generates a one-line summary of the current session.",
      "Génère un résumé d’une ligne de la session courante.",
    ),
  }),
  slash({
    id: "cc.slash.reload-plugins",
    category: "extensions",
    name: "/reload-plugins",
    syntax: "/reload-plugins [--force]",
    summary: t(
      "Reloads active plugins to apply pending changes without restarting, and reports load errors.",
      "Recharge les plugins actifs pour appliquer les changements sans redémarrer, et signale les erreurs de chargement.",
    ),
    params: [p("[--force]", false)],
    notes: [
      t(
        "Without --force it warns and skips when the reload would change loaded MCP tools and invalidate the prompt cache.",
        "Sans --force, il avertit et s’abstient si le rechargement changeait les outils MCP chargés et invalidait le cache de prompt.",
      ),
      t(
        "Use in -p mode, the Agent SDK and the desktop app requires v2.1.260 or later.",
        "L’usage en mode -p, dans l’Agent SDK et dans l’application de bureau nécessite la v2.1.260 ou ultérieure.",
      ),
    ],
    related: ["cc.slash.plugin"],
  }),
  slash({
    id: "cc.slash.reload-skills",
    category: "extensions",
    name: "/reload-skills",
    syntax: "/reload-skills",
    summary: t(
      "Re-scans skill and command directories so skills changed on disk become available without restarting.",
      "Réanalyse les dossiers de skills et de commandes pour rendre disponibles sans redémarrer les skills modifiés.",
    ),
    related: ["cc.slash.skills"],
  }),
  slash({
    id: "cc.slash.remote-control",
    category: "cloud",
    name: "/remote-control",
    aliases: ["/rc"],
    syntax: "/remote-control",
    summary: t(
      "Makes this session available for Remote Control from claude.ai.",
      "Rend cette session accessible en Remote Control depuis claude.ai.",
    ),
    conditions: [
      cond(
        "plan",
        "Remote Control requires a claude.ai subscription.",
        "Remote Control nécessite un abonnement claude.ai.",
      ),
    ],
    effects: [doc("cloud")],
    related: ["cc.opt.remote-control", "cc.cmd.remote-control"],
  }),
  slash({
    id: "cc.slash.remote-env",
    category: "cloud",
    name: "/remote-env",
    syntax: "/remote-env",
    summary: t(
      "Chooses the default cloud environment for cloud sessions started from the CLI.",
      "Choisit l’environnement cloud par défaut des sessions cloud lancées depuis la CLI.",
    ),
    effects: [
      inferred(
        "config",
        t(
          "The docs describe the choice as the default environment, so it is kept.",
          "La documentation parle d’environnement par défaut : le choix est donc conservé.",
        ),
      ),
    ],
  }),
  slash({
    id: "cc.slash.rename",
    category: "sessions",
    name: "/rename",
    syntax: "/rename [name]",
    summary: t(
      "Renames the session and shows the name on the prompt bar; without a name, generates one.",
      "Renomme la session et affiche le nom dans la barre de saisie ; sans nom, en génère un.",
    ),
    params: [p("[name]", false)],
    notes: [
      t(
        "Replacing control and invisible characters and the 200-character cap require v2.1.221 or later.",
        "Le remplacement des caractères de contrôle et invisibles et la limite de 200 caractères nécessitent la v2.1.221 ou ultérieure.",
      ),
    ],
    related: ["cc.opt.name"],
  }),
  slash({
    id: "cc.slash.restart",
    category: "maintenance",
    name: "/restart",
    aliases: ["/update"],
    syntax: "/restart",
    summary: t(
      "Restarts Claude Code and resumes this session, which applies an installed update.",
      "Redémarre Claude Code et reprend cette session, ce qui applique une mise à jour installée.",
    ),
    minVersion: "2.1.288",
    conditions: [
      cond(
        "plan",
        "Requires a Pro, Max or Ultra plan.",
        "Nécessite une offre Pro, Max ou Ultra.",
      ),
      cond(
        "platform",
        "Requires a native install on macOS or Linux, not WSL.",
        "Nécessite une installation native sur macOS ou Linux, pas WSL.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.resume",
    category: "sessions",
    name: "/resume",
    aliases: ["/continue"],
    syntax: "/resume [session]",
    summary: t(
      "Resumes a conversation by ID or name, or opens the session picker, including background sessions.",
      "Reprend une conversation par ID ou nom, ou ouvre le sélecteur de sessions, y compris celles d’arrière-plan.",
    ),
    params: [p("[session]", false)],
    notes: [
      t(
        "Resuming a running background session attaches this terminal to it; before v2.1.285 this was refused.",
        "Reprendre une session d’arrière-plan active y attache ce terminal ; avant la v2.1.285, c’était refusé.",
      ),
    ],
    related: [
      "cc.opt.resume",
      "cc.opt.continue",
      "cc.cmd.attach",
      "cc.slash.branch",
    ],
  }),
  slash({
    id: "cc.slash.rewind",
    category: "sessions",
    name: "/rewind",
    aliases: ["/checkpoint", "/undo"],
    syntax: "/rewind",
    summary: t(
      "Rewinds the conversation and/or code to an earlier point, or summarizes from a selected message.",
      "Ramène la conversation et/ou le code à un point antérieur, ou résume à partir d’un message choisi.",
    ),
    effects: [
      doc(
        "files",
        t(
          "Code can be rolled back to a checkpoint.",
          "Le code peut être ramené à un point de sauvegarde.",
        ),
      ),
    ],
    related: ["cc.slash.clear"],
  }),
  skill({
    id: "cc.skill.run",
    category: "other",
    name: "/run",
    syntax: "/run",
    summary: t(
      "Launches and drives your project’s app to see a change working, not only passing tests.",
      "Lance et pilote l’application du projet pour voir un changement fonctionner, pas seulement passer les tests.",
    ),
    related: ["cc.skill.verify", "cc.skill.run-skill-generator"],
  }),
  skill({
    id: "cc.skill.run-skill-generator",
    category: "extensions",
    name: "/run-skill-generator",
    syntax: "/run-skill-generator",
    summary: t(
      "Writes a per-project skill that teaches /run and /verify how to build, launch and drive the app.",
      "Écrit un skill propre au projet qui apprend à /run et /verify à construire, lancer et piloter l’application.",
    ),
    effects: [
      doc(
        "files",
        t("Writes a per-project skill.", "Écrit un skill propre au projet."),
      ),
    ],
    related: ["cc.skill.run", "cc.skill.verify"],
  }),
  slash({
    id: "cc.slash.sandbox",
    category: "permissions",
    name: "/sandbox",
    syntax: "/sandbox",
    summary: t("Toggles sandbox mode.", "Active ou désactive le mode sandbox."),
    conditions: [
      cond(
        "platform",
        "Available on supported platforms only.",
        "Disponible uniquement sur les plateformes prises en charge.",
      ),
    ],
    effects: [doc("permissions")],
    related: ["cc.slash.permissions"],
  }),
  slash({
    id: "cc.slash.schedule",
    category: "cloud",
    name: "/schedule",
    aliases: ["/routines"],
    syntax: "/schedule [description]",
    summary: t(
      "Creates, updates, lists or runs cloud scheduled tasks (formerly routines) through a guided conversation.",
      "Crée, modifie, liste ou lance des tâches planifiées dans le cloud (anciennement routines) via une conversation guidée.",
    ),
    params: [p("[description]", false)],
    effects: [doc("cloud")],
    related: ["cc.skill.loop"],
  }),
  slash({
    id: "cc.slash.scroll-speed",
    category: "interface",
    name: "/scroll-speed",
    syntax: "/scroll-speed",
    summary: t(
      "Adjusts the mouse wheel scroll speed interactively.",
      "Règle interactivement la vitesse de défilement de la molette.",
    ),
    conditions: [
      cond(
        "setting",
        "Available in fullscreen rendering only.",
        "Disponible uniquement avec le rendu plein écran.",
      ),
      cond(
        "platform",
        "Not available in the JetBrains IDE terminal.",
        "Indisponible dans le terminal des IDE JetBrains.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.security-review",
    category: "git-review",
    name: "/security-review",
    syntax: "/security-review",
    summary: t(
      "Analyzes the diff between your branch and origin’s default branch for security vulnerabilities.",
      "Analyse le diff entre votre branche et la branche par défaut d’origin à la recherche de vulnérabilités.",
    ),
    conditions: [
      cond("other", "Needs an origin remote.", "Nécessite un remote origin."),
    ],
    related: ["cc.skill.code-review"],
  }),
  slash({
    id: "cc.slash.setup-bedrock",
    category: "account",
    name: "/setup-bedrock",
    syntax: "/setup-bedrock",
    summary: t(
      "Configures Amazon Bedrock authentication, region and model pins through an interactive wizard.",
      "Configure l’authentification, la région et les modèles épinglés d’Amazon Bedrock via un assistant interactif.",
    ),
    conditions: [
      cond(
        "hidden",
        "Hidden from the command menu; type the full name.",
        "Masqué dans le menu des commandes ; tapez le nom complet.",
      ),
      cond(
        "env",
        "Shown in the menu once CLAUDE_CODE_USE_BEDROCK=1 is set.",
        "Apparaît dans le menu une fois CLAUDE_CODE_USE_BEDROCK=1 défini.",
      ),
    ],
    effects: [
      doc("config"),
      doc(
        "account",
        t(
          "Configures Amazon Bedrock authentication.",
          "Configure l’authentification Amazon Bedrock.",
        ),
      ),
    ],
  }),
  slash({
    id: "cc.slash.setup-vertex",
    category: "account",
    name: "/setup-vertex",
    syntax: "/setup-vertex",
    summary: t(
      "Configures Google Cloud’s Agent Platform authentication, project, region and model pins through a wizard.",
      "Configure l’authentification, le projet, la région et les modèles épinglés d’Agent Platform de Google Cloud via un assistant.",
    ),
    conditions: [
      cond(
        "hidden",
        "Hidden from the command menu; type the full name.",
        "Masqué dans le menu des commandes ; tapez le nom complet.",
      ),
      cond(
        "env",
        "Shown in the menu once CLAUDE_CODE_USE_VERTEX=1 is set.",
        "Apparaît dans le menu une fois CLAUDE_CODE_USE_VERTEX=1 défini.",
      ),
    ],
    effects: [
      doc("config"),
      doc(
        "account",
        t(
          "Configures Google Cloud’s Agent Platform authentication.",
          "Configure l’authentification d’Agent Platform de Google Cloud.",
        ),
      ),
    ],
  }),
  skill({
    id: "cc.skill.ship",
    category: "git-review",
    name: "/ship",
    syntax: "/ship [level] [pr] [+bot]",
    summary: t(
      "Commits and pushes your work, opens a GitHub PR if needed, reviews it, then watches it and pushes fixes.",
      "Commite et pousse votre travail, ouvre une PR GitHub si besoin, la relit, puis la surveille et pousse des correctifs.",
    ),
    params: [p("[level]", false), p("[pr]", false), p("[+bot]", false)],
    effects: [
      doc(
        "files",
        t(
          "Commits and pushes your work and pushes fixes for review feedback and failing checks.",
          "Commite et pousse votre travail, et pousse des correctifs pour les retours de revue et les checks en échec.",
        ),
      ),
    ],
    notes: [
      t("/ship stop ends the watch.", "/ship stop met fin à la surveillance."),
    ],
    related: ["cc.skill.steward", "cc.skill.code-review"],
  }),
  skill({
    id: "cc.skill.simplify",
    category: "git-review",
    name: "/simplify",
    syntax: "/simplify [target]",
    summary: t(
      "Reviews changed code for reuse, simplification, efficiency and abstraction level, then applies the fixes.",
      "Relit le code modifié (réutilisation, simplification, efficacité, niveau d’abstraction) puis applique les correctifs.",
    ),
    params: [p("[target]", false)],
    effects: [
      doc(
        "files",
        t(
          "Applies the cleanup fixes.",
          "Applique les correctifs de nettoyage.",
        ),
      ),
    ],
    notes: [
      t(
        "It does not look for correctness bugs; use /code-review for that.",
        "Il ne cherche pas les bugs de correction ; utilisez /code-review pour cela.",
      ),
    ],
    related: ["cc.skill.code-review"],
  }),
  slash({
    id: "cc.slash.skill-doctor",
    category: "extensions",
    name: "/skill-doctor",
    syntax: "/skill-doctor",
    summary: t(
      "Shows the context cost and usage frequency of each skill, to find skills to turn off.",
      "Montre le coût en contexte et la fréquence d’usage de chaque skill, pour repérer ceux à désactiver.",
    ),
    minVersion: "2.1.252",
    conditions: [FEATURE_FLAGS],
    effects: [doc("read-only")],
    related: ["cc.slash.skills"],
  }),
  slash({
    id: "cc.slash.skills",
    category: "extensions",
    name: "/skills",
    syntax: "/skills",
    summary: t(
      "Lists available skills, with filtering, sorting by token count and toggling of each skill’s visibility.",
      "Liste les skills disponibles, avec filtre, tri par nombre de tokens et réglage de la visibilité de chacun.",
    ),
    effects: [
      doc(
        "config",
        t(
          "Visibility changes are saved when you close with Esc.",
          "Les changements de visibilité sont enregistrés à la fermeture avec Échap.",
        ),
      ),
    ],
    notes: [
      t(
        "Plugin skills, skills with disable-model-invocation: true and skills with a managed or --settings skillOverrides entry cannot be cycled.",
        "Les skills de plugins, ceux avec disable-model-invocation: true et ceux ayant une entrée skillOverrides gérée ou via --settings ne sont pas modifiables.",
      ),
      t(
        "Personal and project skills on disk are also shown, read-only, in TermHub’s Skills view.",
        "Les skills personnels et de projet présents sur le disque sont aussi affichés, en lecture seule, dans la vue Skills de TermHub.",
      ),
    ],
    related: ["cc.slash.reload-skills", "cc.slash.skill-doctor"],
  }),
  skill({
    id: "cc.skill.slides",
    category: "other",
    name: "/slides",
    syntax: "/slides [brief]",
    summary: t(
      "Makes a new presentation from your brief as a Claude Slides artifact.",
      "Crée une nouvelle présentation d’après votre brief comme artefact Claude Slides.",
    ),
    params: [p("[brief]", false)],
    example: "/slides a quarterly review of the platform team",
    minVersion: "2.1.265",
    conditions: [
      cond(
        "other",
        "Requires a session where artifacts are available and an account where the Slides template is available.",
        "Nécessite une session où les artefacts sont disponibles et un compte où le modèle Slides est disponible.",
      ),
      NO_ARTIFACT_PROVIDERS,
    ],
  }),
  slash({
    id: "cc.slash.status",
    category: "diagnostics",
    name: "/status",
    syntax: "/status",
    summary: t(
      "Opens the Settings Status tab showing version, model, account, connectivity and session kind.",
      "Ouvre l’onglet Status des réglages : version, modèle, compte, connectivité et type de session.",
    ),
    effects: [doc("read-only")],
  }),
  slash({
    id: "cc.slash.statusline",
    category: "interface",
    name: "/statusline",
    syntax: "/statusline",
    summary: t(
      "Configures the Claude Code status line from a description, or from your shell prompt without arguments.",
      "Configure la ligne d’état de Claude Code d’après une description, ou depuis votre invite shell sans argument.",
    ),
    effects: [doc("config")],
  }),
  skill({
    id: "cc.skill.steward",
    category: "git-review",
    name: "/steward",
    aliases: ["/ship:steward"],
    syntax: "/steward [pr] [+bot]",
    summary: t(
      "Watches your open GitHub PR in this session and pushes fixes for review feedback and failing checks, without a review first.",
      "Surveille votre PR GitHub ouverte dans la session et pousse des correctifs pour les revues et checks en échec, sans revue préalable.",
    ),
    params: [p("[pr]", false), p("[+bot]", false)],
    effects: [
      doc(
        "files",
        t(
          "Pushes fixes to the pull request.",
          "Pousse des correctifs sur la pull request.",
        ),
      ),
    ],
    notes: [
      t(
        "/steward stop ends the watch.",
        "/steward stop met fin à la surveillance.",
      ),
    ],
    related: ["cc.skill.ship"],
  }),
  slash({
    id: "cc.slash.stickers",
    category: "other",
    name: "/stickers",
    syntax: "/stickers",
    summary: t(
      "Checks whether Claude Code stickers are available.",
      "Vérifie la disponibilité des autocollants Claude Code.",
    ),
  }),
  slash({
    id: "cc.slash.stop",
    category: "sessions",
    name: "/stop",
    syntax: "/stop",
    summary: t(
      "Stops the attached background session, or the one you peek-reply to; transcript and worktree are kept.",
      "Arrête la session d’arrière-plan attachée, ou celle à laquelle vous répondez en aperçu ; transcription et worktree sont conservés.",
    ),
    related: ["cc.slash.exit", "cc.cmd.stop"],
  }),
  slash({
    id: "cc.slash.subtask",
    category: "sessions",
    name: "/subtask",
    syntax: "/subtask <task>",
    summary: t(
      "Spawns a background subagent that inherits the conversation, works on a task and reports back here.",
      "Lance un sous-agent d’arrière-plan qui hérite de la conversation, traite une tâche et rend compte ici.",
    ),
    params: [p("<task>", true)],
    conditions: [
      cond(
        "setting",
        "Not available when agent view is turned off.",
        "Indisponible quand la vue agents est désactivée.",
      ),
    ],
    related: ["cc.slash.fork", "cc.slash.branch"],
  }),
  slash({
    id: "cc.slash.tags",
    category: "account",
    name: "/tags",
    syntax: "/tags [tag=value ...|clear]",
    summary: t(
      "Chooses up to five admin-defined tags for this session’s usage, in some Enterprise organizations.",
      "Choisit jusqu’à cinq étiquettes définies par l’admin pour l’usage de cette session, dans certaines organisations Enterprise.",
    ),
    params: [p("[tag=value ...|clear]", false)],
    minVersion: "2.1.345",
    conditions: [
      cond(
        "plan",
        "Some Enterprise organizations; requires a claude.ai sign-in and a tag your admin turned on for Chats and sessions.",
        "Certaines organisations Enterprise ; nécessite une connexion claude.ai et une étiquette activée par l’admin pour Chats and sessions.",
      ),
      FEATURE_FLAGS,
      cond(
        "other",
        "Not available in cloud sessions.",
        "Indisponible dans les sessions cloud.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.tasks",
    category: "sessions",
    name: "/tasks",
    aliases: ["/bashes"],
    syntax: "/tasks",
    summary: t(
      "Shows and manages the session’s background work, including finished subagents.",
      "Affiche et gère le travail d’arrière-plan de la session, y compris les sous-agents terminés.",
    ),
  }),
  slash({
    id: "cc.slash.team-onboarding",
    category: "other",
    name: "/team-onboarding",
    syntax: "/team-onboarding",
    summary: t(
      "Generates a markdown onboarding guide for teammates from your last 30 days of Claude Code usage.",
      "Génère un guide d’accueil en markdown pour vos coéquipiers à partir de vos 30 derniers jours d’usage.",
    ),
    notes: [
      t(
        "For claude.ai Team and Enterprise subscribers it also returns a share link.",
        "Pour les abonnés claude.ai Team et Enterprise, il renvoie aussi un lien de partage.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.teleport",
    category: "cloud",
    name: "/teleport",
    aliases: ["/tp"],
    syntax: "/teleport",
    summary: t(
      "Pulls a cloud session into this terminal from a picker.",
      "Rapatrie une session cloud dans ce terminal depuis un sélecteur.",
    ),
    conditions: [
      cond(
        "plan",
        "Requires a claude.ai subscription.",
        "Nécessite un abonnement claude.ai.",
      ),
    ],
    effects: [doc("cloud")],
    related: ["cc.opt.teleport"],
  }),
  slash({
    id: "cc.slash.terminal-setup",
    category: "interface",
    name: "/terminal-setup",
    syntax: "/terminal-setup",
    summary: t(
      "Sets up the terminal: Shift+Enter newline keybinding, Apple Terminal bell, or iTerm2 clipboard access.",
      "Configure le terminal : raccourci Maj+Entrée pour les sauts de ligne, cloche d’Apple Terminal ou accès au presse-papiers d’iTerm2.",
    ),
    conditions: [
      cond(
        "platform",
        "The keybinding is for VS Code, Cursor, Devin Desktop, Alacritty or Zed; Apple Terminal and iTerm2 get other settings.",
        "Le raccourci concerne VS Code, Cursor, Devin Desktop, Alacritty ou Zed ; Apple Terminal et iTerm2 reçoivent d’autres réglages.",
      ),
    ],
    effects: [
      doc(
        "config",
        t(
          "Changes the terminal application’s configuration.",
          "Modifie la configuration de l’application terminal.",
        ),
      ),
    ],
  }),
  slash({
    id: "cc.slash.theme",
    category: "interface",
    name: "/theme",
    syntax: "/theme",
    summary: t(
      "Changes the color theme, including auto, colorblind, ANSI and custom themes.",
      "Change le thème de couleurs, dont auto, daltoniens, ANSI et thèmes personnalisés.",
    ),
  }),
  slash({
    id: "cc.slash.tui",
    category: "interface",
    name: "/tui",
    syntax: "/tui [classic|fullscreen]",
    summary: t(
      "Sets the terminal UI renderer and relaunches into it; without argument prints the active renderer.",
      "Choisit le moteur de rendu de l’interface terminal et relance dedans ; sans argument, affiche le moteur actif.",
    ),
    params: [p("[classic|fullscreen]", false)],
    notes: [
      t(
        "classic is accepted on v2.1.327 or later; default also selects the classic renderer.",
        "classic est accepté à partir de la v2.1.327 ; default sélectionne aussi le rendu classique.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.ultraplan",
    category: "cloud",
    name: "/ultraplan",
    syntax: "/ultraplan <prompt>",
    summary: t(
      "Formerly sent a planning task to a cloud session for review in the browser.",
      "Envoyait autrefois une tâche de planification à une session cloud pour relecture dans le navigateur.",
    ),
    params: [p("<prompt>", true)],
    docStatus: "removed",
    effects: [doc("cloud")],
    notes: [
      t(
        "Removed (the docs give no version); use plan mode instead.",
        "Retiré (la documentation ne précise pas de version) ; utilisez plutôt le mode plan.",
      ),
    ],
    related: ["cc.slash.plan"],
  }),
  slash({
    id: "cc.slash.ultrareview",
    category: "git-review",
    name: "/ultrareview",
    syntax: "/ultrareview [PR or branch]",
    summary: t(
      "Runs a deep multi-agent code review in a cloud sandbox on a PR or against a base branch or commit.",
      "Lance une revue de code approfondie multi-agents dans un bac à sable cloud, sur une PR ou face à une branche ou un commit de base.",
    ),
    params: [p("[PR or branch]", false)],
    conditions: [
      cond(
        "plan",
        "Includes 3 free runs on Pro, Max and Ultra, then requires usage credits.",
        "Inclut 3 exécutions gratuites sur Pro, Max et Ultra, puis nécessite des crédits d’usage.",
      ),
    ],
    effects: [doc("cloud")],
    notes: [
      t(
        "The preferred invocation is /code-review ultra.",
        "L’invocation recommandée est /code-review ultra.",
      ),
    ],
    related: ["cc.skill.code-review", "cc.cmd.ultrareview"],
  }),
  skill({
    id: "cc.skill.update-config",
    category: "configuration",
    name: "/update-config",
    syntax: "/update-config [request]",
    summary: t(
      "Describe a settings change, such as allowing a command or adding a hook, and Claude edits the matching settings.json.",
      "Décrivez un changement de réglage, comme autoriser une commande ou ajouter un hook, et Claude modifie le settings.json concerné.",
    ),
    params: [p("[request]", false)],
    effects: [doc("config")],
    notes: [
      t(
        "For options such as theme and model, use /config instead.",
        "Pour des options comme le thème ou le modèle, utilisez plutôt /config.",
      ),
    ],
    related: ["cc.slash.config"],
  }),
  slash({
    id: "cc.slash.upgrade",
    category: "account",
    name: "/upgrade",
    syntax: "/upgrade",
    summary: t(
      "Opens the upgrade page in the browser to switch to a higher plan tier.",
      "Ouvre la page de mise à niveau dans le navigateur pour passer à une offre supérieure.",
    ),
    conditions: [
      cond(
        "plan",
        "Does not show on Enterprise plans.",
        "N’apparaît pas sur les offres Enterprise.",
      ),
    ],
    notes: [
      t(
        "Printing the URL when no browser can open requires v2.1.323 or later.",
        "L’affichage de l’URL quand aucun navigateur ne peut s’ouvrir nécessite la v2.1.323 ou ultérieure.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.usage",
    category: "account",
    name: "/usage",
    aliases: ["/cost", "/stats"],
    syntax: "/usage",
    summary: t(
      "Shows session cost, plan usage limits and activity stats.",
      "Affiche le coût de la session, les limites d’usage de l’offre et les statistiques d’activité.",
    ),
    effects: [doc("read-only")],
    notes: [
      t(
        "The /stats alias opens on the Stats tab.",
        "L’alias /stats ouvre l’onglet Stats.",
      ),
    ],
    related: ["cc.slash.usage-credits"],
  }),
  slash({
    id: "cc.slash.usage-credits",
    category: "account",
    name: "/usage-credits",
    syntax: "/usage-credits",
    summary: t(
      "Opens your usage-credits billing settings in the browser, or sends a credits request to your admin.",
      "Ouvre les réglages de facturation des crédits d’usage dans le navigateur, ou envoie une demande de crédits à votre admin.",
    ),
    effects: [
      doc(
        "account",
        t(
          "Configures usage credits in your billing settings.",
          "Configure les crédits d’usage dans vos réglages de facturation.",
        ),
      ),
    ],
    notes: [
      t("Previously named /extra-usage.", "Anciennement /extra-usage."),
      t(
        "Printing the URL when no browser can open requires v2.1.205 or later.",
        "L’affichage de l’URL sans navigateur nécessite la v2.1.205 ou ultérieure.",
      ),
    ],
    related: ["cc.slash.usage", "cc.slash.rate-limit-options"],
  }),
  skill({
    id: "cc.skill.verify",
    category: "other",
    name: "/verify",
    syntax: "/verify",
    summary: t(
      "Confirms a code change works by building, running and observing the app rather than relying on tests.",
      "Vérifie qu’un changement fonctionne en construisant, lançant et observant l’application plutôt qu’en se fiant aux tests.",
    ),
    related: ["cc.skill.run", "cc.skill.run-skill-generator"],
  }),
  slash({
    id: "cc.slash.vim",
    category: "interface",
    name: "/vim",
    syntax: "/vim",
    summary: t(
      "Formerly toggled between Vim and Normal editing modes.",
      "Basculait autrefois entre les modes d’édition Vim et Normal.",
    ),
    docStatus: "removed",
    removedIn: "2.1.92",
    notes: [
      t(
        "Use /config, then Editor mode, instead.",
        "Utilisez plutôt /config, puis Editor mode.",
      ),
    ],
    related: ["cc.slash.config"],
  }),
  slash({
    id: "cc.slash.voice",
    category: "interface",
    name: "/voice",
    syntax: "/voice [hold|tap|off]",
    summary: t(
      "Toggles voice dictation, or turns it on in a given mode.",
      "Active ou désactive la dictée vocale, ou l’active dans un mode donné.",
    ),
    params: [p("[hold|tap|off]", false)],
    conditions: [
      cond(
        "plan",
        "Requires a Claude.ai account.",
        "Nécessite un compte Claude.ai.",
      ),
    ],
  }),
  slash({
    id: "cc.slash.web-setup",
    category: "cloud",
    name: "/web-setup",
    syntax: "/web-setup",
    summary: t(
      "Connects your GitHub account for cloud sessions using your local gh CLI credentials.",
      "Connecte votre compte GitHub aux sessions cloud à l’aide des identifiants locaux de la CLI gh.",
    ),
    effects: [doc("account"), doc("cloud")],
  }),
  skill({
    id: "cc.skill.whiteboard",
    category: "other",
    name: "/whiteboard",
    syntax: "/whiteboard [brief]",
    summary: t(
      "Makes a new whiteboard from your brief as a Claude Whiteboards artifact.",
      "Crée un nouveau tableau blanc d’après votre brief comme artefact Claude Whiteboards.",
    ),
    params: [p("[brief]", false)],
    example: "/whiteboard a service map of the checkout flow",
    minVersion: "2.1.323",
    conditions: [
      cond(
        "other",
        "Requires a session where artifacts are available and an account where the Whiteboards template is available.",
        "Nécessite une session où les artefacts sont disponibles et un compte où le modèle Whiteboards est disponible.",
      ),
    ],
  }),
  skill({
    id: "cc.skill.workflow-authoring",
    category: "extensions",
    name: "/workflow-authoring",
    syntax: "/workflow-authoring",
    summary: t(
      "Loads the reference for writing dynamic workflow scripts: API, resume behavior, patterns and examples.",
      "Charge la référence pour écrire des scripts de workflow dynamique : API, reprise, bonnes pratiques et exemples.",
    ),
    conditions: [
      cond(
        "setting",
        "Available when dynamic workflows are enabled.",
        "Disponible quand les workflows dynamiques sont activés.",
      ),
    ],
    minVersion: "2.1.248",
    related: ["cc.slash.workflows"],
  }),
  slash({
    id: "cc.slash.workflows",
    category: "sessions",
    name: "/workflows",
    syntax: "/workflows",
    summary: t(
      "Opens the workflow progress view to watch, pause, resume or save running and completed workflows.",
      "Ouvre la vue de progression pour suivre, suspendre, reprendre ou enregistrer les workflows en cours et terminés.",
    ),
    related: ["cc.skill.workflow-authoring", "cc.wf.deep-research"],
  }),
];
