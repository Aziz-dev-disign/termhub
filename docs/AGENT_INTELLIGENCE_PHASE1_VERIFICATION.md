# Agent Intelligence — Phase 1 : vérification avant fusion

**Date :** 2026-12-12.
**Objet :** PR #22 (`agent-intel-phase1-changes` @ `3f16d19`).
**Note :** la PR a été fusionnée pendant la vérification (`c25e9fb`). L'arbre de la branche et celui de `main` sont identiques (`370f41c`), donc les résultats valent pour les deux.

## Commandes et résultats (branche @ `3f16d19`)

| Commande | Résultat |
|---|---|
| `npm run typecheck` | exit 0, 0 erreur |
| `npm test` | exit 0 : 130 fichiers, 1639/1639 |
| `npm run build` | exit 0 |
| `npx playwright test` (1re suite complète) | 159 réussis, 2 échoués (voir ci-dessous) |
| `npx playwright test` (2e suite complète) | 161/161 |
| Tests d'intégration lecture seule et dépôt hostile (`changes.integration`, `diff-untrusted-config`, `status.integration`, `status-untrusted-config`) | 71/71 |

**Contrôle indépendant**, avec un script hors dépôt qui utilise le vrai `GitChangesClient`.

- Dépôt hostile utilisé :
  - diff externe ;
  - drivers de diff (`command`, `textconv`, `cachetextconv`) ;
  - filtres `clean`, `smudge` et `process` avec `required` ;
  - fsmonitor, pagers ;
  - remote `ext::` et `uploadpack`, `sshCommand`, helper d'identifiants ;
  - fichiers rendus « stat-dirty » ;
  - lien symbolique vers `/etc/hosts`.
- Trois passes complètes : liste, diff de chaque entrée, résolution du chemin pour Reveal.
- Résultats :
  - `.git/index` : empreinte sha256 identique avant et après ;
  - `.git` (30 fichiers) identique ; ni `index.lock` ni `FETCH_HEAD` ;
  - arbre de travail identique ;
  - aucun marqueur créé, donc aucun programme du dépôt n'a été lancé.

## Échecs de la 1re suite complète

1. **`phase6-workspace.spec.ts:717` (palette ⌘K).** Ce test échouait déjà de façon intermittente avant la PR : 1 échec sur 10 sur `f31cc15` et 2 sur 10 sur la branche.
   - **Cause réelle : un bug de l'application.** Juste après l'attachement d'un terminal, celui-ci reprenait le focus alors que la palette était déjà ouverte. Il le faisait par deux voies : la reprise de focus du `PaneView` (immédiate puis relancée à 180 ms) et le focus automatique de `TerminalView` une fois la police chargée.
   - **Conséquence :** la recherche tapée dans la palette partait dans le shell, et un Entrée l'aurait exécutée.
   - **Corrigé** sur la branche `test-palette-race`, détaillé plus bas.
2. **`changes-explorer.spec.ts:136`.** Un seul échec, sur le tout premier test de la suite, pendant le démarrage parallèle des instances Electron : la fenêtre « Nouveau projet » n'est pas apparue dans les 10 s. Le problème n'a pas été reproduit, ni sur 5 relances ni dans la 2e suite complète. Il est classé comme instabilité de démarrage sous charge.

## Correctif (branche `test-palette-race`)

- **`lib/focus-guard.ts`** : `modalSurfaceOpen()` renvoie vrai si un `dialog` ou un `alertdialog` Radix est ouvert. Tant que c'est le cas, un terminal ne prend jamais le focus de lui-même. C'est la fermeture de la fenêtre modale qui rend le focus, comme avant.
- **`PaneView`** et **`TerminalView`** consultent ce garde-fou avant de donner le focus au terminal.
- **Test `phase6-workspace` renforcé** :
  - après chaque ⌘K, il attend la palette ;
  - il vérifie que le champ de recherche garde le focus et sa valeur ;
  - après chaque ↓, il attend que la sélection ait changé avant d'appuyer de nouveau.

| Vérification | Résultat |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | 131 fichiers, 1642/1642 (+3 : `focus-guard.test.ts`) |
| `npm run build` | exit 0 |
| `phase6-workspace.spec.ts:717 --repeat-each=20`, avec le correctif | 20/20 |
| Contre-épreuve : même test sans le correctif de l'application | 5 échecs sur 20, dont « le champ de la palette n'a plus le focus » |
| `npx playwright test` (suite complète, avec le correctif) | 161/161 |
