# Phase 6 — Workspace et interface complète

**Date :** 2026-12-07 · **Statut :** En validation (en attente de l'utilisateur)

## Décisions utilisateur
1. **Cmd+K = recherche globale**, conformément au cahier. Vider le terminal passe sur **Cmd+Shift+K** et dans le menu contextuel du terminal.
2. **Le split se fait dans l'onglet** : chaque onglet contient un arbre binaire de 1 à 4 panneaux.
3. **Les onglets cachés sont détachés** : seuls les panneaux de l'onglet visible ont un client tmux. Afficher un onglet le rattache, et le snapshot restitue l'historique sans perte. Les processus continuent de tourner dans tmux.
4. **Une session par panneau** : une session ne peut être affichée que dans un seul panneau de tout le workspace. L'ouvrir de nouveau active son panneau.

Décisions du Tech Lead, à confirmer :
- **Cmd+W** ferme le panneau actif ; l'onglet se ferme avec son dernier panneau. C'est toujours un détachement, jamais un arrêt. Sans onglet, Cmd+W ne fait rien : la fenêtre ne se ferme pas (« Close Window » est sur Cmd+Shift+W).
- **Une nouvelle session s'ouvre dans un nouvel onglet**, sauf si le workspace est vide, si le panneau actif est vide ou si la limite de 16 onglets est atteinte. Ouvrir une session existante l'affiche dans le panneau actif.
- **Cmd+1…9 sélectionne le n-ième onglet** ; sans onglet, la n-ième session de la barre latérale, comme en Phase 4.

## Contrats figés avant le travail en parallèle
- `packages/shared/src/constants.ts` (sans Zod, utilisable par le renderer) :
  - types `PaneTarget`, `LayoutNode`, `LayoutPane` et `LayoutSplit`, et helpers `layoutPanes` et `paneTargetKey` ;
  - limites (16 onglets, 4 panneaux par onglet, ratio entre 0,15 et 0,85) et `MENU_COMMANDS`.
- `packages/shared/src/ipc.ts` :
  - `WorkspaceLayoutSchema` porte tous les invariants : identifiants uniques, panneau actif présent dans l'onglet, `activeTabId` nul si et seulement s'il n'y a aucun onglet, une session par panneau, limites ;
  - canaux `workspace:save-layout`, `edit:paste` et `menu:command` ;
  - `WorkspaceSnapshot.layout`.
- Tests de contrat : `tests/unit/workspace-layout.test.ts`.

## Livré

### Main / Preload
- **Disposition persistée** dans `workspace_state.layout_config`. La colonne existait déjà, donc aucune migration n'a été nécessaire.
  - Le schéma est validé deux fois, à l'IPC et dans le service.
  - À la lecture, une disposition invalide est **ignorée** (`null`) avec un avertissement qui ne contient pas la donnée. Un texte qui n'est pas du JSON est traité de la même façon : il ne bloque plus le chargement de l'espace de travail.
  - Les sessions supprimées deviennent des panneaux vides.
- **Menu natif macOS** : application, File (« Close Pane » sur Cmd+W, « Close Window » sur Cmd+Shift+W), Edit (rôles standard), View, Window.
  - Un test vérifie qu'aucun raccourci réservé au renderer n'est déclaré dans le menu : Cmd+N, K, D, T, F, G, 1…9, Cmd+, et leurs variantes.
  - La commande n'est envoyée qu'à une fenêtre créée par TermHub.
- **Collage natif** (`edit:paste` → `webContents.paste()`) pour le menu contextuel. Le contenu du presse-papiers ne transite pas entre les processus, et la page n'obtient aucune permission d'accès au presse-papiers.

### Renderer : workspace
- **Couche terminal à plusieurs clients**, un par panneau.
  - Chaque panneau a sa propre file d'opérations, avec une séquence de jetons globale.
  - Les garanties des Phases 3 et 4 sont conservées : aucun client orphelin, résultats d'attachement périmés annulés, détachements volontaires jamais affichés comme des crashs, acquittements de contrôle de flux par client.
  - L'échec d'un panneau n'affecte jamais les autres.
- **workspace-store** : onglets, arbres de split, onglet et panneau actifs. Toute la logique d'arbre est faite de fonctions pures testées contre le schéma.
  - `syncClients` est le seul point de réconciliation entre la disposition et les clients tmux.
  - Les panneaux sont positionnés par géométrie et non imbriqués : diviser, fermer ou redimensionner un panneau ne remonte jamais le terminal d'un autre.
- **Restauration au démarrage** : la disposition est relue ; à défaut, la dernière session active ouvre un onglet.
  - Seuls les panneaux visibles dont la session est vivante sont rattachés. Rien n'est créé, redémarré ni relancé.
- **Sauvegarde** immédiate pour les actions ponctuelles ; les déplacements de séparateur sont temporisés à 300 ms, avec une sauvegarde au relâchement.
- **Interface** :
  - barre d'onglets ;
  - séparateurs redimensionnables ;
  - en-tête de panneau dès qu'un onglet en contient plusieurs ;
  - sélecteur de session dans un panneau vide, avec « New session… » ;
  - états par panneau : rattachement, terminé, détaché, erreur ;
  - menu contextuel du terminal : Copy, Paste, Select all, Clear, Find.
- **Raccourcis** :
  - Cmd+K : palette ; Cmd+Shift+K : vider le terminal ;
  - Cmd+T : nouvel onglet ; Cmd+D / Cmd+Shift+D : split côte à côte / empilé ;
  - Cmd+W : fermer le panneau ; Cmd+1…9 : onglet ; Cmd+Shift+[ / ] : onglet précédent / suivant ;
  - Cmd+Option+flèches : changer de panneau.
- **Bug corrigé, présent depuis la Phase 3** : une session tuée hors de TermHub affichait « Attaching failed SESSION_NOT_FOUND ». Le panneau affiche maintenant « terminée », sans bannière et sans nouvelle tentative.

### Renderer : shell
- **Palette Cmd+K** sur les sessions, les sessions non liées, les projets et les actions (nouvelle session, nouveau projet, paramètres).
  - Recherche approximative par nom, chemin, projet et agent ; navigation au clavier.
  - Option+Entrée ouvre la session dans un nouvel onglet.
- **Barre latérale** :
  - projets dépliables, avec leurs sessions, leur statut et leur agent ;
  - « + » de création rapide sur chaque projet, qui ouvre le dialogue prérempli ;
  - entrée « Search ⌘K ».

### Correctif suite au retour utilisateur (Phase 5, livré ici)
- **Écran vide sans projet** : le bouton « Add project folder… » remplace le bouton « New session » désactivé.

## Bugs trouvés par le QA et corrigés pendant l'intégration
1. **Régression** : le rattachement perdait la dernière ligne au-dessus du prompt quand l'écran avait de l'historique.
   - Cause : la taille estimée en pixels par un panneau sans terminal remplaçait la taille mesurée par xterm.
   - Correction : seule une taille mesurée sert au rattachement, et l'estimation ne s'applique qu'à un panneau jamais mesuré.
2. Un double Cmd+W rapide ne fermait qu'un panneau. La déduplication se fait maintenant par appui de touche, plus par fenêtre de temps.
3. Une modification de la disposition juste avant de quitter était perdue. Les actions ponctuelles sont maintenant sauvegardées immédiatement.
4. Un `layout_config` qui n'était pas du JSON faisait échouer `workspace:get` et écrivait un extrait de la donnée dans le journal. La valeur brute est maintenant lue et analysée sans exception.

Également :
- le typecheck racine (`tsconfig.json`) couvre les tests unitaires qui importent du code du renderer, et il est inclus dans `npm run typecheck` ;
- un test de la Phase 2 a été mis à jour : la session visible est maintenant rattachée au démarrage (statut `running` au lieu de `detached`). La garantie testée est inchangée : la session vivante n'est jamais touchée.

## Tests

| Suite | Résultat |
|---|---|
| `npm run typecheck` (workspaces et racine) | 0 erreur |
| `npm test` | **590/590** (45 fichiers) |
| `npm run build` | OK, 0 occurrence de Zod dans le renderer |
| `npx playwright test` | **75/75**, 3 passes consécutives (8,0 min, 8,1 min, 8,3 min) ; aucun socket tmux restant |

### Nouveaux tests e2e (`tests/e2e/phase6-workspace.spec.ts`, 15 tests ; vrai tmux, socket et données isolés)
- Onglets : seul l'onglet visible a un client (`list-clients`). Une boucle lancée dans un onglet caché se termine, et sa sortie est complète au retour.
- Fermeture d'un panneau ou d'un onglet par bouton, par clic dans le menu natif et par un vrai Cmd+W : sessions et processus vivants, fenêtre toujours ouverte.
- Split jusqu'à 4 panneaux (le 5ᵉ est refusé) :
  - un client par panneau, avec une taille cohérente avec son xterm ;
  - la saisie n'atteint que le panneau actif ;
  - déplacer le séparateur redimensionne les clients tmux, avec un ratio borné.
- Une session par panneau, depuis la barre latérale et depuis la palette.
- Persistance après avoir quitté complètement :
  - mêmes onglets, splits, ratio et panneau actif ;
  - seuls les panneaux visibles sont rattachés ;
  - une session tuée pendant la fermeture s'affiche « terminée » ; une session supprimée laisse un panneau vide ;
  - une disposition invalide ou un texte qui n'est pas du JSON ne fait pas planter l'application.
- Palette Cmd+K et actions. Cmd+K ne vide pas le terminal, Cmd+Shift+K le vide. Coller depuis le menu contextuel est vérifié dans le shell.
- Kill externe : panneau « terminé », aucune bannière, l'autre panneau n'est pas affecté.
- Barre latérale : dépliage, création rapide préremplie, nouvelle session dans un nouvel onglet.
- Aucune fuite : après 12 changements d'onglet et les fermetures, 0 client et aucun processus tmux restant.

Les suites des Phases 0 à 5 ont été adaptées au nouveau comportement (API exposée, Cmd+K, rattachement au démarrage) sans affaiblir aucune assertion.

## Critère d'acceptation

| Critère | Statut |
|---|---|
| L'interface permet de travailler quotidiennement sans ouvrir de terminal externe | ✅ Onglets, split, recherche globale, création et rattachement, raccourcis, copier-coller et recherche dans le terminal, disposition restaurée : tout est vérifié en e2e sur de vrais processus tmux. |

## Limites / points ouverts
- **Statut en base après avoir quitté** : une session attachée au moment de quitter reste `running` en base jusqu'à la réconciliation suivante. C'était déjà le cas en Phase 4 ; c'est sans conséquence, car le statut est recalculé au démarrage.
- **Test « no leaks » de la Phase 3** : un échec isolé a été vu une fois par l'agent Workspace pendant son développement. Il ne s'est pas reproduit en 8 passes isolées ni dans les 3 passes complètes de validation. À surveiller.
- **Raccourcis non configurables** pour l'instant. Le cahier indique « ultérieurement ».
- **Cmd+W ferme un panneau** (le cahier dit « fermer l'onglet ») : c'est équivalent tant que l'onglet ne contient qu'un panneau.
