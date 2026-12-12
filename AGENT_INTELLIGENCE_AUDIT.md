# TermHub — Agent Intelligence : audit Phase 0

**Date :** 2026-12-11. **Base auditée :** `main` @ `f31cc15` (v0.1.3).
**Portée :** audit et proposition d'architecture uniquement. Aucun fichier
applicatif, configuration ou donnée utilisateur n'a été modifié. Ce rapport
est le seul fichier créé.

Légende des sources (appliquée à chaque constat) :

| Marque | Signification |
|---|---|
| **[Code]** | Constat dans le code du dépôt (chemin:ligne). |
| **[Local]** | Vérifié sur cette machine (commande en lecture seule, sortie observée). |
| **[Doc]** | Documentation officielle de l'éditeur (URL). |
| **[Hyp.]** | Hypothèse non prouvée. |
| **[Reco.]** | Recommandation de l'audit. |
| **Non vérifié** | Information impossible à confirmer ; ce qui manque est indiqué. |

Commandes exécutées pour l'audit (toutes en lecture seule) : `git status/log`,
`ls`, `find`, `grep`, `head`, `strings`, `man tmux`, `git --version`,
`tmux -V`, `claude --version`, `claude --help`, `claude plugin --help`,
`codex --version`, `codex --help`, `codex plugin --help`,
`codex resume --help`. Aucune session tmux, aucun agent et aucune
conversation n'a été démarré.

---

## Synthèse

1. **Le socle Git en lecture seule est solide et réutilisable** pour le File
   Changes Explorer : runner sans shell, env assaini, `--no-optional-locks`,
   neutralisation des filtres, tests qui prouvent l'absence d'écriture dans
   `.git`. Il manque la lecture des **diffs** et des **compteurs de lignes**.
   Il manque aussi la séparation complète staged/unstaged par fichier pour un
   fichier modifié des deux côtés (le statut porte déjà deux booléens).
2. **Aucune brique Skills, catalogue de commandes, Inspector ou rendu
   Markdown n'existe.** Ce sont des modules nouveaux.
3. **Les capacités CLI détectées aujourd'hui sont minimales** : 4 booléens
   de reprise de session. Il n'existe aucune liste lisible par machine des
   commandes slash, ni pour Claude Code ni pour Codex. Un Command Center ne
   peut donc reposer que sur un **catalogue statique versionné issu de la
   documentation**, et doit l'afficher comme tel.
4. **Codex : les emplacements de skills documentés et ceux présents
   localement divergent.** La documentation indique `~/.agents/skills` ;
   le CLI installé range ses skills système sous `~/.codex/skills/.system`.
   C'est une décision à prendre.
5. **L'attribution d'un changement à un agent n'est pas prouvable** avec
   les données disponibles. Recommandation pour la v1 : aucune attribution,
   seulement « Source inconnue ».

---

## 1. Architecture réelle existante

### 1.1 Monorepo (npm workspaces) **[Code]**

| Package | Rôle | Fichiers clés |
|---|---|---|
| `apps/desktop` | Electron (Main / Preload / Renderer) | `src/main`, `src/preload/index.ts`, `src/renderer/src` |
| `packages/shared` | Contrats IPC + Zod + constantes | `src/ipc.ts` (1334 l.), `src/constants.ts`, `src/result.ts` |
| `packages/git` | Git en lecture seule, pur Node | `runner.ts`, `environment.ts`, `filters.ts`, `locate.ts`, `porcelain.ts`, `status.ts`, `client.ts` |
| `packages/agents` | Adaptateurs Claude Code / Codex, environnement shell de connexion, lecture de l'usage Claude | `types.ts`, `registry.ts`, `adapter-common.ts`, `claude-code.ts`, `codex.ts`, `environment.ts`, `process.ts`, `claude-usage.ts` |
| `packages/terminal-engine` | tmux en mode contrôle | `engine.ts`, `control-client.ts`, `tmux-cli.ts` |
| `packages/database` | SQLite + Drizzle, repositories | `schema.ts`, `drizzle/0000..0002_*.sql` |
| `packages/terminal-art` | Rendu ASCII | — |

### 1.2 Frontières Electron **[Code]**

- **Main** : chaque canal passe par `ipc/ipc-helper.ts`, qui vérifie
  l'émetteur (`security/sender.ts`), puis valide l'entrée avec Zod (schémas
  `.strict()`, cf. `tests/unit/ipc-strict-contract.test.ts`), puis renvoie
  un `IpcResult` (`shared/src/result.ts`). Handlers par domaine dans
  `main/ipc/*.ts`, services dans `main/services/*.ts`, assemblage dans
  `main/lifecycle/startup.ts`.
- **Preload** : API étroite par namespace (`preload/index.ts`,
  `git: { status }`, `agents: { list, openDocs, claudeUsage }`…), typée par
  `TermHubApi` (`shared/src/ipc.ts:~1260`).
- **Renderer** : React 19 + Zustand, sans routeur. Les vues sont un état
  `View = 'home' | 'workspace' | 'settings' | 'project'`
  (`renderer/src/stores/ui-store.ts:17`). Le Renderer n'importe que des
  types depuis la racine de `@termhub/shared` (garde-fou
  `tests/unit/renderer-imports.test.ts`).
- **CSP** : `img-src 'self' data:`, `connect-src 'self'`, `frame-src 'none'`
  (`main/security/csp.ts:4-16`). Un Markdown rendu ne peut donc pas charger
  de ressource distante : c'est utile pour le Skills Explorer.

### 1.3 Git **[Code]**

- `runCommand` (`packages/git/src/runner.ts:26`) :
  - tableau argv, `shell:false`, stdin ignoré ;
  - groupe de processus tué en cas de timeout (10 s) ou de dépassement de
    sortie (8 Mio) ;
  - stderr n'est jamais renvoyé.
