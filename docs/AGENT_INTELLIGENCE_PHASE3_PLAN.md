# Agent Intelligence — Phase 3 : Agent Command Center — plan technique

**Statut :** validé (C1–C11, 2026-12-15) et implémenté ; voir `docs/AGENT_INTELLIGENCE_PHASE3_REPORT.md`.
**Branche :** `agent-intel-phase3-commands`, créée depuis `main` @ `3f1c7ca` (après la fusion de la PR #24).
**Références :**
- `TERMHUB_AGENT_INTELLIGENCE.md` §6 (Command Center) et « Phase 3 » ;
- `AGENT_INTELLIGENCE_AUDIT.md` §5 (capacités vérifiées des CLI) ;
- Phase 2 pour les conventions : vue Agents, IPC par identifiants, lecture seule.

## 0. Objectif et critère majeur

Fournir un catalogue consultable des commandes de Claude Code et de Codex, ventilé par agent et par version installée : recherche, filtres, fiche détaillée, copie.

**Critère majeur de la spécification :** aucune commande non vérifiée n'est présentée comme officielle ou exécutable.

Conséquences :
- **aucune exécution en V1** : seulement documenter et copier, comme le prévoit la spécification pour la première version ;
- **aucune commande inventée** : chaque entrée provient d'une source nommée ;
- **le statut de chaque entrée est toujours visible**, et il est dérivé de faits, jamais supposé.

## 1. Ce qui a été vérifié (2026-12-15)

### Versions installées sur cette machine
- **Claude Code 2.1.345.** `claude --help` fait 319 lignes et liste environ 84 options et 23 sous-commandes.
- **Codex CLI 0.174.0-alpha.17**, hors du PATH (dans l'application ChatGPT). `codex --help` fait 144 lignes et liste environ 28 options et 27 sous-commandes.

### Documentation officielle

Les pages ont été téléchargées en entier, au format Markdown (`<page>.md`) :

| Page | Contenu exploitable |
|---|---|
| `code.claude.com/docs/en/cli-reference` | Tableau « CLI commands » : 36 lignes. Tableau « CLI flags » : 88 lignes. Colonnes Command/Flag, Description, Example. |
| `code.claude.com/docs/en/commands` | Tableau « All commands » : 130 lignes. Colonnes Command, Purpose. 26 sont marquées **[Skill]** (skills intégrés), certaines **[Workflow]**, 2 « Removed in vX ». |
| `learn.chatgpt.com/docs/developer-commands?surface=cli` | « Built-in slash commands » : 61 lignes en Markdown. Une section de détail par sous-commande (27). **Les tableaux « Global flags » et « Command overview » (colonne Maturity) sont des composants interactifs absents du Markdown.** |

### Faits utiles au catalogue
- La doc Claude donne souvent une version minimale (« Requires Claude Code v2.1.224 or later », 55 occurrences), des retraits (« Removed in v2.1.111 »), des commandes cachées du menu et des restrictions de plan ou de plateforme.
- La doc Claude prévient : « `claude --help` does not list every flag ». L'absence d'une option dans l'aide locale ne prouve donc pas qu'elle n'existe pas.
- La doc Codex ne donne pas de versions minimales. Elle utilise des niveaux de maturité (Experimental, Beta, Stable, Deprecated) dans un tableau que le Markdown ne contient pas.
- **Aucune liste lisible par machine** n'existe pour les commandes ou les options, ni chez Claude ni chez Codex.
- **Les commandes slash ne peuvent jamais être détectées localement**, puisqu'elles n'existent qu'à l'intérieur de la session interactive.

## 2. Architecture proposée

```
packages/agents/src/commands/
  catalog/claude-code.ts   catalogue statique, sourcé, daté (données)
  catalog/codex.ts
  catalog/schema.ts        type CatalogEntry + validation Zod au chargement (test)
  help-parse.ts            aide locale → options et sous-commandes (texte non fiable, borné)
  version.ts               comparaison de versions (y compris -alpha.N)
  resolve.ts               catalogue + version installée + aide locale → statut de chaque entrée
packages/shared/src/commands.ts   contrat IPC et vocabulaires
apps/desktop/src/main/services/commands-service.ts, main/ipc/commands.ts
apps/desktop/src/renderer/src/components/agents/Commands*.tsx, stores/commands-store.ts
scripts/check-command-catalog.mjs   outil de maintenance (développeur uniquement, non livré)
```

### Catalogue statique, versionné et livré avec l'application

C'est la recommandation de l'audit (§5.5).

**Contenu d'une entrée :**
- identité : `agent`, `category`, `name` exact, `syntax` et `aliases` ;
- `summary` : une phrase **rédigée par nous**, pas copiée de la doc ;
- `params` ;
- `docUrl`, avec l'ancre de la section ;
- versions : `minVersion` et `removedIn` quand la doc les donne ;
- `maturity` : la valeur indiquée par la doc, ou `null` si elle ne l'indique pas ;
- conditions : `availability` (plan, plateforme, variable d'environnement, caché du menu) ;
- `effects` : liste fermée, voir C6 ;
- `example`, uniquement si la doc en donne un ;
- `verifiedAgainst` : date et version de la doc lue, ou « page sans version ».

**Contraintes :**
- aucun accès réseau à l'exécution (local-first) ;
- le catalogue est validé par un test : schéma, unicité des noms, URL sur un domaine officiel autorisé, catégories cohérentes.

### Aide locale

**Déjà en place.** L'adaptateur lance déjà `--help` pour détecter les capacités, et `resume --help` pour Codex.

**Ce qui change :**
- l'adaptateur conservera, en plus, la **liste analysée** des options et des sous-commandes. Il ne garde que les noms et une ligne de description, pas le texte brut ;
- l'analyse est bornée en taille et en nombre de lignes, avec un délai maximal ;
- **aucune nouvelle commande n'est lancée** par rapport à la Phase 5.

### IPC

Le Renderer demande `commands:list { agent? }` et reçoit le catalogue résolu. Main n'expose aucune exécution ; le Renderer gère la copie.

## 3. Statut d'une entrée

Le statut est calculé, jamais saisi. Les vocabulaires suivent la spécification.

| Statut affiché | Condition |
|---|---|
| **Documenté et détecté localement** | Entrée du catalogue, et l'option ou la sous-commande apparaît dans l'aide de la version installée. |
| **Documenté** | Entrée du catalogue, compatible avec la version installée (`minVersion` ≤ installée < `removedIn`), sans confirmation locale possible. C'est toujours le cas pour une commande slash. |
| **Documenté, version non confirmée** | La version installée est plus récente que la doc lue, ou elle n'a pas pu être lue, ou elle est alpha ou bêta et différente. |
| **Non disponible dans la version installée** | `minVersion` > installée, ou `removedIn` ≤ installée. L'entrée reste visible, barrée, avec la raison. |
| **Détecté localement, non documenté** | Présent dans l'aide locale mais absent du catalogue. La description affichée est la ligne d'aide, en texte brut, et l'entrée porte un badge « non vérifié ». |
| **Agent non installé** | Le catalogue reste consultable et la fiche le dit. |

Le statut « fourni par l'utilisateur » de la spécification n'est pas couvert en V1 (voir C5).

## 4. Interface

**Placement :** sous-vue « Agents › Commandes », à côté de « Skills », avec des onglets dans l'en-tête de la vue Agents.

**Barre d'outils :**
- agent : Claude Code ou Codex ;
- version installée et chemin ;
- date de vérification du catalogue.

**Filtres :**
- catégorie (voir ci-dessous) ;
- statut ;
- effets : lecture seule, modifie la configuration, fichiers, compte, cloud, destructif ;
- masquer les entrées non disponibles.

**Catégories** (spécification §6) :
1. Lancement ;
2. Options ;
3. Commandes internes (slash) ;
4. Skills et workflows intégrés ;
5. Actions TermHub.

**Recherche** sur le nom, les alias et le résumé. Clavier comme dans Changes et Skills.

**Fiche d'une entrée :**
- nom exact et catégorie ;
- agent et version ;
- résumé et syntaxe, avec les **paramètres à remplacer mis en évidence** (`<id>`, `[path]`) ;
- paramètres et exemple ;
- source et date de vérification, avec le lien vers la doc (copier l'URL ; pas d'ouverture du navigateur depuis la fiche, comme en Phase 2) ;
- statut ;
- effets et risques ;
- conditions de disponibilité.

**Actions :**
- copier la syntaxe ;
- copier l'exemple, s'il est documenté.

Une commande slash est toujours copiée avec son `/` et la mention « à taper dans une session de l'agent », pour la distinguer d'une commande shell.

## 5. Arbitrages à valider

- **C1. Source du catalogue.** Catalogue statique dans le dépôt, rédigé à partir des pages `.md` officielles. Pas de récupération de la doc à l'exécution. *Recommandé.*

- **C2. Couverture V1.**
  - Claude : toutes les sous-commandes CLI (36), toutes les options (88) et toutes les commandes slash (130, dont les skills intégrés en catégorie 4).
  - Codex : les 27 sous-commandes, les 61 commandes slash, et les options globales de `codex --help`.
  - Soit environ 370 entrées.
  - Alternative : un sous-ensemble choisi (environ 120). Plus rapide, mais « catalogue » perdrait son sens.
  - *Recommandé : couverture complète.*

- **C3. Résumés.** Phrases **courtes rédigées par nous**, avec un lien vers la doc. Pas de copie mot pour mot : droits d'auteur, et le texte de la doc évolue. *Recommandé.*

- **C4. Options globales de Codex.** Leur tableau officiel n'est pas dans le Markdown. Elles seraient prises dans `codex --help` de la version installée, avec le statut « détecté localement », et associées à la doc lorsque la section de détail les cite. Le niveau de maturité Codex n'est pas affiché, faute de source lisible. *Recommandé.*

- **C5. « Fourni par l'utilisateur ».** Hors V1 : pas de saisie de commandes personnalisées. *Recommandé.*

- **C6. Effets et risques.** Liste fermée, attribuée à la main : `read-only`, `config`, `files`, `account`, `cloud`, `destructive`, `permissions`. Exemples :
  - `claude purge` : destructif ;
  - `--dangerously-skip-permissions` et `--yolo` : permissions ;
  - `codex apply` : fichiers.

  Si la doc ne permet pas de trancher : « effets non documentés ». Jamais « sans risque » par défaut.

- **C7. Exécution.** Aucune en V1. Je livre un **document d'évaluation** de l'exécution contrôlée (choix de la session cible, commande exacte, substitutions visibles, confirmation, shell ou slash), comme l'exige la ligne « Évaluer l'exécution contrôlée séparément ». *Recommandé.*

- **C8. Actions TermHub.** Affichées à partir du registre existant (`palette-actions`, `shortcut-catalog`) avec leur raccourci. Pas de bouton d'exécution dans le Command Center : la palette s'en charge déjà.

- **C9. Aide locale.** Analyse de `--help` au premier niveau uniquement. Pas de `claude mcp --help`, `codex plugin --help`, etc. en V1, ce qui veut dire aucun nouveau processus lancé. *Recommandé.*

- **C10. Fraîcheur.**
  - La date de vérification de chaque page est affichée.
  - Un script de maintenance réservé au développement, `scripts/check-command-catalog.mjs`, télécharge les pages `.md` et compare la liste des noms au catalogue (ajouts et retraits). Il ne modifie rien et n'est pas inclus dans l'application. *Recommandé.*

- **C11. Raccourci.** ⌥⇧⌘A pour les Commandes, ou rien d'autre que la palette et l'onglet. Il faut vérifier qu'aucun raccourci existant n'entre en conflit. *Je propose la palette et l'onglet seulement.*

## 6. Sécurité

- **Aucune exécution** : il n'y a ni canal IPC d'exécution ni écriture dans un terminal, et un test le vérifie.
- **Aide locale traitée comme non fiable** : taille bornée, affichée en texte brut, jamais interprétée ni exécutée.
- **Catalogue** : données de confiance du dépôt, mais affichées elles aussi en texte. Pas de Markdown ni de HTML. Les URL viennent d'une liste blanche de domaines (`code.claude.com`, `learn.chatgpt.com`, `developers.openai.com`) et sont seulement copiables.
- **IPC** : requête stricte `{ agent: 'claude-code' | 'codex' | null }` ; aucun chemin ni commande en entrée.
- **Journaux** : seulement des compteurs.

## 7. Découpage et agents

- **T0 (moi)** : contrats dans `shared/commands.ts`, schéma du catalogue, vocabulaires, canal IPC et preload, squelette des catalogues.
- **T1, Moteur** (`packages/agents/src/commands/*` hors catalogue) :
  - analyse de l'aide ;
  - versions ;
  - résolution des statuts ;
  - extension minimale des adaptateurs pour conserver la liste analysée ;
  - tests avec les vraies sorties `--help` des deux CLI en fixtures.
- **T2, Catalogue Claude** (`catalog/claude-code.ts`, données uniquement) : établi à partir des pages `.md` téléchargées.
- **T3, Catalogue Codex** (`catalog/codex.ts`) : même méthode.
- **T4, Main/IPC** : service et canal.
- **T5, Frontend** : sous-vue, store, filtres, fiche, en/fr.
- **Moi** : intégration, script de maintenance, e2e, captures, rapport, document d'évaluation de l'exécution (C7).

T1 à T3 tournent en parallèle après T0, et T4 et T5 après T1.

## 8. Tests prévus

**Unitaires :**
- analyse de l'aide sur les sorties réelles des deux versions, plus des cas hostiles : très longue, binaire, lignes énormes ;
- comparaison de versions, y compris `0.174.0-alpha.17` ;
- résolution des statuts pour tous les cas du §3 ;
- validation des deux catalogues : schéma, unicité, domaines, `effects` non vide, `destructive` pour les entrées attendues ;
- couverture : les noms du catalogue Claude correspondent aux tableaux des pages `.md` figées en fixtures.

**IPC :** schéma strict, et preuve qu'il n'existe aucun canal d'exécution.

**E2E :**
- agents installés factices, via un hook réservé aux builds non empaquetés ;
- recherche, filtres, fiche et copie ;
- entrée non disponible pour la version installée ;
- entrée seulement détectée localement ;
- agent absent ;
- français ;
- preuve qu'aucune commande n'est envoyée à une session ouverte.

**Suites complètes :** typecheck, `npm test`, build, Playwright complet.

## 9. Risques

- **Coût de rédaction** : environ 370 entrées, avec un risque d'erreur dans les données. Il est atténué par le test de couverture fondé sur les pages figées et par une revue de mon côté.
- **Péremption** : les CLI évoluent vite, surtout Codex en alpha. L'interface affiche toujours la date de vérification et passe à « version non confirmée » dès que la version installée diffère de celle de la doc lue.
- **Analyse de l'aide fragile** : le format de `--help` peut changer. En cas d'échec, aucune entrée n'est marquée « détectée localement », et cela n'entraîne jamais de faux « non disponible ».

## 10. Audit et contrats (étapes 1 et 2 de la mission)

### Audit du dépôt
- `main` @ `3f1c7ca` contient la Phase 2 (PR #24 fusionnée). La branche `agent-intel-phase3-commands` a été créée depuis ce commit, et son arbre de travail était propre.
- **Réutilisé :**
  - détection Phase 5 (`AgentRegistry`, avec un cache ; `--version` et `--help` déjà lancés) ;
  - schéma IPC strict et `ipc-helper` ;
  - vue Agents et composants de Skills (liste fenêtrée, badges, copie) ;
  - `PALETTE_ACTIONS` et `SHORTCUT_CATALOG` pour les actions TermHub ;
  - les e2e d'agents factices (`TERMHUB_AGENT_EXTRA_PATH`).
- **Écart de la mission :** elle cite node-pty dans la pile, mais node-pty a été retiré (CLAUDE.md §3 : tmux en mode contrôle). Il n'est pas concerné ici.
- **Sources :** les pages officielles ont été téléchargées en Markdown dans le scratchpad. Elles ne sont **pas** ajoutées au dépôt (droits d'auteur). Le dépôt ne contient que l'**index des noms** extrait par le script de maintenance (`packages/agents/test/fixtures/commands/doc-index.json`, avec l'empreinte sha256 de chaque page) et les deux captures `--help`.
- **Chiffres réels de l'index :**
  - Claude : 37 lignes « CLI commands », 83 lignes « CLI flags » et 5 « System prompt flags » (98 orthographes d'options) ; 130 lignes « All commands », dont 26 skills, 1 workflow et 2 retirées ;
  - Codex : 61 commandes slash et 28 sections de détail de sous-commandes.

### Contrats figés
- `packages/shared/src/commands.ts` définit les vocabulaires et **deux dimensions indépendantes** :
  - `docStatus` : `documented`, `removed`, `not-documented` ou `unknown` ;
  - `local` : `detected-locally`, `not-detected-locally`, `agent-not-installed` ou `not-checked`.

  Ce fichier définit aussi `versionCheck`, une `availability` dérivée par 8 règles ordonnées, `CatalogEntry`, `ResolvedCommand`, `CommandsListing` et `CommandsListRequestSchema`. Ce dernier n'accepte que `{ agent, refresh? }`.
- `packages/agents/src/commands/catalog/schema.ts` assure la validation stricte du catalogue :
  - identifiants déterministes ;
  - URL HTTPS sur les domaines autorisés uniquement, sans identifiants ni port ;
  - `read-only` exclusif ;
  - effet `inferred` accompagné d'une note ;
  - aucune entrée « en session » ne peut être vérifiée dans `--help` ;
  - unicité des noms et alias ;
  - `related` qui pointent vers des entrées existantes.
- `packages/agents/src/commands/contract.ts` définit `parseHelp`, `compareVersions` et `resolveCatalog`, qui sont des fonctions pures.
- `AgentAdapter.detectDetailed` et `AgentRegistry.helpText` exposent l'aide déjà capturée. **Aucun nouveau processus n'est lancé.**
- Une seule voie IPC est ajoutée, `commands:list`. Il n'y a ni exécution, ni insertion, ni ouverture d'URL.
- **Fraîcheur :** `CatalogMeta` contient `verifiedOn`, `localVersionAtVerification` et, pour chaque page, l'URL, la date, `docVersion` (null, car aucune page n'indique sa version), le sha256 et les lacunes.

### Propriété des fichiers
| Agent | Fichiers |
|---|---|
| T1 moteur | `commands/help-parse.ts`, `version.ts`, `resolve.ts` ; adaptateurs et registre ; tests correspondants |
| T2a Claude CLI | `catalog/claude-code-cli.ts` |
| T2b Claude session | `catalog/claude-code-session.ts` |
| T3 Codex | `catalog/codex.ts` |
| T4 Main/IPC | `services/commands-service.ts`, `ipc/commands.ts`, câblage |
| T5 Renderer | `components/agents/Commands*`, `AgentsView`, store, lib, i18n |
| Tech Lead | contrats, schéma, script de maintenance, test de couverture du catalogue, test de contrat, e2e, document d'évaluation de l'exécution, rapport |

Les exceptions de couverture (`coverage-exceptions.json`) sont partagées : chaque rédacteur ne modifie que la clé de son agent.
