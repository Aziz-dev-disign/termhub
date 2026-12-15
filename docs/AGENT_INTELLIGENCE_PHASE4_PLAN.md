# Agent Intelligence — Phase 4 : Agent Inspector — plan technique

**Statut :** validé et implémenté ; voir `docs/AGENT_INTELLIGENCE_PHASE4_REPORT.md`.
**Branche :** `agent-intel-phase4-inspector`, créée depuis `main` @ `f0de576` (PR #25 fusionnée).
**Références :** `TERMHUB_AGENT_INTELLIGENCE.md` §7 et « Phase 4 » ; `AGENT_INTELLIGENCE_AUDIT.md` (§2, §3, T9).

## 0. Objectif et critère majeur

Une vue détaillée **par session** qui agrège ce que TermHub sait déjà, sans prétendre savoir plus que ce que les sources fournissent.

**Critère majeur de la spécification :** aucune supposition présentée comme certitude.

Conséquences :
- chaque donnée est un **champ** avec un état (`available`, `unknown`, `unsupported`, `unavailable`, `error`), sa source et son heure de lecture (`checkedAt`) ;
- les valeurs observées sont décrites comme des observations (« le processus au premier plan du pane est `node` »), jamais comme des conclusions (« l'agent travaille ») ;
- **lecture seule** : l'Inspector n'envoie aucune touche, ne tue aucune session ni aucun processus et ne modifie rien. L'ouvrir ou l'actualiser n'a aucun effet de bord.

## 1. Ce qui existe déjà (audit, 2026-12-15)

| Donnée | Source existante | Manque |
|---|---|---|
| Enregistrement de session (id, nom, agent, répertoire, tmux, statut, commande de démarrage, dates) | `sessions.list` (`TermHubSession`) | Pas de canal « une session ». |
| Identifiant de conversation externe | `TermHubSession.externalSessionId` | Sensible : voir D5. |
| Processus tmux : pid, commande courante, dernière activité, pane mort, clients attachés, taille | `terminal.getSessionInfo` (`TmuxSessionDetails`), affiché dans `SessionInfoBar` | À agréger avec le reste. |
| Agent : statut, version, chemin | `agents.list` (détection Phase 5, cache) | Version **actuellement installée**, pas celle utilisée au lancement (rien n'est persisté). |
| Git : branche, propre ou modifié, compteurs, synchronisation | `git.status({ sessionId })` (cache 1,5 s) | Aucun, réutilisable tel quel. |
| Usage du contexte Claude | `agents.claudeUsage({ sessionId })` | Claude seulement ; rien pour Codex. |
| Historique d'événements (créée, arrêtée, perdue, redémarrée, erreur) | table `session_events` | Non exposé en IPC. Les charges utiles ne doivent pas l'être. |
| Skills accessibles, commandes documentées | Phases 2 et 3 | À relier, pas à recopier. |

Vocabulaire réel des statuts en base : `running` (un client est attaché, ce n'est **pas** « l'agent travaille »), `detached`, `process_exited`, `recovery_required`, `error`. La spécification parle de « active / terminée / interrompue » : l'interface traduira ces cinq statuts, sans en inventer d'autres.

## 2. Contrat proposé

```ts
type Field<T> =
  | { state: 'available'; value: T; checkedAt: number; source: string }
  | { state: 'unknown' | 'unsupported' | 'unavailable' | 'error'; reason: FieldReason; checkedAt: number };

interface InspectorSnapshot {
  sessionId: string;              // identifiant TermHub (identité n° 1)
  checkedAt: number;
  session: SessionFacts;          // base de données : toujours disponible si la session existe
  tmux: TmuxFacts;                // identité n° 2 + état observable du processus
  agent: AgentFacts;              // identité n° 3 (agent) + version installée
  git: GitFacts;
  usage: UsageFacts;
  skills: LinkFacts;              // lien et compteurs depuis le cache déjà chargé, jamais un scan forcé
  commands: LinkFacts;            // lien vers le catalogue de l'agent
  history: Field<SessionEventSummary[]>;   // type + heure, sans charge utile
  notices: InspectorNotice[];     // limites explicites : « version installée ≠ version au lancement »…
}
```

- Requête : `inspector:snapshot { sessionId: uuid }`, stricte. Aucun chemin, aucune commande, aucun nom tmux en entrée : Main retrouve tout depuis l'identifiant.
- **Une seule voie d'IPC, en lecture.** Pas d'événement dédié : le Renderer réinterroge (voir D7).
- Chaque sous-objet est un ensemble de `Field<…>`. Un échec d'une source n'invalide pas les autres : une erreur git laisse le reste lisible.
- `source` nomme l'origine (`database`, `tmux`, `agent-detection`, `git`, `claude-transcript`).
- `reason` est un code fermé (`no-session`, `tmux-down`, `agent-missing`, `not-a-repository`, `not-claude-code`, `no-external-session`, `not-found`, `timeout`, `internal`…), traduit côté Renderer. Pas de texte brut venu d'une source externe.

## 3. Ce que chaque champ peut affirmer

| Champ | Affirmation permise | Interdit |
|---|---|---|
| Statut TermHub | Le statut enregistré, avec la date de dernière mise à jour. | « L'agent tourne » à partir de `running`. |
| Processus au premier plan | `pane_current_command` et pid, comme **observation tmux** à l'instant `checkedAt`. | Conclure que c'est l'agent (un `node` peut être n'importe quoi). On affiche seulement « cohérent / non cohérent avec l'agent attendu » quand le nom connu correspond, sinon « non déterminé ». |
| Dernière activité | `session_activity` de tmux : dernière activité du terminal (sortie ou saisie). | « Dernière réponse de l'agent ». |
| Agent | Statut de détection, chemin et version **actuellement installés**. | « Version utilisée dans cette session » : elle n'est pas enregistrée (D4). |
| Conversation externe | Présente ou absente ; si présente, identifiant tronqué (D5). | Deviner un identifiant, ou en afficher un pour Codex sans l'avoir reçu. |
| Git | Branche, propre ou modifié, compteurs, synchronisation, date de lecture. | Attribuer des changements à l'agent. |
| Usage Claude | Jetons du dernier tour lu dans la transcription, et fenêtre de contexte (200 000, constante). | Toute valeur pour Codex : `unsupported`. |
| Historique | Types d'événements et heures. | Charges utiles, sorties de terminal. |

## 4. Arbitrages à valider

- **D1. Placement.** Un **panneau latéral contextuel dans le Workspace**, ouvert depuis `SessionInfoBar` (bouton « Inspecter »), plus une entrée de palette « Inspecter la session active ». Il ne remplace pas le terminal et se ferme avec Échap. *Recommandé.* Alternative : une vue plein écran « Agents › Sessions », plus lourde et redondante avec le terminal.

- **D2. Accès depuis les autres vues.** Depuis Agents et Changes, des liens ramènent à la session dans le Workspace puis ouvrent le panneau. Pas de liste de sessions dans la vue Agents en V1 (pas de « Agent Activity » : la spécification ne la décrit pas). *Recommandé.*

- **D3. Source Git.** `git.status({ sessionId })` existant, sans la liste de fichiers ; le lien « Voir les changements » sélectionne le projet puis ouvre Changes. Pas de `changes.list` : il enregistre des scans.

- **D4. Version de l'agent au lancement.** Ne pas persister en V1 : on affiche la version **installée maintenant**, avec une note « peut différer de celle utilisée au lancement ». Alternative : écrire la version dans `agent_sessions.metadata` au lancement. Utile, mais cela touche le chemin de création des sessions et ne concernerait que les futures sessions. *Recommandé : report.*

- **D5. Identifiant de conversation et commande de démarrage.** Considérés sensibles. Identifiant : présence et fin de l'identifiant seulement (8 derniers caractères) ; pas de bouton de copie. Commande de démarrage : mode seulement (`shell` ou `commande personnalisée`), **jamais le texte**, qui peut contenir des secrets.

- **D6. Historique.** Les 20 derniers événements, type et heure, sans charge utile. Ajout d'une lecture au dépôt de données existant, sans migration.

- **D7. Fraîcheur et rafraîchissement.** Lecture à l'ouverture, toutes les 10 s tant que le panneau est visible (comme le statut Git), et à chaque `sessions:changed`. Un champ plus vieux que 2 intervalles est marqué « obsolète ». Un bouton « Actualiser » force la lecture. Aucune de ces lectures n'envoie de touche ni ne tue de processus ; la détection d'agent n'est pas relancée sauf par « Actualiser » (comme dans Settings › Agents).

- **D8. Skills et commandes.** Le panneau montre le nombre de skills **déjà indexés** pour le projet (cache de la Phase 2, jamais un scan forcé) et des liens vers Skills et Commandes, filtrés sur l'agent de la session. Si rien n'est chargé : « non lu », avec le bouton pour l'ouvrir.

- **D9. Sessions sans agent (shell) ou non détectées.** Le panneau reste utile : session, tmux, répertoire, Git, historique. Les champs agent passent en `unsupported` (shell) ou `unavailable` (agent absent), avec la raison.

- **D10. Sessions terminées ou non récupérables.** Statuts `process_exited`, `recovery_required`, `error` : tmux est `unavailable` (« la session tmux n'existe plus »), Git et historique restent lisibles. Pas de bouton de reprise dans l'Inspector : Stop et Restart restent dans `SessionInfoBar`, qui les confirme déjà.

## 5. Sécurité

- **Aucune écriture** : pas de `send-keys`, pas de kill, pas de modification de base de données ni de fichier. Test e2e : l'état tmux, la base et les fichiers sont identiques avant et après plusieurs ouvertures et actualisations.
- **Aucune donnée sensible renvoyée** : pas d'environnement, pas de texte d'aide brut, pas de contenu de transcription (seulement un nombre de jetons), pas de sortie de terminal, pas de charge utile d'événement, pas de chemin de transcription.
- **IPC** : un seul canal, schéma strict `{ sessionId }`. Un test vérifie qu'aucun canal `inspector:*` autre que `snapshot` n'existe et que le preload n'expose que `snapshot`.
- **Journaux** : identifiant de session, durées et états seulement. Jamais d'identifiant de conversation, de commande ni de chemin.
- **Concurrence** : une session supprimée entre deux lectures donne `session-not-found`, jamais une exception non gérée. Une source lente a un délai maximal et n'empêche pas les autres.

## 6. Découpage et agents

- **T0 (moi)** : contrats `shared/inspector.ts`, canal, preload, schéma, test de contrat.
- **T1, Main** (`inspector-service.ts`, IPC, lecture des événements dans le dépôt, câblage, tests) : agrège les services existants en parallèle avec délai par source.
- **T2, Renderer** (panneau, store, bouton dans `SessionInfoBar`, palette, liens, en/fr, tests) : après T0.
- **Moi** : intégration, e2e (vraies sessions tmux et faux agents), captures, rapport.

T1 et T2 tournent en parallèle sur le contrat figé.

## 7. Tests prévus

- **Unitaires Main** :
  - chaque source en succès, en échec et en délai dépassé, sans que les autres soient affectées ;
  - session inconnue ;
  - les cinq statuts ;
  - agent absent, shell, Codex (usage `unsupported`) ;
  - dépôt non Git ;
  - événements sans charge utile ;
  - aucune donnée sensible dans la sortie.
- **IPC** : schéma strict, un seul canal, preload minimal.
- **Renderer** : état de chaque champ, marquage « obsolète », rafraîchissement, libellés qui ne prétendent rien.
- **E2E**, avec de vraies sessions tmux et de faux agents :
  - session active, arrêtée, perdue (tmux tué hors de TermHub) et `recovery_required` ;
  - agent non détecté ;
  - session sans Git ;
  - données partielles quand une source échoue ;
  - donnée devenue obsolète ;
  - **non-modification** : tmux, base de données et fichiers inchangés ;
  - aucune touche envoyée au terminal ;
  - français.
- **Suites complètes** : typecheck, `npm test`, build, Playwright complet.

## 8. Risques

- **Sur-interprétation** : le risque principal. La mitigation est de n'afficher que des observations datées, avec un test qui vérifie qu'aucun libellé ne contient « l'agent travaille / répond / est en cours ».
- **Surcharge** : l'ouverture déclenche plusieurs lectures (tmux, Git, transcription). Elles sont en parallèle, avec délai maximal, cache et un seul rafraîchissement actif à la fois.
- **Redondance avec `SessionInfoBar`** : le panneau ne répète pas les boutons Stop et Restart, ni la sortie du terminal.