- `buildGitEnv` (`environment.ts:36`) :
  - supprime tous les `GIT_*`, `EDITOR` et `VISUAL` hérités ;
  - impose `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C`,
    `GIT_ALLOW_PROTOCOL=''` et `GIT_NO_LAZY_FETCH=1`.
- `gitBaseArgs` (`environment.ts:57`) :
  `--no-optional-locks -c core.fsmonitor=false -C <dir>`.
- Neutralisation des filtres clean/smudge/process (`filters.ts`). Le dépôt
  est refusé au-delà de 64 pilotes ou si un nom est dangereux.
- `readGitStatus` (`status.ts:79`) : `status --porcelain=v2 --branch -z
  --untracked-files=normal --ignore-submodules=all`, parsé par
  `parsePorcelainV2` (`porcelain.ts:75`).
- Résultat `GitStatus` (`shared/src/ipc.ts:726-820`) :
  - états `repository | not-repository | missing | unavailable | error` ;
  - `files[]` plafonné à `MAX_GIT_FILES = 500` (`constants.ts:167`) ;
  - chaque fichier porte `kind`, `staged`, `unstaged` et `originalPath`
    (renommage) ;
  - `counts` est toujours complet.
- `GitService` (`main/services/git-service.ts`) :
  - le Renderer n'envoie **jamais de chemin**, seulement `projectId` ou
    `sessionId` ;
  - cache de 1,5 s, dé-duplication des appels concurrents ;
  - pour une session vivante, suit le `cd` via tmux `pane_current_path`
    (`lifecycle/startup.ts:362`) ;
  - n'écrit jamais de chemin ni de nom de fichier dans les journaux.
- Renderer :
  - `GitPanel.tsx` (vue Projet : liste des fichiers, « Actualiser ») ;
  - `GitStatusSegment.tsx` (barre d'état) ;
  - `stores/git-store.ts` ;
  - `lib/git-scheduler.ts` (rafraîchissement toutes les 10 s, au focus et à
    la sélection).
- Tests :
  - `packages/git/test/status.integration.test.ts:220` prouve que `status`
    n'écrit jamais `.git` (pas d'`index.lock`, index non réécrit), avec un
    témoin contraire ;
  - `status-untrusted-config.integration.test.ts` couvre la configuration
    hostile ;
  - e2e : `tests/e2e/phase7-git.spec.ts`.

### 1.4 Agents **[Code]**

- Contrat `AgentAdapter` (`packages/agents/src/types.ts:42`) : `detect`,
  `buildStartCommand`, `buildResumeCommand`, commandes en
  `{ executable, args }`.
- `AgentInfo` (`shared/src/ipc.ts:1096`) :
  - `status` : `available | missing | unsupported | error` ;
  - champs `path`, `version`, `reason`, `docsUrl` ;
  - `capabilities` : 4 booléens (`assignSessionId`, `resumeById`,
    `continueLast`, `resumePicker`), dérivés de `--help` par
    `helpDefinesOption` / `helpListsSubcommand` (`adapter-common.ts:62-75`).
- Détection :
  - PATH issu du shell de connexion (`environment.ts:138`), sondes de 5 s
    plafonnées à 1 Mio, `NO_COLOR=1`, cwd = home (`process.ts:29`) ;
  - Codex : recherche de secours dans
    `ChatGPT.app/Contents/Resources/codex-cli/bin` (`codex.ts:31`) ;
  - cache jusqu'à `list({ refresh: true })` (`registry.ts:76`).
- `ClaudeUsageService` (`main/services/claude-usage-service.ts`) lit le
  transcript interne de Claude Code (`~/.claude/projects/<slug>/<id>.jsonl`)
  pour estimer le contexte. Risque accepté par l'utilisateur le 2026-12-08 :
  format **non documenté** (`claude-usage.ts:4-28`).
- Le shell n'est pas un adaptateur. Il est traité par `ShellInfo` et
  `detectShell` (`environment.ts:99`).

### 1.5 tmux **[Code]**

`getSessionDetails` (`terminal-engine/src/engine.ts:84`) expose déjà,
via le canal `terminal:get-session-info` : `activityAt`
(`session_activity`), `panePid`, `paneCurrentCommand`, `paneCurrentPath`,
`paneDead`, ainsi que la taille. Le type est `TmuxSessionDetails`
(`ipc.ts:968`) et l'UI est `SessionInfoBar.tsx`. Les formats
`session_activity`, `pane_current_command` et `pane_pid` sont confirmés
par `man tmux` (tmux 3.8) **[Local]**.

### 1.6 Persistance **[Code]**

Les tables sont définies dans `packages/database/src/schema.ts` :
`projects`, `sessions`, `agent_sessions` (`provider`,
`external_session_id`, `metadata` JSON), `terminal_views`,
`workspace_state`, `preferences` (clé/valeur JSON) et `session_events`.
Il y a trois migrations (`drizzle/0000..0002`).

`sessions.last_active_at` n'est mis à jour que lors des événements de
cycle de vie (création, attachement : `session-service.ts:286,419,505,561`).
**Ce n'est pas une mesure d'activité de l'agent.**

### 1.7 Palette et actions **[Code]**

- `CommandPalette.tsx` (⌘K) : sessions, sessions non liées, projets, et
  12 actions (`CommandPalette.tsx:55-65`).
- `lib/palette-search.ts` : classement pur, types
  `'session' | 'unlinked' | 'project' | 'action'`.
- `lib/palette-actions.ts` : masque les actions inapplicables.
- `lib/app-actions.ts` et `MENU_COMMANDS` : registre unique des actions
  natives, partagé par le menu, la palette et les raccourcis.

---

## 2. État des fonctionnalités par rapport au périmètre

