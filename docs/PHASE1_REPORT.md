# Phase 1 — Fondations de l'application

**Date :** 2026-12-05 · **Statut :** Terminé (validé par l'utilisateur, décisions de schéma confirmées)

## Livré

### Base de données (`packages/database`)
- **Driver : better-sqlite3 13** (N-API : un seul binaire compilé fonctionne sous Node et Electron 45 — vérifié). Drizzle 0.45 n'a pas de driver `node:sqlite`.
- Schéma Drizzle des 7 tables du cahier des charges (§10), migration initiale `drizzle/0000_initial.sql`.
- Décisions de schéma :
  - ids texte (UUID générés par l'app) ; `workspace_state` singleton (`CHECK id = 1`) ;
  - timestamps entiers (epoch ms) ; colonnes JSON en `text` ;
  - `projects.path` **UNIQUE** (un projet par dossier physique) ;
  - `sessions.project_id` **ON DELETE RESTRICT** (jamais de suppression silencieuse de sessions) ;
  - `agent_sessions`, `terminal_views`, `session_events` en **CASCADE** sur la session ;
  - `workspace_state` → projet / session en **SET NULL** ;
  - `CHECK` sur `sessions.status` (5 états du §5.4) et `sessions.agent_type` (`claude-code`, `codex`, `shell`).
- `openDatabase()` : dossier 0700, fichier 0600, WAL, `foreign_keys=ON`, `PRAGMA quick_check` à l'ouverture, migrations transactionnelles. **Un fichier corrompu n'est jamais supprimé ni réécrit** (`DatabaseOpenError`).
- Repositories `preferences` et `workspaceState` (ceux des projets et sessions arrivent en Phases 2 et 4).

### Main Process (`apps/desktop/src/main`)
- Séquence de démarrage explicite : gestion d'erreurs process → verrou d'instance unique → config → privilèges `app://` → ready → CSP / permissions / protocole → **base de données** → services (`AppContext`) → IPC → fenêtre.
- Arrêt ordonné et idempotent (`ShutdownCoordinator`) : détachement des clients PTY (≤ 3 s) → fermeture de la base (≤ 1 s) → quit. Les sessions tmux ne sont jamais tuées.
- Échec d'ouverture de la base : l'application démarre quand même, le statut `error` est affiché, le terminal reste fonctionnel.
- Framework IPC typé (`createIpcRegistrar`) : vérification de l'émetteur → validation Zod → handler → mapping d'erreurs centralisé (aucune stack transmise).
- Handlers séparés par domaine (`ipc/system.ts`, `ipc/terminal.ts`). `system:get-info` expose `appVersion` et l'état de la base.
- Règles de sécurité documentées : [`docs/SECURITY.md`](SECURITY.md).

### Frontend (`apps/desktop/src/renderer`)
- Design system : tokens Tailwind v4 (palette du §8.5 + nuances dérivées), Inter / JetBrains Mono, échelle compacte.
- Composants de base : Button, IconButton, Badge, StatusIndicator, Separator, ScrollArea, Kbd, Panel, EmptyState.
- Layout : Sidebar (logo, navigation, sessions tmux réelles, paramètres), zone principale (barre d'info de session + terminal), barre d'état (moteur tmux, nombre de sessions, base de données, versions).
- Navigation interne par store Zustand (`ui-store`) sans dépendance de routeur : le Workspace reste monté quand il est masqué, le terminal conserve son écran. Raccourci **Cmd+,** (paramètres), Échap pour revenir.
- Vue Settings en lecture seule (application, moteur terminal, base de données).
- Stores séparés : `ui-store`, `system-store`, `terminal-store`.
- Aucune fonctionnalité simulée : les sections sans backend (projets, Git, recherche) ne sont pas affichées.

## Tests

| Suite | Commande | Résultat |
|---|---|---|
| Typecheck | `npm run typecheck` + `npx tsc -p tsconfig.json` | OK |
| Unitaires + intégration | `npm test` | **109/109** (10 fichiers : moteur terminal 13, base 38, main 58) |
| Build | `npm run build` | OK, sans avertissement |
| End-to-end | `npx playwright test` | **11/11** (Phase 0 : 5, Phase 1 : 6), répété 3 fois sans flakiness |

Scénarios e2e Phase 1 : démarrage et cohérence visuelle (couleurs, polices) ; navigation (dont Cmd+, depuis le terminal sans injecter de caractère, client conservé) ; base initialisée (7 tables, migrations, permissions 0600) ; migrations idempotentes avec conservation des données ; **base corrompue** (app démarrée, statut erreur, terminal fonctionnel, fichier intact au bit près) ; isolation du renderer.

## Critères d'acceptation

| Critère | Statut |
|---|---|
| L'application démarre | ✅ |
| La navigation fonctionne | ✅ |
| La base de données est initialisée | ✅ |
| Les migrations fonctionnent | ✅ |
| Le design de base est cohérent | ✅ (captures vérifiées) |
| Le Renderer n'a pas d'accès direct aux API Node.js | ✅ |

## Points à traiter dans les phases suivantes

- **Migrations reconstruisant une table** (Phase 2+) : `PRAGMA foreign_keys=OFF` généré par drizzle-kit est sans effet dans la transaction de migration ; reconstruire `projects` ou `sessions` déclencherait les RESTRICT/CASCADE. Toute migration de ce type doit désactiver les FK hors transaction puis exécuter `PRAGMA foreign_key_check`.
- **Chemins insensibles à la casse (APFS)** : le repository des projets (Phase 2) devra stocker `fs.realpathSync.native(path)` pour que l'unicité de `projects.path` soit effective.
- **Code d'erreur IPC « base indisponible »** à ajouter au contrat quand des canaux liront/écriront la base (Phase 2).
- **Barre d'état tmux par défaut** (verte) visible dans le terminal et `~/.tmux.conf` utilisateur chargé : configuration tmux propre à TermHub à décider en Phase 3.
- **Journalisation** : console uniquement ; fichier de log avec rotation et masquage prévu ultérieurement.
- **Packaging** (Phase 10) : better-sqlite3 à embarquer et décompresser hors asar comme node-pty ; lecture des migrations depuis asar non testée.
- `npm audit` : vulnérabilités modérées dans esbuild (via drizzle-kit) et tar (outillage natif), outils de développement uniquement, non embarqués.
