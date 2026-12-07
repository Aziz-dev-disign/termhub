# Matrice de tests — TermHub (Phase 9)

Correspondance entre les exigences de tests (`IMPLEMENTATION_PLAN.md` §12 « Tests » et `CLAUDE.md` §12) et les tests
existants. Chaque référence `fichier:ligne — nom` a été vérifiée par grep sur la branche `phase-9-security`
(2026-12-07). Ce document ne dit pas que les tests passent : il dit où ils sont.

Légende : **Couvert** · **Partiel** (couverture réelle mais incomplète, voir note) · **Lacune** (aucun test) ·
**N/A** · **Phase 9 (en cours)** = tests ajoutés en parallèle par l'agent RÉSILIENCE (fichier
`tests/e2e/phase9-resilience.spec.ts` et `apps/desktop/src/main/lifecycle/renderer-recovery.ts` + test unitaire),
non encore présents au moment de la rédaction : leurs noms ne sont pas listés ici.

Abréviations de chemins : `main/` = `apps/desktop/src/main/`, `renderer/` = `apps/desktop/src/renderer/src/`,
`e2e/` = `tests/e2e/`, `pkg/` = `packages/`.

## 1. Plan §12 — Unitaires

| Exigence | Statut | Tests (fichier:ligne — nom) |
| --- | --- | --- |
| Services | Couvert | `main/services/session-service.test.ts` (create, transitions, adopt, stop/restart/delete, DB indisponible) ; `main/services/project-service.test.ts` ; `main/services/agent-service.test.ts` ; `main/services/git-service.test.ts` ; `main/services/workspace-service.test.ts` ; `main/services/terminal-service.test.ts` ; `main/services/database-service.test.ts` ; `main/services/database-recovery.test.ts` ; `main/services/flow-controller.test.ts` ; `main/services/data-batcher.test.ts` ; `main/services/project-paths.test.ts` ; `main/services/tmux-config-file.test.ts` ; `main/lifecycle/shutdown-coordinator.test.ts` |
| Repositories | Couvert | `pkg/database/test/projects.test.ts`, `sessions-repository.test.ts`, `sessions.test.ts`, `agent-sessions.test.ts`, `repositories.test.ts` (preferences, workspaceState, `transaction()`), `constraints.test.ts`, `unreadable-records.test.ts`, `partial-corruption.test.ts` |
| Adaptateurs | Couvert | `pkg/agents/test/claude-code.test.ts` (detect/commands avec exécutables factices), `pkg/agents/test/codex.test.ts`, `pkg/agents/test/registry.test.ts`, `pkg/agents/test/environment.test.ts`, `pkg/agents/test/quote.test.ts` ; Git : `pkg/git/test/locate-client.test.ts`, `pkg/git/test/porcelain.test.ts` |
| Validation | Couvert (voir lacune S2) | Contrats Zod : `tests/unit/workspace-layout.test.ts:46`, `tests/unit/git-contract.test.ts:6`, `tests/unit/restore-contract.test.ts:4,15` ; IPC : `main/ipc/ipc-helper.test.ts:90 — returns VALIDATION_ERROR without echoing the input`, `main/ipc/sessions.test.ts:50` (it.each `sessions:* validation`), `main/ipc/terminal.test.ts:44` (kill-session sans `confirm: true`), `:130` (ack invalides) ; config : `main/config.test.ts:15,19,39` (socket, URL renderer) ; commandes : `pkg/agents/test/quote.test.ts:49 — rejects control characters` ; `pkg/terminal-engine/test/phase4.test.ts:93 — rejects control characters, empty and oversized text, unknown and unmanaged sessions` |
| États de session | Couvert | `main/services/session-service.test.ts:238` (describe `status transitions` : attach→running, detach→detached, exit→process_exited, perte serveur→recovery_required, idempotence `:325`) ; `tests/unit/workspace-tree.test.ts:271 — derives data-pane-state`, `:289 — never re-attaches automatically after a detach, an exit or a failure…` ; `renderer/lib/recovery.test.ts:38 — keeps only recovery_required sessions…` |

## 2. Plan §12 — Intégration