| Module | Présent | Manquant |
|---|---|---|
| File Changes Explorer | Statut Git en lecture seule, liste des fichiers (≤ 500) par type, drapeaux staged/unstaged, renommages, conflits (`unmerged`), non suivis, date de scan, rafraîchissement forcé, états d'erreur | Diff (aucun), compteurs de lignes, vue dédiée, recherche et filtres, regroupement staged/unstaged distinct, détection binaire et taille, révéler dans le Finder, copie d'un extrait, projets non-Git, attribution |
| Skills Explorer | Rien | Tout |
| Agent Command Center | Détection version, chemin et 4 capacités de reprise ; lien vers la doc | Catalogue de commandes et d'options, commandes slash, fiches, statut de vérification |
| Agent Inspector | Fragments dispersés : `SessionInfoBar` (tmux), `AgentInfo`, `ClaudeUsageStatus`, `GitStatus` par session | Vue agrégée, disponibilité et fraîcheur par champ |
| Intelligent Palette | Palette ⌘K avec registres d'actions, de sessions et de projets | Skills, commandes agents, sources et marquage « non vérifié » |
| Vues « Agents » / « Agent Activity » | **Absentes**. La spec cite « Agent Activity » et « vue Agents » comme points d'accès, mais elles n'existent pas (`ui-store.ts:17`). | — |

---

## 3. Réutilisables

| Élément | Chemin | Réutilisation proposée |
|---|---|---|
| `runCommand`, `buildGitEnv`, `gitBaseArgs`, `filterNeutralizationArgs` | `packages/git/src/*` | Toute nouvelle commande `git diff` doit passer par eux **sans exception** |
| `parsePorcelainV2`, `GitFileChange`, `GitStatusRequestSchema` (ids, jamais de chemin) | `porcelain.ts`, `ipc.ts:734` | Base de la liste des changements ; même modèle de requête par id |
| `GitService` (cache, in-flight, `resolveDirectory`) | `main/services/git-service.ts` | Étendre plutôt que dupliquer (même résolution de répertoire) |
| `git-scheduler`, `git-store`, `git-status.ts` (libellés des types) | `renderer/src/lib`, `stores` | Rafraîchissement et méta par type de fichier |
| Helpers de test git (`makeRepo`, `snapshotTree`, `ISOLATION_ENV`) | `packages/git/test/helpers.ts`, `tests/helpers/git.ts` | Preuve de non-mutation des diffs |
| `AgentRegistry`, `AgentInfo`, `runProbe`, `stripAnsi`, `helpDefinesOption`, `helpListsSubcommand` | `packages/agents/src/*` | Command Center : version et options détectées localement |
| `getSessionDetails` / `TmuxSessionDetails` | `engine.ts:84` | Inspector : processus, commande courante, dernière activité tmux |
| `ClaudeUsageService` (garde de chemin sous la racine) | `claude-usage-service.ts` | Modèle de lecture défensive de fichiers d'agent |
| `ipc-helper` (émetteur + Zod + `IpcResult`) | `main/ipc/ipc-helper.ts` | Tous les nouveaux canaux |
| `palette-search`, `palette-actions`, `app-actions` | `renderer/src/lib` | Palette : ajouter des types d'entrée, pas un second index |
| i18n (`messages/{en,fr}/<area>.ts`) | `renderer/src/lib/i18n` | Nouvelles zones `changes`, `skills`, `commands`, `inspector` |
| `clipboard.ts` (`copyText`) | `renderer/src/lib` | Copie du chemin, de l'extrait ou de la commande |

---

## 4. Écarts par rapport à la spécification

1. **Diff absent.** `git diff` n'est appelé nulle part. Il faut deux
   lectures séparées : `git diff` (arbre de travail ↔ index) et
   `git diff --cached` (index ↔ HEAD).
2. **Liste plafonnée à 500 fichiers** (`MAX_GIT_FILES`). L'explorateur
   doit paginer, ou accepter un plafond plus haut avec un indicateur
   « tronqué ».
3. **Fichiers non suivis.** Leur contenu n'est pas lisible par `git diff`
   sans `--no-index`. Il faut une lecture bornée côté Main.
4. **Actions « ouvrir », « révéler » et « copier » absentes pour les
   fichiers.** `shell.showItemInFolder` et `shell.openPath` ne sont pas
   utilisés (`grep` : seuls des `openExternal` vers des URL fixes).
5. **Aucun rendu Markdown** ni dépendance associée. Aucun
   `dangerouslySetInnerHTML` dans le Renderer.
6. **Aucune notion de « skill » ni de catalogue de commandes** dans
   `shared` ou `agents`.
