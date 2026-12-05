# TermHub

TermHub est une application desktop macOS destinée aux développeurs qui utilisent plusieurs outils en ligne de commande : Claude Code, OpenAI Codex CLI et les terminaux classiques.

Elle organise des **projets** (dossiers réels) et des **sessions de terminal persistantes** dans une interface unique. Les sessions reposent sur tmux : fermer la fenêtre ou quitter TermHub ne tue pas les processus, qui restent rattachables à la réouverture.

TermHub n'est ni un chatbot ni un IDE : son rôle est de piloter des environnements de travail en terminal.

> **État d'avancement :** Phases 0 et 1 terminées, Phase 2 (gestion des projets) en validation. L'application permet de créer des sessions tmux persistantes, de s'y attacher dans un terminal xterm.js, de s'en détacher et de s'y rattacher, y compris après une fermeture complète de l'application. Elle permet aussi d'organiser ses projets (dossiers réels) : création via le sélecteur macOS, nom, couleur, icône, favoris, recherche, détection des dossiers devenus indisponibles et suppression sans jamais toucher au dossier sur disque. Les sessions liées aux projets et les agents arrivent dans les phases suivantes — voir [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

## Prérequis

| Outil | Version | Installation |
|---|---|---|
| macOS | Apple Silicon prioritaire | — |
| Node.js | ≥ 22.12 (testé avec 24.22) | [nodejs.org](https://nodejs.org) ou nvm |
| npm | ≥ 11 | fourni avec Node |
| tmux | ≥ 3 (testé avec 3.8) | `brew install tmux` |
| Xcode Command Line Tools | — | `xcode-select --install` |

tmux est recherché dans `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, puis dans le `PATH`.

## Installation

```bash
npm install
```

- npm 11 bloque les scripts d'installation par défaut : `node-pty` et `better-sqlite3` sont explicitement autorisés via `allowScripts` dans `package.json` (better-sqlite3 est compilé localement, d'où le besoin des Xcode Command Line Tools).
- Le `postinstall` (`scripts/fix-node-pty-permissions.mjs`) rétablit le bit exécutable de `spawn-helper` de node-pty, que npm supprime parfois (sinon : erreur `posix_spawnp failed`).
- node-pty et better-sqlite3 utilisent N-API : un même binaire fonctionne sous Node (tests) et sous Electron, aucun rebuild spécifique n'est nécessaire. En cas de besoin : `npm run rebuild:native`.
- Le binaire Electron est téléchargé automatiquement au premier lancement.

## Commandes

| Commande | Description |
|---|---|
| `npm run dev` | Lance l'application en mode développement (Vite + HMR) |
| `npm run build` | Typecheck puis build de production (`apps/desktop/out/`) |
| `npm start` | Prévisualise le build de production |
| `npm run typecheck` | Vérification TypeScript stricte de tous les workspaces |
| `npm test` | Tests Vitest (dont les tests d'intégration réels tmux / node-pty) |
| `npm run test:e2e` | Build puis tests end-to-end Playwright sur l'application Electron |

Détails des tests et de leur isolation : [`tests/README.md`](tests/README.md).

### Variables d'environnement

| Variable | Rôle |
|---|---|
| `TERMHUB_TMUX_SOCKET` | Remplace le socket tmux dédié (`termhub` par défaut). Format `[A-Za-z0-9_-]{1,64}`. Utilisé par les tests pour ne jamais toucher les vraies sessions. |

L'option Electron `--user-data-dir=<dossier>` permet d'isoler les données de l'application (base SQLite, verrou d'instance unique).

## Raccourcis clavier

| Raccourci | Action |
|---|---|
| Cmd + Shift + N | Nouveau projet |
| Cmd + , | Paramètres |
| Échap | Fermer les paramètres / effacer la recherche |

## Architecture

Monorepo npm workspaces :

```text
termhub/
├── apps/desktop/                 Application Electron (electron-vite)
│   └── src/
│       ├── main/                 Main Process : lifecycle, sécurité, IPC, services
│       ├── preload/              API minimale exposée en window.termhub
│       └── renderer/             React, Tailwind, shadcn/ui, Zustand, xterm.js
├── packages/
│   ├── shared/                   Contrats IPC partagés (canaux, schémas Zod, types ;
│   │                             constantes sans Zod dans @termhub/shared/constants)
│   ├── database/                 SQLite + Drizzle : schéma, migrations, repositories
│   └── terminal-engine/          Moteur tmux + node-pty (sans dépendance Electron)
├── tests/                        Tests end-to-end Playwright
├── scripts/                      Scripts d'outillage
└── docs/                         Rapports de phase et documentation technique
```

Stack : Electron 45 · React 19 · TypeScript 5.9 (strict) · electron-vite 6 / Vite 8 · Tailwind CSS 4 · shadcn/ui · Zustand 5 · Zod 4 · xterm.js 6 · node-pty 1.1 · tmux · SQLite (better-sqlite3 13) · Drizzle ORM 0.45 · Vitest 5 · Playwright 1.65.

### Fonctionnement du terminal

- Chaque session TermHub correspond à une session tmux nommée `termhub_<id>` sur un **socket dédié** (`tmux -L termhub`). Vos sessions tmux personnelles ne sont jamais visibles ni modifiées.
- Chaque terminal affiché est un client node-pty exécutant `tmux attach-session`. Détacher, fermer la fenêtre ou quitter l'application détache le client sans jamais tuer la session tmux.
- Les commandes système sont exécutées avec des tableaux d'arguments, jamais via une chaîne shell.

Pour inspecter les sessions gérées par TermHub depuis un terminal :

```bash
tmux -L termhub ls
tmux -L termhub attach -t termhub_<id>
```

### Données locales

- Base SQLite : `~/Library/Application Support/@termhub/desktop/termhub.db` (fichier en 0600, dossier en 0700, mode WAL).
- Les migrations Drizzle (`packages/database/drizzle/`) sont appliquées automatiquement au démarrage, dans une transaction.
- Si la base est illisible ou corrompue, TermHub démarre quand même, signale l'erreur dans la barre d'état et les paramètres, et **ne supprime ni ne réécrit jamais le fichier**.
- Générer une nouvelle migration après modification du schéma : `npm run db:generate -w @termhub/database`.

### Sécurité

- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`.
- Renderer de production servi via le protocole `app://termhub` avec une Content Security Policy stricte.
- Toutes les entrées IPC sont validées par Zod et l'émetteur de chaque message est vérifié.
- Navigation, nouvelles fenêtres et demandes de permissions bloquées.
- Aucune sortie de terminal n'est journalisée.

Détail des règles : [`docs/SECURITY.md`](docs/SECURITY.md).

## Documentation

- [`CAHIER_DES_CHARGES.md`](CAHIER_DES_CHARGES.md) : spécification fonctionnelle et technique.
- [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) : phases, tâches et critères d'acceptation.
- [`docs/PHASE0_REPORT.md`](docs/PHASE0_REPORT.md), [`docs/PHASE1_REPORT.md`](docs/PHASE1_REPORT.md), [`docs/PHASE2_REPORT.md`](docs/PHASE2_REPORT.md) : décisions, résultats et limites par phase.
- [`docs/SECURITY.md`](docs/SECURITY.md) : règles de sécurité.
- [`tests/README.md`](tests/README.md) : stratégie de tests.