| Exigence | Statut | Tests |
| --- | --- | --- |
| SQLite | Couvert | Vrais fichiers better-sqlite3 : `pkg/database/test/open.test.ts:56 — creates the parent directory (0700) and the database file (0600)`, `:69 — configures WAL…`, `:110 — is idempotent…`, `:150 — a failing migration throws DatabaseMigrationError…`, `:192/:204 — … leaves it byte-identical` ; `pkg/database/test/migration-0001.test.ts:53` ; `main/services/database-service.test.ts:35,139,155` ; e2e `e2e/phase1-foundations.spec.ts:343,380,408` |
| tmux | Couvert | Vrai tmux, socket unique : `pkg/terminal-engine/test/engine.test.ts` (`session lifecycle` `:79`, `interactive PTY clients` `:177`), `pkg/terminal-engine/test/phase3.test.ts` (config `:138`, scrollback sans perte `:246`, entrées/signaux `:442`, flow control `:526`, fuites `:591`), `pkg/terminal-engine/test/phase4.test.ts`, `pkg/terminal-engine/test/control-protocol.test.ts:24` ; services sur vrai tmux : `main/services/session-service.test.ts` |
| node-pty | **N/A** | node-pty retiré (décision utilisateur, Phase 3–4). Remplacé par les tests d'intégration des clients tmux en mode contrôle ci-dessus (`engine.test.ts`, `phase3.test.ts`, `phase4.test.ts`) |
| Agents CLI | Couvert | Exécutables factices : `pkg/agents/test/claude-code.test.ts:67`, `codex.test.ts:83` ; détection réelle (seulement `--version`/`--help`) : `claude-code.test.ts:244`, `codex.test.ts:206`, `registry.test.ts:113`, `environment.test.ts:163` ; service + vrai tmux : `main/services/session-service.agents.test.ts:496 — agent sessions (REAL @termhub/agents registry, fake executables)` |
| IPC | Couvert | Handlers + validation + émetteur : `main/ipc/ipc-helper.test.ts` (`:65 — rejects untrusted senders…`, `:124 — maps unknown errors to INTERNAL_ERROR without message or stack`), `main/ipc/{agents,git,projects,records,sessions,system,terminal,workspace}.test.ts`, `main/ipc/error-mapping.test.ts` ; preload : `apps/desktop/src/preload/index.test.ts` ; bout en bout : `e2e/phase0-terminal.spec.ts:143 — renderer is sandboxed: no Node, minimal window.termhub API`, `e2e/phase4-session-manager.spec.ts:1044 — IPC validation: confirm required, control characters, bad ids, unknown ids, linked adopt`, `e2e/phase2-projects.spec.ts:791` |
| Git (complément) | Couvert | `pkg/git/test/status.integration.test.ts` (vrais dépôts, `:220 — status never writes .git…`, `:269 — timeout kills the process group…`) |

## 3. Plan §12 — End-to-end (Electron réel + tmux réel)

| Exigence | Statut | Tests (`e2e/`) |
| --- | --- | --- |
| Création projet | Couvert | `phase2-projects.spec.ts:161 — create projects via the UI…`, `:283 — invalid paths are refused…`, `:239`, `:262` |
| Création session | Couvert | `phase4-session-manager.spec.ts:242 — several independent sessions in one project…`, `:359 — working directory…` |
| Lancement agent | Couvert | `phase5-agent-manager.spec.ts:417 — real Claude: new session…` (ignoré si Claude absent), `:354` (vrai Codex, ignoré si absent), `:507 — FAKE codex…`, `:573 — FAKE claude…` |
| Navigation | Couvert | `phase1-foundations.spec.ts:290`, `phase4-session-manager.spec.ts:490 — Cmd+1..9 and clicks…`, `phase6-workspace.spec.ts:681 — Cmd+K palette…`, `:870` (sidebar) |
| Split view | Couvert | `phase6-workspace.spec.ts:390 — split view: up to 4 panes…`, `:468 — one session per pane…` |
| Fermeture | Couvert | `phase6-workspace.spec.ts:251 — close pane / close tab … only detach`, `phase3-terminal-engine.spec.ts:314 — Scenario B — full quit…`, `phase0-terminal.spec.ts:272 — founding test…` |
| Restauration | Couvert | `phase6-workspace.spec.ts:515 — layout persistence…`, `:602`, `phase8-restore.spec.ts:273 — simulated reboot…`, `:1000 — founding test…`, `:1044 — reconciliation is idempotent over 3 relaunches…` |
| Git | Couvert | `phase7-git.spec.ts:172,278,357,407,474,507,548 (read-only),610,647` |

## 4. Plan §12 — Résilience

