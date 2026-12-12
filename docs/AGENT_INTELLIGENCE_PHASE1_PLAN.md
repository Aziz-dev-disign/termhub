# Agent Intelligence — Phase 1 : File Changes Explorer — plan technique

**Statut :** validé le 2026-12-11 (A1–A9 acceptés) et implémenté sur la branche `agent-intel-phase1-changes`.
**Base :** `main` @ `f31cc15`, audit `AGENT_INTELLIGENCE_AUDIT.md`.

## 0. Décisions produit retenues (2026-12-11)

| # | Décision |
|---|---|
| D1 | V1 = dépôts Git uniquement ; un projet non-Git affiche un état explicite |
| D2 | Aucune attribution de changement à un agent |
| D3 | Skills Codex : indexer aussi `~/.codex/skills`, marqué « expérimental / non garanti » (Phase 2) |
| D4 | Pas de lecture des formats internes des plugins Claude (Phase 2) |
| D5 | Markdown : bibliothèque dédiée, sans HTML, configuration sécurisée (Phase 2) |
| D6 | Catalogue de commandes manuel, versionné, sourcé, compatibilité par version (Phase 3) |
| D7 | Navigation : entrées `Changes` et `Agents` (Activity / Skills / Commands) ; Inspector = panneau du Workspace |
| D8 | Pas d'ouverture directe de fichier en V1 : copier le chemin + révéler dans le Finder |
| D9 | Index des skills : métadonnées persistées, rafraîchies sur changement, pas de contenu intégral (Phase 2) |

La Phase 1 ajoute uniquement l'entrée **Changes**. L'entrée **Agents** arrive avec la Phase 2, pour éviter d'afficher une coquille vide.

---

## 1. Architecture et responsabilités

```
Renderer (React/Zustand)                Preload                Main                                packages/git (Node pur)
ChangesView ── changes-store ──► window.termhub.changes ──► ipc/changes.ts ──► ChangesService ──► readChanges / readFileDiff
  liste + filtres + diff                  list / diff / reveal    (sender + Zod)      ├ cache + in-flight      ├ status (existant, étendu)
  copie chemin (clipboard)                                                            ├ registre des scans     ├ numstat staged/unstaged
                                                                                      ├ annulation par fenêtre ├ diff d'un fichier
                                                                                      └ shell.showItemInFolder └ lecture bornée non suivis
```

| Couche | Responsabilités | Interdits |
|---|---|---|
| `packages/git` | Construire et exécuter les commandes Git en lecture seule. Parser porcelain, numstat et patch. Lire de façon bornée un fichier non suivi. Prendre en charge l'annulation (`AbortSignal`). | Aucun accès Electron, aucun journal, aucune écriture disque |
| Main `ChangesService` | Résoudre le projet en répertoire (comme `GitService`). Tenir un registre des scans pour que le Renderer ne désigne un fichier que par un id. Gérer le cache, les appels partagés, les plafonds, l'annulation et la révélation dans le Finder. Journaliser uniquement des états et des durées. | Accepter un chemin venant du Renderer ; exécuter `shell.openPath` |
| Preload | Namespace `changes: { list, diff, reveal }`, typé par `TermHubApi` | Aucune logique |
| Renderer | Vue `changes`, store, filtres et recherche (purs), rendu du diff, copie via `copyText` | Accès au système de fichiers ou aux processus |

**Réutilisation du service Git existant**

- `runCommand`, `buildGitEnv`, `gitBaseArgs`, la neutralisation des
  filtres, `locateGit` et le client (`packages/git/src/*`) sont réutilisés
  tels quels. `runCommand` gagne seulement une option `signal?:
  AbortSignal`, purement additive.
- `parsePorcelainV2` expose en plus les codes bruts `x`/`y` par entrée,
  dans un type interne `PorcelainEntry`. Ces codes donnent le type exact
  côté index et côté arbre de travail, ainsi que le type de conflit. La
  correspondance vers `GitStatus` et `GitFileChange` reste **identique** :
  le `GitPanel`, la barre d'état et les tests existants ne changent pas.
- `ChangesService` reprend la résolution `projectId` → `project.path` de
  `GitService`, son modèle de cache et d'appels partagés, et le même
  `GitClient` (git localisé une seule fois). `GitService` n'est pas
  modifié.

---

## 2. Contrats IPC et schémas Zod (à figer en T0)