7. **`lastActiveAt` ≠ activité.** La spec demande « dernière activité
   détectée ». La seule source réelle est tmux `session_activity` (activité
   du terminal, pas de l'agent).
8. **`session_events` existe** mais ne trace pas d'événements fichier. Il
   ne peut pas servir à l'attribution.
9. **Navigation** : aucune entrée Agents ni Changes. Il faut décider
   comment les intégrer (voir §11).

---

## 5. Capacités réellement vérifiées des CLI supportés

### 5.1 Environnement **[Local]**

| Outil | Version | Chemin |
|---|---|---|
| git | 2.50.1 (Apple Git-155) | `/usr/bin/git` |
| tmux | 3.8 | `/opt/homebrew/bin/tmux` |
| Claude Code | 2.1.345 | `~/.local/bin/claude` (aussi `/usr/local/bin/claude`) |
| Codex CLI | 0.174.0-alpha.17 | `/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`. C'est un script shell qui lance `../CodexCLI.app/Contents/MacOS/codex`. Il n'est **pas** dans le PATH. |

### 5.2 Claude Code 2.1.345

**Vérifié localement (`claude --help`) [Local] :**

- **Options de lancement et de reprise** (déjà utilisées) : `-r, --resume
  [value]`, `-c, --continue`, `--session-id <uuid>`, `-v, --version`.
- **Options utiles au Command Center**, listées par `--help` :
  - accès et configuration : `--add-dir`, `--agents`, `--plugin-dir`,
    `--plugin-url`, `--setting-sources`, `--settings` ;
  - commandes, skills et MCP : `--disable-slash-commands`,
    `--strict-mcp-config` ;
  - prompt système : `--system-prompt`, `--system-prompt-snapshot` ;
  - outils et sessions : `--tools`, `--teleport`, `--tmux`,
    `-w, --worktree`, `--safe-mode`, `--verbose`.
- **Sous-commandes** : `accept-program`, `agents`, `attach`, `auth`,
  `auto-mode`, `doctor`, `gateway`, `import`, `install`, `logs`, `mcp`,
  `plugin|plugins`, `purge`, `respawn`, `rm`, `setup-token`, `stop|kill`,
  `ultrareview`, `update|upgrade`.
- **Sous-commandes de `claude plugin`** : `configure`, `details`,
  `disable`, `enable`, `eval`… (les entrées suivantes n'ont pas été lues).

**Documentation officielle [Doc] :**

- Liste des commandes slash intégrées :
  <https://code.claude.com/docs/en/commands>. Plus de 100 entrées, dont une
  partie sont des « bundled skills » et non des commandes fixes.
  - **Aucune liste lisible par machine n'est documentée.** La page dit :
    « Type `/` to see the commands available to you. »
- L'URL `/docs/en/slash-commands` renvoie la page Skills : l'ancienne URL
  est redirigée.

**Non vérifié :**

- Une sortie JSON de `claude plugin list` ou `claude agents`. L'aide n'a
  pas été lue au-delà des premières lignes, et l'audit n'exécute pas ces
  commandes, car elles lisent l'état de compte et de configuration de
  l'utilisateur.
- La complétude de la liste des commandes slash au-delà de
  `/reload-plugins`, que l'outil de lecture a résumée plutôt que citée.

### 5.3 Codex CLI 0.174.0-alpha.17

**Vérifié localement (`codex --help`, `codex resume --help`, `codex plugin
--help`) [Local] :**

- **Sous-commandes** :
  - sessions : `agents`, `resume` (`--last`), `fork`, `queue`, `archive`,
    `unarchive`, `delete`, `migrate-rollouts` ;
  - exécution : `exec`, `review`, `apply`, `sandbox`, `exec-server` ;
  - compte : `login`, `logout` ;
  - extensions : `mcp`, `plugin` (`add`, `list`, `marketplace`, `remove`),
    `features` ;
  - serveur et application : `app-server`, `remote-control`, `app`,
    `cloud` ;
  - maintenance : `completion`, `update`, `doctor`, `debug`,
    `migrate-nfs-db`, `help`.
- **Options globales** : `-c, --config <key=value>`, `--enable`,
  `--disable`, `--remote`, `[PROMPT]`, entre autres.
- **Exposé à des commandes dangereuses** dans le catalogue : `delete`,
  `apply` (`git apply` sur l'arbre de travail), `logout`, `update`,
  `plugin remove`, `migrate-nfs-db` (« in place »). Elles doivent être
  marquées comme risquées et ne jamais être exécutables en v1.
- `--version` répond (`codex-cli 0.174.0-alpha.17`) bien que
  l'adaptateur le considère comme non documenté (`codex.ts:67`).

**Documentation officielle [Doc] :**

- `developers.openai.com/codex/...` redirige (HTTP 308) vers
  `learn.chatgpt.com/docs/...`.
- Commandes slash :
  <https://learn.chatgpt.com/docs/developer-commands?surface=cli>. Environ
  60 entrées, par exemple `/permissions`, `/model`, `/skills`, `/review`,
  `/diff`, `/resume`, `/fork`, `/status`, `/init`, `/mcp`.
  - **Aucune liste lisible par machine n'est documentée.**
- `CODEX_DOCS_URL` dans `codex.ts:19` pointe encore vers l'ancienne URL,
  qui fonctionne via la redirection.

**Non vérifié :**

- La liste exacte des commandes slash : la page fait environ 147 000
  caractères, dont environ 7 500 n'ont pas été lus.
- La correspondance entre cette liste et la version alpha installée.

### 5.4 Shell **[Code]**

Il n'y a pas de catalogue : seulement `$SHELL` validé contre `/etc/shells`
(`environment.ts:99`). Les commandes shell ne relèvent pas du Command
Center, à l'exception des actions TermHub.

### 5.5 Conséquence **[Reco.]**

Le catalogue doit être **statique, versionné et sourcé**. Chaque entrée
porte son URL de documentation et une plage de versions vérifiée. Les
options de lancement peuvent en plus être confirmées localement avec
`helpDefinesOption` (statut « détecté localement »).

Les commandes slash ne peuvent **jamais** être détectées localement. Leur
statut doit rester « documenté (version X) » ou « non vérifié pour la
version installée ».

---

## 6. Emplacements et formats de skills par agent

### 6.1 Claude Code

**[Doc]** <https://code.claude.com/docs/en/skills> :

| Portée | Chemin |
|---|---|
| Entreprise | `<répertoire managed settings>/.claude/skills/<nom>/SKILL.md` |
| Personnel | `~/.claude/skills/<nom>/SKILL.md` |
| Projet | `.claude/skills/<nom>/SKILL.md`, du cwd jusqu'à la racine du dépôt |
| Imbriqué | `<sous-dossier>/.claude/skills/<nom>/SKILL.md` (chargé à l'usage) |
| `--add-dir` | `<dir>/.claude/skills/...` (nom préfixé) |
| Plugin | `<plugin>/skills/<nom>/SKILL.md`, invoqué `/plugin:nom` |
| Compte claude.ai | `~/.claude/skills/synced/` (`synced` est un nom réservé) |
| Ancien format | `.claude/commands/*.md`. Fonctionne toujours ; un skill de même nom l'emporte ; les sous-dossiers donnent `/dir:nom`. |

- **Frontmatter YAML** : tous les champs sont optionnels, `description`
  recommandé, champs inconnus ignorés. Champs documentés : `name`,
  `description`, `when_to_use`, `argument-hint`, `arguments`,
  `disable-model-invocation`, `user-invocable`, `allowed-tools`,
  `disallowed-tools`, `context`, `agent`, `paths`, `hooks`, `metadata`,
  `model`, `effort`, `background`, `shell`, `license`, `compatibility`.
- **Priorité** : Entreprise > Personnel > Projet ; skill > commande
  `.claude/commands` ; les skills de plugin sont préfixés par un namespace
  et coexistent avec les autres.

**[Local]** :

- `~/.claude/skills/reverse-engineer-anything/SKILL.md` (frontmatter
  `name`, `description`, `metadata`) et `~/.claude/skills/synced/<uuid>`.
- Pas de `~/.claude/commands` ; pas de `.claude/` dans le dépôt TermHub.
- 276 fichiers `SKILL.md` sous `~/.claude/plugins/cache/...`.
- `~/.claude/plugins/installed_plugins.json`, au format
  `{version, plugins: {"nom@marketplace": [{scope, installPath, version,
  …}]}}`.

**Non vérifié** :

- La structure de `~/.claude/plugins/` (cache, `installed_plugins.json`)
  **n'est pas documentée comme interface stable**. La lire reproduit le
  risque accepté pour `claude-usage`. L'alternative documentée, une
  commande CLI de listage en JSON, n'est pas confirmée.
- Le chemin du répertoire « managed settings » sur macOS : la
  documentation lue ne donne qu'un exemple Linux.

### 6.2 Codex

**[Doc]** <https://learn.chatgpt.com/docs/build-skills> (« open agent
skills standard ») :

| Portée | Chemin documenté |
|---|---|
| Utilisateur | `$HOME/.agents/skills` |
| Dépôt | `.agents/skills` du cwd jusqu'à la racine du dépôt |
| Admin | `/etc/codex/skills` |
| Système | Intégrés à Codex (`skill-creator`, `skill-installer`…) |

- **Entrée** : `SKILL.md`, avec en option `scripts/`, `references/`,
  `assets/` et `agents/openai.yaml`.
- **Frontmatter** : `name` et `description` **obligatoires**.
- **Doublons** : pas de priorité documentée. « Codex doesn't merge them;
  both can appear in skill selectors. »
- **Fiabilité de la source** : ces faits proviennent d'un résumé de la
  page par l'outil de lecture, pas d'une citation intégrale.

**[Local]** :

- `~/.codex/skills/` contient seulement `.system/` : `create-statusline`,
  `imagegen`, `openai-docs`, `review-agent`, `skill-creator`,
  `skill-installer`, plus un fichier marqueur.
- Frontmatter observé : `name`, `description`, `metadata`.
- Pas de `~/.agents/skills`.
- Les chaînes du binaire installé contiennent `codex-home-skills`,
  `.agents/skills`, `user-agent-skills`, `system-skills`, `plugins/cache`
  et `repository-scoped`.
- Le `skill-creator` fourni mentionne `$CODEX_HOME/skills/<skill-name>`.
- `~/.codex/config.toml` déclare des plugins (`[plugins."…@openai-bundled"]`).

**Divergence** :

- La documentation ne cite pas `~/.codex/skills`. La version installée
  l'utilise pour ses skills système et semble aussi lire
  `$CODEX_HOME/skills`. **[Hyp.]** à partir des chaînes du binaire, ce qui
  n'est pas une preuve de comportement.
- **Non vérifié** : l'ordre et la priorité effectifs dans la version
  installée, ainsi que l'emplacement des skills de plugins Codex.
- **[Reco.]** Indexer les deux emplacements. Marquer
  `~/.codex/skills` comme « détecté localement, non documenté ».

### 6.3 Compatibilité

Les deux agents utilisent `SKILL.md` avec un frontmatter YAML, mais les
champs obligatoires, les priorités et les métadonnées annexes diffèrent.

**[Reco.]** Prévoir un détecteur par agent. Le champ
`compatibility: confirmed | unknown` n'est `confirmed` que pour l'agent
dont l'emplacement est documenté. On n'infère jamais qu'un skill Claude
fonctionne dans Codex, ni l'inverse.

---

## 7. Stratégie Git et stratégie non-Git

### 7.1 Git (lecture seule) **[Reco.]**

Chaque appel passe par `runCommand(executable, [...gitBaseArgs(root),
...filterNeutralizationArgs(names), ...])` avec l'environnement
`buildGitEnv`, comme `status`.

| Besoin | Commande proposée | Garde-fous supplémentaires |
|---|---|---|
| Liste et statuts | `status --porcelain=v2 --branch -z` (existant) | Inchangé |
| Lignes ± non indexées | `diff --numstat -z --no-ext-diff --no-textconv --no-color -M` | `-c diff.external=` ; binaire = `-\t-` |
| Lignes ± indexées | idem + `--cached` | idem |
| Diff d'un fichier | `diff [--cached] --no-ext-diff --no-textconv --no-color -M --unified=3 -- <path>` | `--` obligatoire ; plafond de sortie (≈ 1 Mio) puis état `too-large` |
| Fichier non suivi | **Pas de git** : lecture bornée dans Main (`lstat`, refus des symlinks sortants, plafond de taille, détection binaire par octet NUL) | Chemin réel sous `root` |
| Conflits (`u`) | v1 : afficher le statut sans diff (« conflit, diff non affiché ») ; `--cc` à étudier plus tard | — |

Points de sécurité **[Hyp.] à prouver par des tests d'intégration** :

- `git diff` sur l'arbre de travail passe par les filtres clean : la
  neutralisation existante doit donc être réappliquée.
- `--no-textconv` et `--no-ext-diff` empêchent les pilotes `diff=`
  définis par `.gitattributes` et la configuration.
- `--no-optional-locks` empêche le rafraîchissement de l'index.

Ces trois points doivent être prouvés par des tests comme
`status-untrusted-config.integration.test.ts` (fichier marqueur écrit par
un pilote hostile) et `status.integration.test.ts:220` (`snapshotTree`).

Modèle d'accès :

- Le Renderer n'envoie jamais un chemin libre. Il envoie
  `{ projectId | sessionId, path, area }`.
- Main vérifie que `path` figure dans la **dernière liste de statut** qu'il
  a lui-même produite pour ce répertoire (liste blanche), puis le passe
  après `--`. Aucune traversée n'est possible.

Base de comparaison affichée : « Arbre de travail ↔ index » et « Index ↔
HEAD (`<oid abrégé>`) » ; « initial » quand il n'y a pas encore de commit.

### 7.2 Projets sans Git **[Reco.]**

- **v1 : pas de snapshot.** Afficher « Ce projet n'est pas un dépôt Git :
  le suivi des changements n'est pas disponible ».
- **Proposition pour plus tard** (décision requise) : snapshots
  **explicites** déclenchés par l'utilisateur.
  - Contenu : manifeste `{chemin, taille, mtime, sha256}`, et contenu
    uniquement pour les fichiers texte de 256 Kio au plus.
  - Emplacement : `userData/change-snapshots/<projectId>/`.
  - Plafonds : 20 000 fichiers et 200 Mio ; exclusions par défaut
    (`node_modules`, `.venv`, `dist`, `build`, `.next`, `target`…) et
    configurables.
  - Une durée de vie (TTL) et une suppression explicite. Pas de table
    SQLite (fichiers reconstructibles).
  - Sans contenu stocké, on ne peut afficher que « modifié », sans diff.

### 7.3 Attribution aux agents **[Reco.]**

Sources disponibles et leur valeur probante :

| Source | Disponible | Valeur probante |
|---|---|---|
| cwd de la session (`workingDirectory`, `pane_current_path`) | Oui | Faible : un même dossier peut être partagé par plusieurs sessions et par l'utilisateur |
| Fenêtre temporelle (`session_activity`, `mtime`) | Oui | Faible : corrélation, pas causalité |
| Transcripts d'agents (outils Edit/Write) | Claude : format **non documenté** ; Codex : **Non vérifié** | Élevée mais fragile ; demande une décision explicite de risque |
| Hooks d'agent (PostToolUse…) | Exigerait de modifier la configuration de l'agent | Interdit sans autorisation (CLAUDE.md §6) |

v1 : aucune attribution, ou au plus « Possiblement associé à
<session> » quand **une seule** session TermHub vivante a ce cwd ou un
sous-dossier, avec une info-bulle sur la nature probabiliste.
**Décision requise.**

---

## 8. Architecture cible

Principes : aucun nouveau package n'est nécessaire au départ. On étend
`packages/git` et `packages/agents` (Node pur, testables), puis on ajoute
des services dans Main et des vues dans le Renderer.

| Service | Emplacement | Rôle | Persistance | Cache / invalidation | Événements |
|---|---|---|---|---|---|
| **Change Scanner** | `packages/git/src/diff.ts`, `numstat.ts` ; `main/services/changes-service.ts` (ou extension de `GitService`) | Liste + numstat + diff par fichier ; lecture des non suivis | Aucune | Réutilise le cache de 1,5 s et les appels partagés ; liste blanche des chemins par scan (`scanId`) ; annulation via un `AbortSignal` propagé au runner (à ajouter : aujourd'hui seul le timeout tue le processus) | Aucun (pull + scheduler existant) |
| **Skill Discovery Registry** | `packages/agents/src/skills/{claude,codex,frontmatter}.ts` ; `main/services/skills-service.ts` | Détecteurs par agent et portée ; parse du frontmatter (YAML restreint) ; doublons ; empreintes | Aucune en v1 ; « changé depuis la dernière indexation » = comparaison des empreintes en mémoire, ou clé `skills.index` dans `preferences` (sans migration) si la persistance entre redémarrages est voulue | Index en mémoire, re-scan explicite ou au focus (limité) ; pas de `fs.watch` en v1 | `skills:changed` facultatif |
| **Agent Capability Registry** | `packages/agents/src/catalog/{claude-code,codex,termhub}.ts` (données statiques sourcées) + vérification locale | Fusionne le catalogue documenté, les options confirmées par `--help` et la version installée | Aucune (code versionné) | Lié au cache `AgentRegistry.list` | Aucun |
| **Agent Inspector Service** | `main/services/inspector-service.ts` | Agrège session (DB), tmux (`getSessionDetails`), `AgentInfo`, `GitStatus`, `ClaudeUsageStatus`, skills accessibles | Aucune | Fraîcheur par champ (`checkedAt`) | Réutilise `sessions:changed` |
| **Command Palette Index** | Renderer uniquement : `lib/palette-search.ts` étendu | Nouveaux types `skill`, `agent-command` ; sources : stores existants | Aucune | Celui des stores | — |

Renderer :

- nouvelles vues `View = … | 'changes' | 'agents'` (sous-onglets Commands
  et Skills) ;
- Inspector en panneau contextuel du Workspace, ouvert depuis
  `SessionInfoBar` ;
- stores `changes-store`, `skills-store`, `capabilities-store` ;
- zones i18n correspondantes.

Rendu Markdown : choisir une bibliothèque sans HTML brut, ou un rendu
« texte brut + coloration minimale ». Les liens ne sont jamais ouverts
automatiquement ; les images sont neutralisées (la CSP les bloque déjà).
**Décision requise sur la dépendance.**

Actions sur fichiers :

- « Révéler dans le Finder » (`shell.showItemInFolder`) : sûr.
- « Ouvrir » avec `shell.openPath` **peut exécuter** un `.app`, un
  `.command` ou un `.terminal`. **[Reco.]** v1 : révéler et copier
  seulement ; ou bien « Ouvrir » limité aux extensions texte connues,
  après confirmation.

---

## 9. Contrats IPC et schémas proposés (brouillon, à figer avant parallélisation)

Toutes les requêtes sont `.strict()`, ne transportent que des ids, et
renvoient `IpcResult`.

```ts
// changes:list
ChangesListRequest = { projectId?: ProjectId; sessionId?: SessionId; force?: boolean } // exactement un id
type ChangeArea = 'staged' | 'unstaged' | 'untracked' | 'conflicted';
interface ChangeEntry {
  path: string; originalPath: string | null;
  kind: GitFileChange['kind']; area: ChangeArea;
  added: number | null; deleted: number | null;    // null = binaire ou inconnu
  binary: boolean;
}
type ChangesListing =
  | { state: 'repository'; scanId: string; root: string; base: { headOid: string | null; initial: boolean };
      entries: ChangeEntry[]; totals: { files: number; added: number; deleted: number };
      truncated: boolean; checkedAt: number }
  | Exclude<GitStatus, { state: 'repository' }>;       // réutilise les états existants

// changes:diff
ChangesDiffRequest = { projectId?; sessionId?; scanId: string; path: string(max 4096); area: ChangeArea }
type FileDiff =
  | { kind: 'text'; hunks: { header: string; lines: { type: ' ' | '+' | '-'; oldNo: number | null; newNo: number | null; text: string }[] }[]; truncated: boolean }
  | { kind: 'binary' } | { kind: 'too-large'; bytes: number }
  | { kind: 'conflict' } | { kind: 'stale' }          // scanId périmé ou chemin absent
  | { kind: 'error'; reason: string };

// changes:reveal  { projectId?; sessionId?; scanId; path } -> void

// skills:list
SkillsListRequest = { refresh?: boolean; projectId?: ProjectId }
interface SkillEntry {
  id: string;                                          // opaque, attribué par Main
  name: string | null; description: string | null;
  agent: 'claude-code' | 'codex'; format: 'claude-skill' | 'claude-command' | 'agent-skill';
  scope: 'enterprise' | 'user' | 'project' | 'plugin' | 'system' | 'synced' | 'other';
  source: 'documented' | 'detected-locally';
  compatibility: 'confirmed' | 'unknown';
  path: string; entryFile: string; modifiedAt: number | null;
  origin: string | null;                               // nom du plugin, etc.
  state: 'ok' | 'malformed' | 'unreadable' | 'too-large';
  warnings: string[]; duplicateOf: string[];
}
// skills:read { id } -> { content: string (≤ 256 Kio); truncated: boolean; modifiedAt: number }

// agents:capabilities
CapabilitiesRequest = { agentType: 'claude-code' | 'codex' | 'termhub' }
interface CommandCard {
  id: string; name: string;
  category: 'launch' | 'cli-option' | 'slash' | 'skill' | 'termhub-action';
  agent: AgentType | 'termhub'; versionRange: string | null;
  description: string; syntax: string; parameters: { name: string; description: string }[];
  verification: 'documented' | 'detected-locally' | 'user-provided' | 'unverified';
  sourceUrl: string | null; risk: 'none' | 'modifies-files' | 'destructive' | 'account' | 'network';
  example: string | null;                              // exemple vérifié uniquement
}

// agents:inspect { sessionId } -> InspectorSnapshot
type Field<T> = { state: 'available'; value: T; checkedAt: number; source: string }
              | { state: 'unknown' | 'unsupported' | 'unavailable' | 'error'; reason: string | null; checkedAt: number };
```

Persistance : **aucune migration SQLite** n'est nécessaire en v1. Tout est
reconstructible : statuts Git, index des skills, catalogue dans le code.

---

## 10. Tâches indépendantes et dépendances

```
T0  Contrats figés (shared/ipc.ts + schémas + tests contrat)        ← bloque tout
T1  packages/git : numstat, diff, AbortSignal, intégration non-mutation   (T0)
T2  Main changes-service + IPC + preload                                  (T0, T1)
T3  Renderer vue Changes (liste, filtres, diff, i18n)                     (T0 ; mocks avant T2)
T4  packages/agents/skills : détecteurs Claude/Codex + frontmatter        (T0)
T5  Main skills-service + IPC                                              (T4)
T6  Renderer Skills Explorer + rendu Markdown sûr                          (T0, décision Markdown)
T7  Catalogue statique sourcé (Claude, Codex, actions TermHub) + vérif --help (T0)
T8  Renderer Command Center                                                (T7)
T9  Inspector service + panneau                                            (T2, T5, T7)
T10 Palette : nouveaux types d'entrée                                      (T3, T6, T8)
T11 Navigation : entrées Changes / Agents                                  (décision UX)
```

Parallélisable sans conflit de fichiers après T0 :

- {T1, T2, T3} : agents Git / Main / Frontend ;
- {T4, T5} ;
- T7.

T9 et T10 viennent en dernier.

---

## 11. Risques, limites et questions produit

| # | Risque / limite | Impact | Mitigation |
|---|---|---|---|
| R1 | Pilotes diff/textconv/filtres d'un dépôt hostile exécutés par `git diff` | Exécution de code | Garde-fous du §7.1 + tests marqueurs |
| R2 | Grands dépôts : numstat et diff coûteux | Latence, CPU | Numstat à la demande, plafonds, annulation, diff à la sélection seulement |
| R3 | Formats de skills et de plugins en évolution ; divergence Codex doc ↔ binaire | Index incomplet ou faux | Statuts `documented`/`detected-locally`, états `malformed` explicites |
| R4 | Catalogue de commandes obsolète à chaque mise à jour CLI | Commande présentée à tort | Plage de versions vérifiée par entrée ; avertissement si la version installée sort de la plage ; jamais exécutable en v1 |
| R5 | Lecture de `~/.claude/plugins/*` (format interne) | Casse silencieuse | Dégradation en `unknown`, comme `claude-usage` ; décision explicite |
| R6 | Attribution trompeuse | Perte de confiance | Pas d'attribution en v1 |
| R7 | `shell.openPath` exécute des bundles | Exécution involontaire | Révéler et copier seulement, ou liste blanche d'extensions |
| R8 | Contenu de skill malveillant (Markdown/HTML) | XSS dans le Renderer | Pas de HTML brut, CSP existante, plafond de taille |
| R9 | Fichiers sensibles (`.env`) affichés dans un diff | Exposition | Affichage local seulement, jamais journalisé ; option d'exclusion à décider |
| R10 | Plafond 500 fichiers actuel | Liste partielle | Pagination ou plafond relevé pour l'explorateur |

**Décisions à prendre :**

1. **Projets non-Git** : v1 sans snapshots (recommandé), ou snapshots
   explicites dès la Phase 1 ?
2. **Attribution** : aucune (recommandé), ou « Possiblement associé à… »
   limité au cas d'une seule session vivante dans le dossier ?
3. **Skills Codex** : indexer `~/.codex/skills` (observé, non documenté) en
   plus de `~/.agents/skills` et `/etc/codex/skills` (documentés) ?
4. **Skills de plugins Claude** : lire `~/.claude/plugins/` (format
   interne, même type de risque que `claude-usage`), ou se limiter aux
   emplacements documentés hors plugins ?
5. **Rendu Markdown** : ajouter une dépendance (sans HTML), ou texte brut
   avec mise en forme minimale ?
6. **Catalogue de commandes** : accepter un catalogue statique maintenu à la
   main, versionné et sourcé (seule option fiable) ?
7. **Navigation** : deux nouvelles entrées de sidebar (« Changes »,
   « Agents » avec Commands/Skills) et l'Inspector en panneau du
   Workspace ? Ou une seule entrée « Agents » ?
8. **« Ouvrir » un fichier** : à exclure en v1 ?
9. **Persistance de l'index des skills** entre redémarrages (clé
   `preferences`, sans migration), ou mémoire seulement ?

---

## 12. Tests et critères d'acceptation

**Change Scanner**

- Unitaires :
  - parse de numstat `-z` (binaire `-\t-`, renommage) ;
  - parse des hunks (`\ No newline`, CRLF, Unicode, lignes très longues) ;
  - liste blanche `scanId`/chemin (`stale`, traversée `../`, chemin absent
    de la liste) ;
  - plafonds (`too-large`).
- Intégration (vrai git, `ISOLATION_ENV`) :
  - dépôt propre, staged + unstaged sur le même fichier, non suivis,
    supprimé, renommé, conflit ;
  - binaire, gros fichier, espaces et Unicode dans les chemins, symlink
    sortant ;
  - **`snapshotTree(.git)` identique avant/après** liste + numstat + diff ;
  - pilotes `filter`/`diff`/`textconv` hostiles : aucun fichier marqueur
    créé.
- E2E : la vue affiche les groupes, les compteurs, le diff et la base ; un
  projet non-Git affiche son état ; aucune mutation du dépôt (sha de
  l'index et `git stash list` inchangés).

**Skills**

- Fixtures dans un HOME temporaire (variable de test, jamais le vrai
  `~/.claude` ou `~/.codex`) : agent présent ou absent, plusieurs portées,
  frontmatter manquant ou malformé, doublons, fichier de 5 Mio, droits
  refusés, fichier modifié pendant la lecture.
- Markdown malveillant (`<script>`, `javascript:`, image distante) : rendu
  inerte.
- Aucun processus lancé pendant l'indexation : spy sur `spawn`.

**Command Center**

- Fixtures `--help` de plusieurs versions : option absente → `unverified`
  ou `documented` sans `detected-locally`.
- Version hors plage → avertissement.
- Distinction slash / shell.
- Arguments avec espaces copiés via `quoteCommandLine`.
- Commande dangereuse marquée.
- Agent absent.
- Aucune exécution à l'ouverture d'une fiche.

**Inspector**

- Sessions active, terminée et `recovery_required`.
- Agent non détecté ; session sans Git.
- Chaque champ porte `state` et `checkedAt` ; données obsolètes signalées.

**Palette**

- Catégories multiples, doublons, recherche vide, entrée non vérifiée
  marquée.
- Échap annule.
- **La sélection d'une commande d'agent copie ou ouvre la fiche, sans
  rien exécuter.**

**Critères globaux**

- Consulter des changements ou des skills ne modifie jamais le dépôt, les
  skills ni les sessions.
- Aucune capacité non vérifiée n'est présentée comme vérifiée.
- typecheck, unitaires et e2e complets au vert.

---

## 13. Ordre d'implémentation recommandé

1. **Phase 1 — File Changes Explorer (Git)** : T0 (contrats Changes), T1,
   T2, T3, T11. C'est la plus forte valeur, et le socle existant est
   prouvé. Non-Git = message d'état (selon la décision 1).
2. **Phase 2 — Skills Explorer** : T4, T5, T6 (après les décisions 3, 4
   et 5).
3. **Phase 3 — Agent Command Center** : T7, T8. Elle est en grande partie
   un travail de données sourcées, et le Command Center s'appuie aussi sur
   l'index des skills de la Phase 2.
4. **Phase 4 — Agent Inspector** : T9. Il agrège les trois modules, d'où
   sa place après eux.
5. **Phase 5 — Palette** : T10. Elle étend les registres existants, sans
   index parallèle.

L'ordre de la spécification est confirmé. Seul ajustement : figer **tous**
les contrats de la Phase 1 et la décision de navigation avant de lancer les
agents en parallèle.

---

*Fin du rapport. Aucune implémentation n'a commencé. En attente de
validation.*
