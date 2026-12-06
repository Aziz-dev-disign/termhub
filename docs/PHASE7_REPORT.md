# Phase 7 — Intégration Git (lecture seule)

**Date :** 2026-12-07 · **Statut :** En validation (en attente de l'utilisateur)

## Décisions (Tech Lead, sécurité)
- **Lecture seule stricte.** TermHub n'exécute jamais commit, push, pull, fetch, checkout, switch, reset ni stash, et n'accède jamais au réseau. L'avance et le retard sur le remote sont calculés à partir des références locales : ils reflètent donc **votre dernier fetch**, et l'interface le dit.
- **Aucune gêne pour votre propre Git.** Chaque commande commence par `--no-optional-locks -c core.fsmonitor=false -C <dossier>` :
  - aucun `index.lock` n'est créé et l'index n'est jamais réécrit ;
  - un hook `fsmonitor` configuré dans un dépôt n'est jamais exécuté.
- **Environnement contrôlé.** Toutes les variables `GIT_*` héritées sont retirées, puis TermHub fixe `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`, `LC_ALL=C`, un pager neutre et aucun éditeur.
- **Exécution bornée.** Arguments passés séparément, jamais dans une chaîne shell. Timeout de 10 s, après lequel tout le groupe de processus est tué ; sortie limitée à 8 Mio.
- **Le renderer n'envoie jamais de chemin.** Il demande `{ projectId }` ou `{ sessionId }`, et Main déduit le dossier :
  - pour un projet, son chemin ;
  - pour une session vivante, le **dossier courant réel du shell** (lu via tmux, il suit les `cd`) ;
  - sinon, le dossier enregistré.
- **Rien de sensible dans les journaux** : ni chemin, ni nom de fichier, ni branche, ni sortie Git. Seulement l'état et une durée.

## Contrats figés avant le travail en parallèle
- Canal `git:status`.
- `GitStatusRequestSchema` : strict, exactement un identifiant, plus un `force` optionnel.
- Union `GitStatus` (`repository`, `not-repository`, `missing`, `unavailable`, `error`), avec les types `GitRepositoryStatus`, `GitFileChange`, `GitCounts` et `GitSync` (`none`, `gone`, `tracking`).
- Constantes `MAX_GIT_FILES = 500` et `GIT_REFRESH_INTERVAL_MS = 10 000`.
- Tests de contrat : `tests/unit/git-contract.test.ts`.

## Livré

### Package `@termhub/git` (Node pur)
- Analyseur `porcelain=v2 -z` (en-têtes de branche, entrées ordinaires, renommages, conflits, fichiers non suivis). Il gère :
  - le premier commit et le HEAD détaché ;
  - l'absence d'upstream et un upstream disparu ;
  - les noms de fichiers avec espaces, accents ou saut de ligne.
- Commandes exécutées :
  - `rev-parse --show-toplevel` ;
  - `status --porcelain=v2 --branch -z --untracked-files=normal` ;
  - `symbolic-ref refs/remotes/origin/HEAD`, avec repli sur une branche locale `main` ou `master`.
- **Localisation de Git :**
  - d'abord le PATH du shell de connexion, réutilisé depuis la détection des agents, puis `/usr/bin/git` ;
  - si le Git choisi est `/usr/bin/git` (le binaire d'Apple, qui ouvre la fenêtre d'installation des outils quand ils sont absents), TermHub vérifie d'abord avec `xcode-select -p` que les outils de développement sont bien installés. S'ils ne le sont pas, ce binaire n'est jamais exécuté et l'état affiché est `unavailable` ;
  - le mécanisme de test `TERMHUB_GIT_PATH` impose un exécutable absolu.

### Main / Preload
- `GitService` :
  - déduit le dossier depuis la base, ou depuis tmux pour une session vivante ;
  - n'exécute qu'une commande Git à la fois par dossier ;
  - garde le résultat en cache 1,5 s, sauf rafraîchissement forcé ;
  - ne lève jamais d'exception pour un problème Git : il renvoie un état.
- IPC `git:status` avec vérification de l'émetteur et validation Zod. Preload : `git.status`.

### Renderer
- **Segment Git de la barre d'état**, pour la session du panneau actif, ou à défaut le projet sélectionné :
  - branche, ou « detached @abc1234 » ;
  - point de modification, avance et retard, « no upstream » ou « upstream gone » ;
  - compteurs, ou « clean » ;
  - une infobulle détaillée, avec la branche principale et la mention « as of your last fetch ».
  - Un clic ouvre le panneau Git du projet.
- **Panneau Git dans la vue projet** :
  - les mêmes informations, avec la liste des fichiers modifiés : type, indexé ou non, `ancien → nouveau` pour un renommage ;
  - une mention quand la liste est tronquée, et « Working tree clean » quand il n'y a rien ;
  - « vérifié il y a n s » et le bouton **Refresh**, seule action proposée.
- **Rafraîchissement** :
  - seulement pour ce qui est affiché, toutes les 10 s, et seulement si la fenêtre est visible **et** active ;
  - immédiat au retour du focus, à chaque changement de projet ou de session, et à chaque changement de sessions ;
  - jamais plus d'une requête en cours par cible.

## Tests

| Suite | Résultat |
|---|---|
| `npm run typecheck` | 0 erreur |
| `npm test` | **691/691** (54 fichiers) |
| `npm run build` | OK, 0 occurrence de Zod dans le renderer |
| `npx playwright test` | **84/84**, 3 passes consécutives (9,4 min, 9,3 min, 9,0 min) ; aucun socket tmux restant |

**Tests unitaires et d'intégration du package Git (60 tests, sur de vrais dépôts temporaires à configuration isolée)** : tous les types de changement, renommage, conflit, HEAD détaché, premier commit, sous-dossier, remote local nu pour l'avance, le retard et un upstream disparu, limite de 500 fichiers, sortie trop volumineuse, timeout. Plusieurs tests prouvent la lecture seule :
- `.git` est identique (taille et date de modification de chaque fichier) après lecture, même avec un index périmé, alors que dans le même cas un `git status` normal réécrit l'index ;
- aucun `index.lock` ni `FETCH_HEAD` n'apparaît ;
- le marqueur d'un hook `fsmonitor` n'est jamais créé ;
- les variables `GIT_DIR` et `GIT_WORK_TREE` héritées sont ignorées ;
- au timeout, tout le groupe de processus est tué.

**Tests e2e** (`tests/e2e/phase7-git.spec.ts`, 9 tests) : l'interface est comparée à la sortie de la commande `git` elle-même.
- Tous les types de changement, dépôt sans commit, dossier sans dépôt, dossier supprimé.
- Avance et retard depuis les références locales, même quand le remote a des commits non récupérés.
- Conflit ; 521 fichiers (500 affichés, compteurs complets).
- Un vrai `cd` dans le shell d'une session (autre dépôt, dossier sans dépôt, sous-dossier) est suivi.
- Des modifications faites depuis une session TermHub apparaissent après rafraîchissement.
- Politique de rafraîchissement : automatique quand la fenêtre est active, aucun quand elle ne l'est pas, immédiat au retour du focus.
- Lecture seule : `.git` identique, aucun `index.lock` ni `FETCH_HEAD`. Chaque commande lancée par l'application commence bien par `--no-optional-locks -c core.fsmonitor=false`, et n'utilise que `rev-parse`, `status` et `symbolic-ref`.
- Git lent (6 s) : la barre d'état affiche le chargement et le terminal reste utilisable pendant ce temps.
- Git absent ou non exécutable : état « unavailable », et le shell fonctionne toujours.

Suites précédentes :
- La liste des API exposées inclut maintenant `git` ; elle est vérifiée exactement.
- Un test de la Phase 4 attendait encore une session détachée juste après la relance, alors que depuis la Phase 6 la session visible est rattachée. Il passait 3 fois sur 10. Il vérifie maintenant un client unique, le même PID de shell et un processus toujours vivant.

## Critère d'acceptation

| Critère | Statut |
|---|---|
| Les informations Git affichées correspondent à l'état réel du dépôt | ✅ Vérifié en e2e contre la sortie de la commande `git` elle-même, sur de vrais dépôts et de vrais shells, dans tous les cas listés ci-dessus. |

## Limites / points ouverts
- **Filtres configurés par un dépôt** (clean/smudge, par exemple git-lfs) : Git peut les exécuter pendant `status`. Seul `fsmonitor` est désactivé. C'est ce que fait déjà votre propre `git status`, et c'est documenté dans `docs/SECURITY.md`.
- **Au-delà de 8 Mio de sortie**, l'état affiché est « error » (« Too many changes ») au lieu des compteurs.
- **Le panneau Git montre toujours le dépôt du projet.** La barre d'état peut montrer celui d'une session qui travaille ailleurs ; son infobulle indique la racine du dépôt affiché.
- **Le bouton Refresh du panneau force seulement le dossier du projet.** La barre d'état se met à jour au retour du focus, à chaque changement de session ou au plus tard au rafraîchissement suivant (10 s).
- **Emplacement de Git mémorisé** pendant toute la vie de l'application : un Git installé ensuite n'est pris en compte qu'au redémarrage.
- `TERMHUB_GIT_PATH`, comme `TERMHUB_AGENT_EXTRA_PATH`, n'est pas limité aux builds de développement.