Les canaux ajoutés dans `packages/shared/src/ipc.ts` sont `changes:list`,
`changes:diff` et `changes:reveal`. Ils sont **sans événement** : le
Renderer lit les données à la demande (pull) et le planificateur existant
déclenche les rafraîchissements.

```ts
// Requêtes : strictes, des ids uniquement. AUCUN chemin ne traverse l'IPC.
export const ChangesListRequestSchema = z.object({
  projectId: ProjectIdSchema,
  force: z.boolean().optional(),
}).strict();

const ScanIdSchema = z.string().uuid();
const ChangeEntryIdSchema = z.string().regex(/^e\d{1,5}$/);   // index dans le scan

export const ChangesDiffRequestSchema = z.object({
  projectId: ProjectIdSchema, scanId: ScanIdSchema, entryId: ChangeEntryIdSchema,
}).strict();
export const ChangesRevealRequestSchema = ChangesDiffRequestSchema;

// Résultats
export type ChangeArea = 'conflicted' | 'staged' | 'unstaged' | 'untracked';
export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'copied' | 'type-changed' | 'untracked' | 'unmerged';
export type ConflictType = 'both-modified' | 'both-added' | 'both-deleted'
  | 'added-by-us' | 'added-by-them' | 'deleted-by-us' | 'deleted-by-them';   // UU AA DD AU UA DU UD

export interface ChangeEntry {
  id: string;                         // "e<n>", valide pour ce scanId uniquement
  area: ChangeArea;
  kind: ChangeKind;                   // staged: code X ; unstaged: code Y
  path: string;                       // relatif à la racine, octets Git tels quels
  originalPath: string | null;        // renommage / copie
  conflict: ConflictType | null;
  lines: { added: number; deleted: number } | null;   // null = binaire, inconnu ou hors budget
  binary: boolean | null;             // null = inconnu
}

export interface ChangesRepository {
  state: 'repository';
  projectId: string; scanId: string; root: string;
  branch: string | null; headOid: string | null; detached: boolean; initial: boolean;
  entries: ChangeEntry[];             // ordre : conflicted, staged, unstaged, untracked ; puis par chemin
  counts: Record<ChangeArea, number>; // toujours complets
  totals: { added: number; deleted: number };   // lignes connues seulement
  lineCounts: 'complete' | 'partial' | 'unavailable';
  truncated: boolean;                 // plus de MAX_CHANGES_ENTRIES entrées
  checkedAt: number;
}
export type ChangesListing = ChangesRepository
  | { state: 'not-repository' | 'missing'; checkedAt: number }
  | { state: 'unavailable' | 'error'; reason: string; checkedAt: number };

export type DiffLine = { t: ' ' | '+' | '-'; old: number | null; new: number | null; text: string; cut?: true }
                     | { t: '\\'; text: string };               // "\ No newline at end of file"
export interface DiffHunk { header: string; oldStart: number; oldLines: number; newStart: number; newLines: number; lines: DiffLine[] }

export type FileDiff =
  | { kind: 'text'; base: DiffBase; hunks: DiffHunk[]; modeChange: { from: string; to: string } | null;
      truncated: boolean; encoding: 'utf8' | 'lossy' }
  | { kind: 'binary'; base: DiffBase }
  | { kind: 'too-large'; base: DiffBase; bytes: number | null }
  | { kind: 'conflict'; conflict: ConflictType }
  | { kind: 'stale' }                // scan inconnu ou périmé : le Renderer relit la liste
  | { kind: 'cancelled' }            // remplacé par une demande plus récente de la même fenêtre
  | { kind: 'error'; reason: string };

export type DiffBase =
  | { kind: 'index-vs-head'; headOid: string | null }   // staged ; headOid null = premier commit
  | { kind: 'worktree-vs-index' }                        // unstaged
  | { kind: 'untracked' };                               // nouveau fichier, pas de base

// reveal : IpcResult<void> ; erreurs typées NOT_ON_DISK, STALE_SCAN, OUTSIDE_REPOSITORY
```

Constantes à ajouter dans `shared/constants.ts` :

- `MAX_CHANGES_ENTRIES = 5000`
- `MAX_DIFF_BYTES = 2 MiB` (sortie de git)
- `MAX_DIFF_LINES = 5000` (lignes rendues)
- `MAX_DIFF_LINE_CHARS = 4000`
- `MAX_UNTRACKED_READ_BYTES = 2 MiB`
- `UNTRACKED_LINECOUNT_BUDGET = { files: 2000, bytes: 32 MiB }`