| Exigence | Statut | Tests existants / note |
| --- | --- | --- |
| Crash Renderer | Couvert | `main/lifecycle/renderer-recovery.test.ts` (15 tests : fenêtre glissante 3 plantages / 60 s, rechargement, dialogue Reload/Quit, arrêt en cours) ; `phase9-resilience.spec.ts:305 — renderer crash: the window reloads and re-attaches…`, `:333 — 3 renderer crashes… Reload…`, `:358 — 3 renderer crashes, "Quit"…`. Aucun rapport de plantage écrit sur disque (vérifié : dossier `Crashpad` vide). |
| Crash Main | Couvert | `phase3-terminal-engine.spec.ts:347` (SIGTERM) ; `phase9-resilience.spec.ts:409 — main process SIGKILL: tmux sessions and processes survive; relaunch opens the DB…` (WAL présent, aucun doublon). |
| tmux indisponible | Couvert | Unitaires : `session-service.test.ts:308`, `ipc/error-mapping.test.ts`, `ipc/terminal.test.ts`, `pkg/terminal-engine/test/tmux-cli.test.ts` (crochet `TERMHUB_TMUX_PATH`) ; e2e `phase9-security.spec.ts:295 — tmux unavailable: the app starts, says so clearly…`. |
| Processus terminé | Couvert | `phase3-terminal-engine.spec.ts:893 — shell exit…`, `phase4-session-manager.spec.ts:616 — stop (confirmed), shell exit and external kill…`, `phase6-workspace.spec.ts:833 — external kill of an attached session…`, `phase5-agent-manager.spec.ts:883 — FAKE codex exiting with an error…` ; unitaires `session-service.test.ts:256,267`, `pkg/terminal-engine/test/phase3.test.ts:496` |
| Agent absent | Couvert | `phase5-agent-manager.spec.ts:624 — validation: … real Codex missing -> AGENT_UNAVAILABLE, nothing created`, `phase8-restore.spec.ts:576 — agent uninstalled after the reboot…` ; unitaires `session-service.agents.test.ts:339,545,575`, `pkg/agents/test/claude-code.test.ts:78`, `codex.test.ts:94` |
| Dossier inaccessible | Couvert | Projets : `phase2-projects.spec.ts:546`, `:494` ; sessions : `phase4-session-manager.spec.ts:359`, `phase8-restore.spec.ts:394` ; `chmod 000` du dossier de travail et du projet : `phase9-resilience.spec.ts:474 — inaccessible working directory (chmod 000)…`. |
| Sorties terminal volumineuses | Couvert | `phase3-terminal-engine.spec.ts:771` (≈ 4,5 Mo) ; `phase9-resilience.spec.ts:523 — 50 MB output burst: another pane stays responsive, scrollback and memory bounded…` (autre volet 97–152 ms, historique borné sans perte, mémoire revenue au niveau initial) ; unitaires flow-controller / terminal-service. |

## 5. CLAUDE.md §12

| Exigence | Statut | Références |
| --- | --- | --- |
| Unitaires services, adaptateurs, règles métier | Couvert | §1 |
| Repositories et migrations SQLite | Couvert | §1, §2 SQLite |
| IPC et validation des entrées | Couvert (voir S2) | §2 IPC |
| Intégration réelle tmux (mode contrôle) | Couvert | §2 tmux |
| Multi-sessions | Couvert | `phase3-terminal-engine.spec.ts:385 — Scenario C — three independent sessions…`, `engine.test.ts:257 — runs three independent sessions`, `phase4-session-manager.spec.ts:242` |
| Détachement / rattachement | Couvert | `phase0-terminal.spec.ts:241`, `phase3-terminal-engine.spec.ts:282 — Scenario A`, `:949 — no leaks: 15 attach/detach cycles…`, `phase4-session-manager.spec.ts:565`, `engine.test.ts:196`, `phase3.test.ts:591` |
| Fermeture complète avec tmux actif | Couvert | `phase0-terminal.spec.ts:272`, `phase3-terminal-engine.spec.ts:314`, `phase4-session-manager.spec.ts:759`, `phase8-restore.spec.ts:1000` |
| Réconciliation après redémarrage | Couvert | `phase8-restore.spec.ts:273,503,1044`, `phase4-session-manager.spec.ts:857`, `phase5-agent-manager.spec.ts:731`, `session-service.test.ts:277,298,325` |
| Agent absent ou interrompu | Couvert | §4 « Agent absent » + `phase5-agent-manager.spec.ts:731 — FAKE agents interrupted…`, `session-service.agents.test.ts:470` |
| Sorties terminal volumineuses | Couvert | §4 |
| UI et end-to-end | Couvert | §3 ; utilitaires renderer `renderer/lib/*.test.ts` |
| **Test fondateur** (sessions multiples, quitter, tmux vivant, relancer, rattacher) | Couvert | `phase0-terminal.spec.ts:272 — founding test…`, `phase8-restore.spec.ts:1000 — founding test: quit -> tmux processes keep running -> relaunch…` |

