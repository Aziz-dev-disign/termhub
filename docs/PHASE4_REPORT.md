# Phase 4 — Session Manager

**Date :** 2026-12-07 · **Statut :** En validation (en attente de l'utilisateur)

## Décisions utilisateur

1. **Sessions non liées.** Les sessions tmux gérées (préfixe `termhub_`) sans métadonnées apparaissent dans une section « Unlinked ». On peut s'y attacher, les adopter dans un projet ou les arrêter avec confirmation. Elles ne sont jamais supprimées automatiquement.
2. **Commande de démarrage.** Elle est tapée une seule fois dans le shell de connexion, comme si l'utilisateur la tapait (`send-keys -l`). TermHub ne construit jamais de chaîne shell.
3. **node-pty supprimé.** La dépendance, le script postinstall et l'autorisation npm sont retirés. La documentation est mise à jour : README, SECURITY, `CLAUDE.md` et cahier des charges.

## Livré

### Identités et statuts
- **Trois identités distinctes :**
  - l'identifiant TermHub (uuid) ;
  - le nom tmux (`termhub_` suivi d'un autre uuid, qui change à chaque relance) ;
  - l'identifiant de conversation d'un agent, qui arrive en Phase 5.
- **Statuts réconciliés avec tmux.** La réconciliation est idempotente et sérialisée avec les opérations.

| Statut | Signification |
|---|---|
| `running` / `detached` | La session tmux existe, avec ou sans client attaché |
| `process_exited` | La session a disparu alors que le serveur tmux tournait encore (shell terminé, arrêt, processus tué) |
| `recovery_required` | La session a été perdue avec son serveur : serveur absent ou démarré après la dernière activité connue (redémarrage du Mac, serveur arrêté) |
| `error` | Une relance a échoué |

- La configuration tmux passe en `exit-empty off`. Sans cela, la fin de la dernière session arrêtait aussi le serveur, et elle était signalée à tort comme une perte.
- tmux indisponible : aucun statut n'est modifié (`reconciled: false`).
- Base indisponible : la liste répond quand même, et toutes les sessions apparaissent comme non liées.

### Cycle de vie (Main, `SessionService`)
- **Créer :**
  - le projet doit exister ;
  - le dossier de travail est canonicalisé (`WORKING_DIRECTORY_INVALID` sinon) ;
  - la session tmux est créée, puis l'enregistrement ;
  - si la commande de démarrage est demandée, elle est tapée une seule fois ;
  - si l'insertion en base échoue, seule la session tmux créée par cet appel est supprimée.
- **Renommer.**
- **Arrêter** (confirmation obligatoire) : les métadonnées sont conservées.
- **Relancer :**
  - toujours explicite, et uniquement pour une session qui n'est plus active ;
  - utilise un nouveau nom tmux ;
  - la commande n'est retapée que si la case correspondante est cochée (décochée par défaut).
- **Supprimer les métadonnées** : refusé tant que la session est active (`SESSION_IS_LIVE`).
- **Adopter une session non liée** : rien n'est relancé, le PID du pane reste le même.
- **Réconciliation au démarrage :**
  - elle ne bloque pas l'ouverture de la fenêtre ;
  - elle ne tue jamais une session et ne relance jamais rien ;
  - la suppression d'un projet se fait sur des statuts réconciliés.
- **Journal `session_events`** (`created`, `adopted`, `renamed`, `stopped`, `exited`, `lost`, `restarted`, `error`) : il ne contient jamais de commande, de sortie terminal ni de secret.
- **Événement `sessions:changed`** diffusé à toutes les fenêtres.
- **IPC :**
  - nouveaux canaux `sessions:*` et `workspace:select-session` ;
  - `projects:pick-directory` accepte un dossier de départ (`defaultPath`) ;
  - `terminal:create-session` et `terminal:list-sessions` sont supprimés : une session appartient toujours à un projet.

### Interface
- **Sidebar :**
  - sessions du projet sélectionné, ou de tous les projets regroupés ;
  - badges de statut ;
  - menu contextuel : renommer, arrêter, relancer, supprimer ;
  - section « Unlinked » ;
  - bouton de rafraîchissement.
- **Dialogues :**
  - nouvelle session : nom, projet, agent (Shell ; Claude Code et Codex désactivés jusqu'à la Phase 5), dossier choisi via le sélecteur macOS, mode de démarrage, commande avec l'avertissement « stockée en clair, pas de secret » ;
  - renommer, relancer, supprimer, adopter.
- **Session terminée** : un panneau au message honnête. Pour une session perdue : « The previous process and its memory state cannot be restored. »
- **Raccourcis** : Cmd+N et Cmd+1 à 9, sans jamais injecter de caractère dans le terminal.
- Vue projet avec ses vraies sessions.

## Corrections d'intégration (Tech Lead)
- **Fausse perte de la dernière session** : passage à `exit-empty off`, avec un test moteur.
- **`StartupCommandSchema`** : les caractères de contrôle sont maintenant vérifiés avant le trim, sinon un `\r` final passait. Le contrôle côté renderer est aligné.
- **Suppression d'un projet** : Main diffuse désormais `sessions:changed` ; l'interface ne voyait pas une suppression faite depuis une autre fenêtre ou via l'API.
- **Test e2e « pas de fuite » (Phase 3)** : la recherche de processus tmux enfants est maintenant répétée sur 10 s. Le rafraîchissement périodique de la liste crée des commandes tmux brèves ; une vraie fuite ne disparaît pas, et le test continue de la détecter.

## Tests

| Suite | Résultat |
|---|---|
| Typecheck (tous les workspaces et la racine) | OK |
| `npm test` | **361/361** (28 fichiers : base 93, Main 219, moteur 48, garde des imports 1) |
| `npm run build` | OK, 0 occurrence de Zod dans le renderer |
| `npx playwright test` | 3 passes : **49/50** chacune (seul échec : le test « pas de fuite » de la Phase 3, voir corrections) ; après correction de ce test : passe complète **50/50** (4,5 min) et test corrigé 3/3 isolément |

**Scénarios e2e de la Phase 4 (12 tests) :**
- plusieurs sessions dans un même projet, en mode shell et en mode commande (la commande s'exécute exactement une fois, Ctrl+C revient au shell) ;
- dossier de travail personnalisé ou invalide ;
- renommage persistant après relance ;
- Cmd+N ;
- navigation par Cmd+1 à 9 et par clic sans fuite de saisie d'une session à l'autre ;
- détacher et rattacher ;
- arrêt, `exit` et kill externe donnent tous `process_exited` ;
- suppression refusée tant que la session est active ;
- fermeture complète puis relance, deux fois, avec des statuts identiques ;
- perte avec le serveur : `recovery_required`, aucune relance automatique, puis relance sans et avec la commande ;
- sessions non liées : attacher, adopter, arrêter, sans jamais toucher une session étrangère ;
- codes d'erreur IPC ;
- base relue après fermeture : aucune commande dans le journal d'événements.

## Critère d'acceptation

| Critère | Statut |
|---|---|
| Un projet peut contenir plusieurs sessions indépendantes, avec une navigation fiable et des opérations de cycle de vie cohérentes | ✅ |

## Limites / points ouverts
- **Commande de démarrage stockée en clair dans SQLite.** L'interface avertit de ne pas y mettre de secret.
- **Serveur tmux inactif.** Avec `exit-empty off`, un serveur tmux peut rester actif sur le socket propre à TermHub, même sans session.
- **Saisie anticipée.** La commande est tapée avant l'affichage du prompt : le shell la reçoit en avance (comportement standard des shells), ce qui peut afficher la ligne deux fois.
- **Claude Code et Codex** : sélection désactivée jusqu'à la Phase 5.
- **Restauration du workspace** : la dernière session affichée est mémorisée mais pas restaurée ; ce sera la Phase 8.
- Le raccourci Cmd+K reste « effacer le terminal » (Phase 3), alors que le cahier des charges le réserve à la recherche globale. Arbitrage à faire en Phase 6.