`AppErrorCode` gagne `STALE_SCAN`, `NOT_ON_DISK` et `OUTSIDE_REPOSITORY`.
Le menu (`MENU_COMMANDS`) gagne `open-changes`.

Tests de contrat (`tests/unit/changes-contract.test.ts`) :

- schémas stricts : une clé `path` est refusée, un `entryId` invalide est
  refusé ;
- correspondance des types ;
- présence des canaux dans le préchargement (preload).

---

## 3. Stratégie sécurisée de lecture

### 3.1 Commandes (toutes en lecture seule)

Préfixe **commun obligatoire**, construit par une seule fonction
`safeDiffArgs()`, testée unitairement :

```
gitBaseArgs(root)                       --no-optional-locks -c core.fsmonitor=false -C <root>   (existant)
-c diff.autoRefreshIndex=false          ajouté pendant l'implémentation : sans lui, `git diff` (porcelaine)
                                        réécrit `.git/index` sur un fichier « stat-dirty » malgré
                                        --no-optional-locks (prouvé par le test de non-mutation et son témoin)
--literal-pathspecs                     un nom de fichier n'est jamais interprété (glob, :(magic))
filterNeutralizationArgs(filters)       clean/smudge/process vidés, required=false              (existant)
diffDriverNeutralizationArgs(drivers)   -c diff.<n>.command= -c diff.<n>.textconv=              (nouveau, défense en profondeur)
```

| Lecture | Commande |
|---|---|
| Liste | `status --porcelain=v2 --branch -z --untracked-files=all --ignore-submodules=all` |
| Lignes, non indexé | `diff --numstat -z -M --no-ext-diff --no-textconv --no-color --ignore-submodules=all` |
| Lignes, indexé | idem avec `--cached` |
| Diff non indexé | `diff --no-ext-diff --no-textconv --no-color -M --unified=3 --ignore-submodules=all -- <path>` |
| Diff indexé | idem avec `--cached`. Pour un renommage : `-- <originalPath> <path>`, sinon Git le montre comme un ajout. |
| Non suivi | **Pas de Git.** Lecture bornée par Main (§3.4). |
| Conflit | Pas de diff en V1 (arbitrage A4) |

Environnement : `buildGitEnv` (existant). Il supprime les `GIT_*`
hérités, dont `GIT_EXTERNAL_DIFF`, `GIT_DIFF_OPTS` et
`GIT_CONFIG_PARAMETERS`. Il impose `GIT_PAGER=cat`, `LC_ALL=C`,
`GIT_OPTIONAL_LOCKS=0`, `GIT_ALLOW_PROTOCOL=''` et `GIT_NO_LAZY_FETCH=1`.

### 3.2 Vecteurs d'exécution neutralisés

