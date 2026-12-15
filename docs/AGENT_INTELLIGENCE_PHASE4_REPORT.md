# Agent Intelligence — Phase 4 : Agent Inspector — rapport

**Branche :** `agent-intel-phase4-inspector` (depuis `main` @ `f0de576`). Pas de PR ouverte.
**Références :** `docs/AGENT_INTELLIGENCE_PHASE4_PLAN.md`, `TERMHUB_AGENT_INTELLIGENCE.md` §7.

## Livré
Un **panneau Inspector** dans le Workspace (colonne de 340 px, fermable par Échap depuis le panneau ou par le bouton), ouvert depuis le bouton « Inspect » de la barre de session ou par l'action de palette « Inspect active session » (sans raccourci). Il agrège, pour la session active :
- **Session** : nom, agent, statut enregistré, dossier, mode de démarrage, dates, fin de l'identifiant de conversation, nom tmux.
- **Process / tmux** : présence de la session, pane (commande au premier plan, pid, terminé ou non), dernière activité du terminal, clients attachés, taille.
- **Agent** : CLI installé *maintenant* (statut, version, chemin).
- **Git** : branche, propre ou modifié, compteurs.
- **Usage** : jetons du dernier tour (Claude seulement) ; limite de contexte toujours « non vérifiée ».
- **Historique** : 20 derniers événements (type et heure).
- **Vues liées** : Changes, Skills (compte seulement s'il est déjà chargé), Commandes. Navigation uniquement.

## Ajustements de la validation, appliqués
1. **tmux observé, jamais déduit du statut TermHub.** « tmux non interrogeable » (`tmux-unavailable`) ≠ « tmux n'a pas cette session » (`session-missing`) ≠ « pane conservé, processus terminé » (`exited`). Test e2e : une session tuée hors de TermHub est lue « no such session ».
2. **Chaque champ** porte état, source et `checkedAt`, y compris en erreur, indisponible ou non pris en charge (type et test de contrat).
3. **Aucune qualification de cohérence** avec l'agent attendu ; test de mots interdits (en/fr) et e2e sur le texte rendu.
4. **Limite de contexte** : jamais 200 000 ni pourcentage ; `unknown` / `limit-not-verified`.
5. **Concurrence** : lecture partagée par (session, refresh) côté Main ; côté Renderer, numéro de séquence par session, réponse ignorée si ce n'est plus la dernière demande ou si la session affichée a changé, tick ignoré pendant une requête, dernier état conservé et marqué obsolète après un échec.
6. **Confidentialité** : 8 derniers caractères de l'identifiant, sans bouton de copie ; identifiant complet absent du snapshot, des logs et du texte du panneau (tests Main et e2e). Texte de la commande de démarrage jamais exposé.

## Architecture
- `packages/shared/src/inspector.ts` : contrat (Field, faits par source, requête stricte `{ sessionId, refresh? }`), un seul canal `inspector:snapshot`, aucun événement.
- Main : `InspectorService` (six sources en parallèle, délai de 5 s chacune, un échec ne dégrade que son groupe) et le handler IPC. Réutilise `TerminalService.getSessionInfo`, `AgentService.list`, `GitService.status`, `ClaudeUsageService.status` et `db.sessions.listEvents`. Aucune migration, aucune écriture.
- Renderer : `inspector-store`, `inspector-display`, `InspectorPanel`, libellés en/fr.

## Tests
| Commande | Résultat |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | 157 fichiers, 2074/2074 |
| `npm run build` | exit 0 |
| `npx playwright test` (complet) | 180 passés, 1 échec attendu : le catalogue TermHub de Phase 3 comptait 14 actions, il en a 15 avec `inspect-session` ; attendu corrigé, `commands-explorer.spec.ts` relancé seul : tous passent |
| `inspector.spec.ts` ×2 | 14/14 |

Couverture : Main (service 50 tests, IPC 32 : sources indépendantes, délais, cinq statuts avec vraie sémantique tmux, absence de toute méthode mutante, absence de fuite), Renderer (store avec promesses différées : réponses dans le désordre, changement de session, fermeture ; affichage, i18n, mots interdits), E2E avec vraies sessions tmux et faux agents (shell hors Git, Claude, session tmux tuée dehors, pane terminé, non-modification, liens, palette, français).

**Non-modification vérifiée en e2e** : contenu du pane tmux, sessions tmux, clients, fichiers du projet, lancements des faux agents et enregistrement de session identiques avant et après ouvertures, 4 actualisations et fermeture.

## Limites et décisions
- La version de l'agent **utilisée au lancement** n'est pas enregistrée : on affiche la version installée maintenant, avec une note (D4, report).
- Libellé « Directory » / « Dossier » plutôt que « Working directory », pour passer le test de mots interdits.
- L'état « agent absent » est couvert en tests unitaires Main (pas en e2e : le CLI réel de la machine pourrait être détecté).
- Le panneau lui-même n'a pas de test de composant (pas de jsdom dans le dépôt) : store, affichage et i18n sont testés en unitaire, le panneau en e2e.
- Un test de `terminal-engine` est sensible à la charge machine (non lié).

## Captures
`docs/assets/agent-intel-phase4/` : Claude (haut et bas du panneau), tmux absent, français.
