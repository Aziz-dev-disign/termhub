# Agent Intelligence — Phase 1 : File Changes Explorer — rapport

**Statut :** livré, en attente de revue (PR).
**Branche :** `agent-intel-phase1-changes`.
**Références :** `AGENT_INTELLIGENCE_AUDIT.md`, `docs/AGENT_INTELLIGENCE_PHASE1_PLAN.md` (décisions D1–D9, arbitrages A1–A9 validés le 2026-12-11).

## Livré

- **Vue Changes** :
  - accès : entrée de sidebar avec badge du nombre de fichiers, menu Affichage → Changes, palette, raccourci ⇧⌘C, lien « Voir tous les changements » dans le panneau Git du projet ;
  - deux colonnes : liste groupée (Conflits, Indexés, Non indexés, Non suivis) et diff unifié.
- **Staged / unstaged distincts** : un fichier modifié dans l'index et dans l'arbre de travail apparaît deux fois. Chaque entrée a son type, ses lignes ±, sa base de comparaison et son propre diff :
  - « Index ↔ HEAD (oid) » ;
  - « Arbre de travail ↔ Index » ;
  - « Nouveau fichier (non suivi) ».
- **Types de changement** : modifié, ajouté, supprimé, renommé, copié (diff via les deux chemins), changement de type, changement de mode seul, premier commit, non suivi.
- **Conflits** : listés avec leur type (UU, AA, DD, AU, UA, DU, UD) ; pas de diff en V1.
- **Fichiers volumineux et binaires** :
  - un fichier de plus de 10 Mio n'est jamais lu (Git n'est pas lancé) ;
  - une sortie de diff de plus de 2 Mio arrête le processus (« trop volumineux ») ;
  - au-delà de 5000 lignes, le diff est tronqué ; une ligne de plus de 4000 caractères est coupée ;
  - binaires détectés par Git ou par la présence d'un octet NUL ;
  - UTF-8 invalide signalé.
- **Cache et fraîcheur** :
  - côté Main : cache de 1,5 s par projet et un seul calcul en cours, partagé ; chaque scan a un id, et seuls les 2 derniers par projet (32 au total) sont conservés ;
  - chaque entrée a une empreinte (oids de l'index et de HEAD, taille et date de modification de l'arbre de travail) ;
  - dans l'interface : un diff dont l'empreinte a changé est grisé, marqué « Mise à jour… », puis relu ;
  - un échec d'actualisation garde les dernières données, avec un bandeau explicite et l'heure ;
  - la sélection est conservée après une actualisation ; si le fichier a disparu, un message le dit ;
  - Git renvoie `stale` si un fichier a changé depuis le scan.
- **Expérience utilisateur** :
  - recherche par jetons ; filtres par type avec compteurs ;
  - clavier : ↑/↓, j/k, Début/Fin, Entrée pour aller au diff, Échap pour revenir, ⌥↑/⌥↓ pour le fichier précédent/suivant, ⌘F pour la recherche ;
  - séparateur redimensionnable ; liste virtualisée ;
  - états explicites : chargement, dépôt propre, non-Git, dossier introuvable, Git indisponible, erreur, liste tronquée, comptage partiel ;
  - interface en/fr, thèmes sombre et clair.
- **Actions V1** :
  - copier le chemin relatif ou absolu ;
  - copier un hunk ;
  - révéler dans le Finder (`shell.showItemInFolder`, jamais `openPath`) ;
  - actualiser.
  - Aucune ouverture de fichier, aucune action Git.

## Sécurité : Git strictement en lecture seule

**Préfixe de chaque commande** (`packages/git/src/safe-args.ts`) :

```
--no-optional-locks -c core.fsmonitor=false -C <root> -c diff.autoRefreshIndex=false --literal-pathspecs
-c filter.<n>.clean= -c filter.<n>.smudge= -c filter.<n>.process= -c filter.<n>.required=false   (chaque filtre configuré)
-c diff.<n>.command= -c diff.<n>.textconv=                                                         (chaque driver configuré)
diff … --no-ext-diff --no-textconv --no-color --ignore-submodules=all … -- <chemins>
```

**Environnement** :