## 6. Lacunes complémentaires (sécurité, hors listes ci-dessus)

| Id | Sujet | Constat |
| --- | --- | --- |
| S1 | Durcissement Electron | Couvert (Phase 9) : `main/security/hardening.test.ts`, `app-protocol.test.ts`, `sender.test.ts` ; e2e `phase9-security.spec.ts:92 — app:// responses carry the production CSP; path traversal…`, `:148 — navigation, window.open and target=_blank links are blocked…`. |
| S2 | Limites de charge IPC | Couvert (Phase 9) : `tests/unit/ipc-strict-contract.test.ts`, `main/ipc/ipc-helper.test.ts` (profondeur / taille), e2e `phase9-security.spec.ts:194 — IPC: foreign sender rejected, destructive/oversized/nested/extra-key payloads refused`. |
| S3 | Démarrage | Partiel : `main/lifecycle/startup.ts` et `main/window.ts` restent couverts par les e2e seulement ; leurs éléments testables sont extraits et testés unitairement (`renderer-recovery.ts`, `process-errors`, `logger`). |

## 7. Garanties d'isolation des tests

| Ressource | Garantie | Où |
| --- | --- | --- |
| Socket tmux | Socket unique `termhub_e2e_<pid>_<time>_<rand>` passé via `TERMHUB_TMUX_SOCKET` ; le helper refuse `termhub` et `default` ; commandes tmux en argv (`execFile`, jamais de shell), toujours `-L <socket>` ; `kill-server` uniquement sur le socket de test. Unitaires : socket unique par test. | `tests/helpers/tmux.ts:23,45,52` ; `main/config.ts:23-26` ; `pkg/terminal-engine/test/engine.test.ts:29` ; `main/services/session-service.test.ts:3-4` |
| userData Electron | `--user-data-dir` temporaire (`mkdtemp`) ; par test pour les phases 1–8, partagé au sein d'un fichier en phase 0 (`DEFAULT_USER_DATA_DIR`, unique par processus worker). Bases ouvertes en lecture seule après sortie de l'app. | `tests/helpers/app.ts:16,45,50` ; `tests/helpers/sessions.ts:293` |
| Agents | Claude réel : `CLAUDE_CONFIG_DIR` temporaire + auto-update/télémétrie désactivés, seulement lancé puis Ctrl+C, aucun prompt envoyé ; Codex réel : `CODEX_HOME` isolé ; sinon agents FACTICES via `TERMHUB_AGENT_EXTRA_PATH`, repli Codex désactivé (`TERMHUB_AGENT_DISABLE_FALLBACK=1`, aussi dans `vitest.config.ts`). | `tests/helpers/agents.ts:236-242` ; `vitest.config.ts` |
| Git | Dépôts temporaires ; `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, auteur fixe, pas de hooks/signature ; binaire injectable via `TERMHUB_GIT_PATH` (wrapper qui journalise l'argv pour prouver la lecture seule). | `tests/helpers/git.ts:8-9,41-42,270` ; `pkg/git/test/status.integration.test.ts:6` |
| Dossiers projets | Racine temporaire par exécution ; permissions `chmod` restaurées en `afterEach`/`afterAll`. | `tests/helpers/projects.ts:45` ; `e2e/phase2-projects.spec.ts:65,93` |
| Exécution | Playwright `workers: 3` depuis la Phase 9 (fichiers en parallèle, tests d'un même fichier en série ; 3 passes complètes vertes en parallèle), `retries: 0` ; Vitest `fileParallelism: false`. Pas de port fixe (renderer servi par `app://`). | `playwright.config.ts` ; `vitest.config.ts` |

Points d'attention pour l'essai `workers: 3` (décision 2) : les tests « réels » Claude/Codex utilisent le binaire
installé (configuration isolée, mais même exécutable) ; les fichiers e2e de phase 0 partagent un userData par worker ;
aucun test existant ne dépend d'un état global identifié, à confirmer par 3 passes parallèles.

## 8. Synthèse (fin de Phase 9)

- Éléments évalués : 36 (25 du plan §12 + 11 de CLAUDE.md §12 hors test fondateur, compté à part et couvert).
- **N/A** : 1 (node-pty, remplacé par les tests d'intégration tmux en mode contrôle).
- **Couverts** : 35.
- **Partiels / lacunes** : 0.
- Sécurité complémentaire : S1 et S2 couverts ; S3 partiel (démarrage et fenêtre couverts en e2e, modules extraits testés unitairement).