| Vecteur | Mécanisme |
|---|---|
| `diff.external`, `GIT_EXTERNAL_DIFF` | `--no-ext-diff` ; variable supprimée |
| `diff.<drv>.command` via `.gitattributes` | `--no-ext-diff` + `-c diff.<drv>.command=` |
| `diff.<drv>.textconv` (+ `cachetextconv`) | `--no-textconv` + `-c diff.<drv>.textconv=` |
| `filter.<drv>.clean/process` (le diff de l'arbre de travail nettoie les fichiers) | Neutralisation existante, réappliquée |
| `core.fsmonitor` | `-c core.fsmonitor=false` (existant) |
| `core.pager`, `pager.diff` | Pas de TTY + `GIT_PAGER=cat` |
| Lazy fetch d'un clone partiel (`ext::`, `uploadpack`) | `GIT_ALLOW_PROTOCOL=''` + `GIT_NO_LAZY_FETCH=1` (existant) |
| Hooks (`core.hooksPath`) | Aucune commande utilisée ne déclenche de hook ; prouvé par un test |
| Sous-modules (leur propre config) | `--ignore-submodules=all` |
| Nom de fichier hostile (`--output=x`, `*`, `:(top)`) | Après `--` + `--literal-pathspecs` ; de plus, le chemin vient du scan de Main, jamais du Renderer |
| Écriture de l'index ou de verrous | `--no-optional-locks` + `GIT_OPTIONAL_LOCKS=0` |

Les drivers `diff.<n>` sont lus par `git config -z --get-regexp '^diff\.'`,
une lecture qui n'exécute rien, avec la même règle « refus si le nom est
dangereux ou s'il y en a plus de 64 » que pour les filtres. Le parseur
`parseFilterDrivers` est généralisé en `parseConfigSubsections(section)`.

**À prouver en T1 :** un `-c diff.<n>.command=` vide est accepté par Git
sans erreur. Sinon, on le retire : `--no-ext-diff` et `--no-textconv`
suffisent selon la documentation, et les tests restent la preuve.

**Pas d'options dépendant de la version de Git.** Par exemple,
`--default-prefix` (2.41) et `--no-relative` (2.28) sont exclues. Le
parseur ignore les en-têtes de fichier : il ne lit qu'à partir de `@@`,
plus les lignes `Binary files`, `old mode`/`new mode` et `rename from/to`.
Les réglages `diff.noprefix`, `diff.mnemonicPrefix`, `diff.srcPrefix` et
`color.ui=always` (neutralisé par `--no-color`) n'ont donc pas d'effet.
Des tests le démontrent.

### 3.3 Exécution, plafonds, annulation

- **Liste.** `status`, puis les deux `--numstat` en parallèle. Si un
  numstat échoue ou dépasse son délai, la liste est quand même rendue,
  avec `lines: null` et `lineCounts: 'partial' | 'unavailable'`.
- **Cache et partage.** Cache de 1,5 s par projet (sauf `force`) et un
  seul calcul en cours par projet, partagé, comme dans `GitService`.
- **Registre des scans.** Main garde les 2 derniers scans par projet,
  au plus 32 au total. Un scan contient la racine et les entrées. Un
  `entryId` inconnu donne `stale`.
- **Diff.** Une seule demande de diff en cours par fenêtre (`webContents`).
  Une nouvelle demande annule la précédente via `AbortSignal` : tout le
  groupe de processus est tué, et la précédente reçoit `cancelled`.
- **Délai de 10 s.** Au-delà, `error` avec une raison fixe, sans
  reprendre la sortie de Git.
- **Gros fichiers.**
  - Avant de lancer Git (non indexé et non suivi) : si `lstat.size`
    dépasse 10 Mio, résultat `too-large`.
  - Pendant : au-delà de `MAX_DIFF_BYTES` de sortie, le processus est tué
    et le résultat est `too-large`.
  - Après le parsing : au-delà de `MAX_DIFF_LINES`, `truncated: true` ;
    une ligne de plus de `MAX_DIFF_LINE_CHARS` est coupée (`cut`).
- **Binaires.** Détectés par le numstat (`-\t-`) ou la ligne `Binary
  files … differ`. Pour un fichier non suivi : présence d'un octet NUL
  dans les 8000 premiers octets, la même heuristique que Git.
- **Encodage.** Décodage UTF-8 avec remplacement ; `encoding: 'lossy'`
  s'il y a des remplacements. Les fins de ligne CRLF sont conservées et
  affichées discrètement.
- **Journaux.** Uniquement l'état et la durée. Jamais de chemin, de nom
  de branche ni de sortie Git.

### 3.4 Fichiers non suivis (lecture par Main)

1. `abs = path.resolve(root, entry.path)` ; refus si `abs` n'est pas sous
   `root + sep` (`OUTSIDE_REPOSITORY`).
2. `lstat` :
   - lien symbolique : jamais suivi ; affiché comme une ligne `→ <cible>`,
     comme le fait Git ;
   - si ce n'est pas un fichier régulier : `error` ;
   - si la taille dépasse le plafond : `too-large`.
3. `realpath(dirname(abs))` doit rester sous `realpath(root)`, pour bloquer
   un dossier parent qui serait un lien vers l'extérieur.
4. Lecture via `open(O_RDONLY | O_NOFOLLOW)`, bornée à
   `MAX_UNTRACKED_READ_BYTES`. Diff synthétique : un hunk unique, toutes
   les lignes en `+`.
5. Compteur de lignes de la liste : calculé dans le budget
   `UNTRACKED_LINECOUNT_BUDGET` (2000 fichiers, 32 Mio), sinon `null`
   (arbitrage A3).

### 3.5 Révéler dans le Finder

Main résout l'entrée, puis applique les mêmes vérifications de
confinement et `lstat` (sinon `NOT_ON_DISK`, cas d'un fichier supprimé),
puis appelle `shell.showItemInFolder(abs)`, qui n'ouvre ni n'exécute rien.

Il n'y a **pas** de `shell.openPath` (D8). La copie du chemin se fait
côté Renderer, à partir de `root` et `path` (chemin relatif ou absolu).

---

## 4. Traitement des types de changement

La table s'appuie sur les codes `XY` de porcelain v2. Une entrée « 1 »
dont X et Y sont tous les deux définis produit **deux** entrées, une
staged et une unstaged, chacune avec son propre type et sa propre base.

| Cas | Zone(s) | Type | Diff |
|---|---|---|---|
| `M.` / `.M` / `MM` | staged et/ou unstaged | modified | index↔HEAD / arbre↔index |
| `A.` (+ `.M`) | staged (+ unstaged) | added | nouveau fichier (pas de lignes `-`) |
| `D.` | staged | deleted | uniquement des suppressions |
| `.D` | unstaged | deleted | uniquement des suppressions ; « Révéler » désactivé |
| `R.` / `C.` (entrée « 2 ») | staged | renamed/copied (`originalPath`) | `-- <orig> <path>` ; « ancien → nouveau » + similarité |
| `.R` (avec `git add -N`) | unstaged | renamed | idem, sans `--cached` |
| `T` | selon X/Y | type-changed | suppression + ajout (Git) ; libellé « type modifié » |
| Changement de mode seul | selon X/Y | modified | `modeChange`, `hunks: []` |
| `?` | untracked | untracked | lecture Main (§3.4) |
| `u` + `UU AA DD AU UA DU UD` | conflicted | unmerged + `conflict` | `{kind:'conflict'}` : type de conflit et actions Copier/Révéler (A4) |
| Sous-module | — | ignoré (`--ignore-submodules=all`) | — |
| Premier commit (`initial`) | staged | added | base « index ↔ arbre vide » |

---

## 5. Interface Changes

**Accès**

- Nouvelle entrée de sidebar **Changes** (`nav-changes`), entre
  Workspace et Settings, avec un badge du nombre de fichiers changés du
  projet sélectionné (issu du `git-store` existant).
- Action de palette « Ouvrir Changes », menu Affichage → Changes, et un
  raccourci (A6).
- Lien « Voir tous les changements » dans le `GitPanel` du projet.

**Disposition (deux colonnes, redimensionnable)**

```
┌ Changes ─ [Projet ▾ termhub] ⎇ main · a1b2c3d · ↑2 ↓0 ─────── 23 fichiers  +412 −87 · il y a 4 s [⟳] ┐
│ [🔍 Filtrer par nom ou chemin…]  [Modifié][Ajouté][Supprimé][Renommé][Non suivi][Conflit]           │
├──────────────────────────────┬──────────────────────────────────────────────────────────────────────┤
│ ▾ Conflits (1)               │ src/app/main.ts                         [Copier ▾] [Révéler]          │
│   ⚠ src/merge.ts   modifié/2 │ Index ↔ HEAD (a1b2c3d) · +12 −3 · renommé depuis src/old.ts           │
│ ▾ Indexés (4)                │ @@ -10,7 +10,9 @@ function boot()                       [Copier hunk]  │
│   M src/app/main.ts  +12 −3  │  10  10   const a = 1;                                                │
│   R src/new.ts ← old.ts      │  11     − const b = 2;                                                │
│ ▾ Non indexés (9)            │      11 + const b = 3;                                                │
│   M README.md         +4 −1  │ …                                                                     │
│ ▾ Non suivis (9)             │                                                                       │
│   ? notes/todo.md     +20    │                                                                       │
└──────────────────────────────┴──────────────────────────────────────────────────────────────────────┘
```

**Détails**

- Lettres de statut colorées avec les tokens existants (succès, danger,
  avertissement, accent).
- Diff en police mono (JetBrains Mono) : fonds `+`/`−` à faible opacité,
  double gouttière de numéros de ligne, en-tête de hunk collant, lignes
  longues coupées avec « … ».
- **Diff unifié uniquement en V1** (A5).
- Navigation :
  - `↑`/`↓` dans la liste, `Entrée` pour aller au diff, `⌘F` pour la
    recherche (la vue n'est pas le terminal) ;
  - boutons « fichier précédent/suivant ».
- Copier :
  - menu « Chemin relatif » / « Chemin absolu » ;
  - « Copier le hunk » (texte sans les préfixes `+`/`−`) ;
  - la sélection de texte native fonctionne.
- États explicites :
  - dépôt propre (« Aucun changement ») ;
  - projet non-Git (D1) ;
  - dossier introuvable ;
  - Git indisponible (raison) ;
  - erreur ;
  - liste tronquée (bandeau avec le nombre total) ;
  - compteurs de lignes partiels ;
  - fichier binaire, trop volumineux, diff tronqué, conflit, encodage
    approximatif ;
  - fichier changé depuis (`stale`) : relecture automatique de la liste.
- Rafraîchissement :
  - réutilise `git-scheduler` : toutes les 10 s quand la vue est
    visible, au focus de la fenêtre, et bouton « Actualiser » (forcé) ;
  - le diff ouvert est relu seulement si la signature de son entrée a
    changé (type, lignes ±).
- Performance de la liste : défilement virtuel maison (lignes de hauteur
  fixe, environ 40 lignes de code), sans nouvelle dépendance. Le diff est
  rendu directement, plafonné à 5000 lignes.
- i18n : nouvelle zone `changes` en/fr, pluriels et dates relatives
  existants.

---

## 6. Tests

### 6.1 Unitaires (Vitest)

- **`packages/git`**
  - `parseNumstatZ` : texte, binaire `-\t-`, renommage (3 champs NUL),
    sortie vide, sortie malformée → erreur, jamais de résultat partiel
    trompeur.
  - `parseUnifiedPatch` : plusieurs hunks, `\ No newline`, CRLF,
    Unicode, ligne vide, `@@` sans compteur (`@@ -1 +1 @@`), mode seul,
    `Binary files`, plafonds de lignes et de caractères, en-têtes avec
    `noprefix`/`mnemonicPrefix` ignorés.
  - `porcelain` : codes `x`/`y` et 7 types de conflit ; `GitStatus`
    inchangé (tests existants au vert).
  - `safeDiffArgs` : chaque argv contient les options de sécurité, et le
    chemin n'apparaît qu'après `--`.
  - `parseConfigSubsections('diff')` : noms dangereux, plus de 64.
  - `runCommand` + `AbortSignal` : groupe de processus tué.
- **Main**
  - `ChangesService` (client Git factice) : cache, partage, registre des
    scans (`stale`, éviction), annulation par fenêtre, budget de
    comptage des non suivis.
  - Confinement : `..`, lien symbolique sortant, parent lié vers
    l'extérieur.
  - `reveal` : `NOT_ON_DISK`, sans `openPath`.
  - Journaux sans chemin.
- **IPC** : refus d'un émetteur non autorisé ; requêtes non strictes
  refusées.
- **Renderer** : `changes-filter` (recherche par jetons, filtres de
  type, groupes), `diff-display` (texte copié d'un hunk), messages i18n
  (même forme en/fr).

### 6.2 Intégration (vrai Git, configuration isolée, `makeRepo`)

- Dépôt propre ; `MM` sur un même fichier (deux entrées, deux diffs
  corrects) ; ajout, suppression indexée et non indexée, renommage indexé
  (diff via les deux chemins), copie.
- Type modifié (fichier ↔ lien) ; changement de mode seul ; premier
  commit.
- Conflit réel (fusion) pour UU, AA, DU et UD.
- Binaire, fichier de 20 Mio (`too-large` sans lancer Git), diff de
  plus de 5000 lignes (`truncated`), ligne de 100 000 caractères.
- Chemins avec espaces, Unicode, guillemets, `-x`, `*`, `:(top)`, saut
  de ligne.
- Non suivi : lien vers `/etc/hosts` (non suivi, cible affichée), dossier
  parent lié vers l'extérieur (refus).
- **Non-mutation** : `snapshotTree(.git)` identique avant et après
  liste + numstat + tous les diffs, avec un index volontairement
  « stat-dirty ». Un témoin contraire prouve que le test est sensible
  (même schéma que `status.integration.test.ts:220`).

### 6.3 Sécurité : dépôt hostile

Nouveau fichier `packages/git/test/diff-untrusted-config.integration.test.ts`.
Chaque test configure un script qui crée un **fichier marqueur**, lance
la liste et chaque type de diff, puis vérifie que le marqueur n'existe
pas.

1. `diff.external = <script>`
2. Variable `GIT_EXTERNAL_DIFF=<script>` dans l'environnement de base
   (supprimée par `buildGitEnv`)
3. `.gitattributes: * diff=evil` + `diff.evil.command`
4. `diff.evil.textconv` + `diff.evil.cachetextconv=true`, sur un fichier
   indexé et un fichier non indexé
5. `filter.evil.clean/smudge/process` + `required=true`, sur un fichier
   « stat-dirty » : diff et numstat de l'arbre de travail
6. Drivers déclarés dans un fichier `include.path` et via
   `core.attributesFile` (nom pointé, casse mixte)
7. `core.fsmonitor = <script>`
8. `core.pager` et `pager.diff = <script>`
9. `core.hooksPath` avec tous les hooks
10. Clone partiel : un blob manquant pour le diff, transport `ext::` et
    `remote.origin.uploadpack` (aucun transport n'est lancé, l'état est
    `error` et non `crash`)
11. Sous-module dont la configuration définit un driver hostile
12. Nom de driver impossible à neutraliser → erreur fixe et aucun diff
    lancé
13. Robustesse sans exécution : `diff.noprefix`,
    `diff.mnemonicPrefix`, `diff.srcPrefix`, `color.ui=always`,
    `diff.relative`, `core.quotePath` → le diff reste correctement
    parsé
14. Témoins contraires : sans `--no-ext-diff` ni `--no-textconv`, les
    marqueurs **sont** créés. Cela prouve que les tests 1 à 4 sont
    sensibles.

### 6.4 E2E (Playwright, socket et données isolées, dépôts temporaires)

`tests/e2e/changes-explorer.spec.ts` :

- navigation (sidebar, palette, menu, raccourci) ;
- groupes et compteurs ;
- recherche et filtres ;
- diff indexé et non indexé du même fichier ;
- renommage ;
- non suivi ;
- binaire ;
- trop volumineux ;
- conflit ;
- copier le chemin (presse-papiers) ;
- révéler, testé via un hook de test de `showItemInFolder`, ignoré en
  build packagé (convention `TERMHUB_*_FAKE`) ;
- projet non-Git, Git indisponible (`TERMHUB_GIT_PATH` invalide) ;
- rafraîchissement après une modification externe ;
- tour complet de l'interface → `snapshotTree(.git)` et
  `git stash list` inchangés ;
- dépôt hostile en E2E (driver `diff` + `textconv` + `filter`) → aucun
  marqueur ;
- interface en français.

Puis la suite complète : typecheck, tests unitaires, tests e2e (au moins
156 tests existants plus les nouveaux), avec captures d'écran en
sombre/clair et en/fr.

---

## 7. Découpage entre agents

| Étape | Responsable | Fichiers attribués (exclusifs) |
|---|---|---|
| **T0 Contrats** (séquentiel, bloquant) | Tech Lead | `packages/shared/src/ipc.ts` (bloc Changes), `constants.ts`, `result.ts`, `tests/unit/changes-contract.test.ts`, `MENU_COMMANDS`, `main/menu/app-menu-template.ts`, `main/i18n/{en,fr}.ts` (libellé du menu), squelette `renderer/src/lib/i18n/messages/{en,fr}/changes.ts` |
| **T1 Moteur Git** | Agent `git-engine` | `packages/git/src/{runner,porcelain,filters,status}.ts` (extensions additives), nouveaux `diff.ts`, `numstat.ts`, `patch.ts`, `changes.ts`, `untracked.ts`, `index.ts` ; `packages/git/test/*` (unitaires, intégration, hostile) |
| **T2 Main / IPC** | Agent `main-ipc` | `main/services/changes-service.ts` (+ test), `main/ipc/changes.ts` (+ test), `main/ipc/index.ts`, `main/lifecycle/startup.ts` (branchement), `main/services/app-context.ts`, `preload/index.ts` (+ test), hook de test `showItemInFolder` dans `main/test-hooks.ts` |
| **T3 Interface** | Agent `frontend` | `renderer/src/components/changes/*`, `stores/changes-store.ts`, `lib/changes-filter.ts`, `lib/diff-display.ts` (+ tests), `stores/ui-store.ts` (View `changes`), `components/layout/Sidebar.tsx`, `components/search/CommandPalette.tsx`, `lib/palette-actions.ts`, `lib/app-actions.ts`, `lib/shortcut-catalog.ts`, `hooks/use-global-shortcuts.ts`, `components/git/GitPanel.tsx` (lien), `App.tsx` (montage de la vue), i18n `changes.ts` (contenu) |
| **T4 QA / intégration** | Tech Lead (après T1–T3) | `tests/e2e/changes-explorer.spec.ts`, `tests/helpers/git.ts`, revue, suite complète, captures d'écran, `docs/` (rapport de phase, plan) |

**Dépendances**

- T0 bloque tout.
- T1, T2 et T3 tournent **en parallèle** après T0 :
  - T2 code contre l'interface `readChanges`/`readFileDiff` figée en T0,
    avec un client factice ;
  - T3 code contre `window.termhub.changes`, avec un preload factice.
- T4 intègre le tout.

Je relaie entre les agents tout changement d'interface, comme lors des
lots précédents. Chaque lot se fait sur une branche depuis `main` à jour,
avec une PR ; jamais de commit sur `main`.

---

## 8. Arbitrages techniques (à valider)

| # | Sujet | Proposition | Alternative |
|---|---|---|---|
| A1 | Non suivis | `--untracked-files=all` (fichier par fichier, diff possible) avec plafond de 5000 entrées | `normal` : un dossier non suivi apparaît comme une seule entrée `dir/`, sans diff |
| A2 | Plafond de la liste | 5000 entrées (compteurs toujours complets) + bandeau | Pagination côté Main (plus complexe) |
| A3 | Lignes des non suivis dans les totaux | Comptées dans un budget (2000 fichiers, 32 Mio), sinon `null` et « partiel » | Jamais comptées (totaux = fichiers suivis uniquement) |
| A4 | Conflits | Pas de diff en V1 : type de conflit et actions Copier/Révéler | Diff combiné `--cc` (parseur supplémentaire) |
| A5 | Côte à côte | Unifié seul en V1 ; côte à côte dans une itération ultérieure | Les deux dès la V1 (+30 % sur T3) |
| A6 | Raccourci | `⇧⌘C` (libre dans le catalogue) | Pas de raccourci, palette et menu seulement |
| A7 | Portée | Par projet (sélecteur de projet). Le diff de session (`pane_current_path`) est reporté à la Phase 4 (Inspector) | Accepter `sessionId` dès maintenant |
| A8 | Défense en profondeur `-c diff.<n>.*=` | Oui, si Git accepte la valeur vide (prouvé en T1) | `--no-ext-diff`/`--no-textconv` seuls |
| A9 | Version minimale de Git | Aucune option récente ; seulement des options anciennes et stables | Exiger Git ≥ 2.41 |

---

## 9. Critères de validation de la Phase 1

1. **Lecture seule prouvée.**
   - `snapshotTree(.git)` est identique après chaque scénario
     d'intégration et après le tour E2E.
   - Aucune sous-commande Git hors `rev-parse`, `config --get-regexp`,
     `symbolic-ref`, `status` et `diff` n'est exécutée (test sur l'argv).
2. **Aucune exécution externe.** Les 14 tests de dépôt hostile passent,
   et leurs témoins contraires prouvent leur sensibilité.
3. **Aucun chemin venant du Renderer.**
   - Les schémas stricts sont testés.
   - Diff et révélation ne fonctionnent qu'avec un `entryId` d'un scan de
     Main.
   - Le confinement est testé : `..`, liens symboliques, parent lié.
4. **Fonctionnel.** Staged, unstaged, untracked, deleted, renamed,
   copied, type-changed, mode et conflits s'affichent avec leur base de
   comparaison explicite. Les états binaire, trop volumineux, tronqué,
   non-Git, introuvable, indisponible et erreur sont visibles.
5. **Actions V1 limitées.** Copier le chemin (relatif ou absolu), copier
   un hunk, révéler dans le Finder, actualiser. Aucune ouverture de
   fichier, aucune action Git.
6. **Robustesse.**
   - Un dépôt de 10 000 fichiers modifiés reste réactif (liste tronquée,
     compteurs complets).
   - Un diff de 50 Mio n'est pas chargé.
   - Une annulation tue le processus Git.
   - Les délais sont respectés.
7. **Qualité.**
   - typecheck à 0 ;
   - tous les tests unitaires et e2e au vert ;
   - i18n en/fr complète ;
   - captures d'écran sombre/clair revues ;
   - aucun chemin ni sortie Git dans les journaux.
8. **Non-régression.** `GitPanel`, la barre d'état et `phase7-git.spec.ts`
   sont inchangés et au vert.