- les `GIT_*` hérités sont supprimés, dont `GIT_EXTERNAL_DIFF` ;
- `GIT_PAGER=cat`, `GIT_OPTIONAL_LOCKS=0` ;
- `GIT_ALLOW_PROTOCOL=''` et `GIT_NO_LAZY_FETCH=1` : aucun transport réseau.

**Découverte pendant l'implémentation.** Sans `diff.autoRefreshIndex=false`, `git diff` (porcelaine) **réécrit `.git/index`** sur un fichier « stat-dirty », malgré `--no-optional-locks`. Le test de non-mutation l'a détecté ; le correctif est prouvé par un témoin contraire.

**Aucun chemin venant de l'interface** :

- les requêtes sont strictes (`projectId`, `scanId`, `entryId`) ;
- Main désigne le fichier à partir de son propre scan ;
- confinement lexical et par `realpath` du dossier parent ;
- les liens symboliques ne sont jamais suivis ;
- lecture des non suivis avec `O_NOFOLLOW`, et un `fstat` qui doit correspondre au `lstat` (même fichier).

## Tests

| Suite | Résultat |
|---|---|
| `npm run typecheck` | 0 erreur |
| Vitest (suite complète) | 130 fichiers, **1639/1639** |
| dont `packages/git` | 160 : parseurs, moteur, intégration (26), dépôt hostile (17) |
| dont Main / preload | `changes-service` (35), `ipc/changes`, error-mapping, test-hooks, preload |
| dont Renderer | store, filtres, diff-display, contrat i18n |
| Playwright (suite complète) | 161 tests. Premier passage : 157 réussis ; les 4 échecs attendus (surface d'API + bouton du panneau Git) ont été corrigés et relancés avec succès |
| `changes-explorer.spec.ts` | 5/5 : types de changement, staged/unstaged, non-mutation, recherche, filtres, clavier, actualisation, conflits, non-Git, Git indisponible, français, dépôt hostile, lien symbolique sortant |

**Dépôt hostile** (intégration et e2e). Chaque programme crée un fichier marqueur s'il est lancé ; aucun marqueur n'apparaît pour :

- `diff.external`, `GIT_EXTERNAL_DIFF` ;
- `diff.<drv>.command` et `textconv` (+ `cachetextconv`) ;
- filtres clean, smudge et process avec `required=true` ;
- drivers déclarés via `include.path` et `core.attributesFile` ;
- `core.fsmonitor`, `core.pager`, `pager.diff`, `core.hooksPath` ;
- clone partiel (`ext::`, `uploadpack`) ;
- sous-module hostile ;
- nom de driver impossible à neutraliser : erreur fixe, rien n'est lancé.

Les témoins contraires prouvent que les marqueurs **sont** créés sans les protections.

**Chemins malveillants** : espaces, Unicode, guillemets, `-x`, `--output=`, `*`, `:(top)`, saut de ligne, `..`, chemin absolu, NUL.

**Liens symboliques** : vers `/etc/hosts` (non suivi) ; dossier parent lié vers l'extérieur (refusé).

**Fichier remplacé pendant la lecture** : par un lien, un autre fichier ou une FIFO → `stale`.

## Non-régression

- `GitPanel` : un seul ajout, le bouton de navigation `git-panel-open-changes`. Le test `phase7-git` est adapté pour exiger « Actualiser » et ce seul bouton supplémentaire.
- Barre d'état et `GitService` : inchangés. `phase7-git.spec.ts` : 9/9.

## Limites connues

- Pas de diff pour les conflits (A4) ; pas de vue côte à côte (A5) ; portée par projet uniquement (A7).
- Le badge de la sidebar reprend le statut Git déjà chargé par la barre d'état ou le panneau Git ; il ne déclenche pas de lecture Git à lui seul.
- Changer de projet depuis la vue Changes change aussi le projet sélectionné dans la sidebar.

## Captures

`docs/assets/agent-intel-phase1/` :

1. diff indexé (sombre) ;
2. diff non indexé du même fichier ;
3. thème clair (non suivi) ;
4. français (renommage sans changement de contenu) ;
5. conflit (français) ;
6. fichier binaire.
