# TermHub

TermHub est une application desktop macOS destinée aux développeurs qui utilisent plusieurs outils en ligne de commande : Claude Code, OpenAI Codex CLI et les terminaux classiques.

Elle organise des **projets** (dossiers réels) et des **sessions de terminal persistantes** dans une interface unique. Les sessions reposent sur tmux : fermer la fenêtre ou quitter TermHub ne tue pas les processus, qui restent rattachables à la réouverture.

TermHub n'est ni un chatbot ni un IDE : son rôle est de piloter des environnements de travail en terminal.

> **État d'avancement :** Phase 0 (initialisation et prototype terminal) en validation. Le prototype actuel permet de créer des sessions tmux, de s'y attacher dans un terminal xterm.js, de s'en détacher et de s'y rattacher, y compris après une fermeture complète de l'application. La gestion des projets, des agents et de la base SQLite arrive dans les phases suivantes — voir [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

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

- npm 11 bloque les scripts d'installation par défaut : `node-pty` est explicitement autorisé via `allowScripts` dans `package.json`.
- Le `postinstall` (`scripts/fix-node-pty-permissions.mjs`) rétablit le bit exécutable de `spawn-helper` de node-pty, que npm supprime parfois (sinon : erreur `posix_spawnp failed`).
- node-pty 1.1.0 fournit des binaires N-API précompilés compatibles avec Node et Electron : aucun rebuild n'est nécessaire. En cas de besoin : `npm run rebuild:native`.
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
│   ├── shared/                   Contrats IPC partagés (canaux, schémas Zod, types)
│   └── terminal-engine/          Moteur tmux + node-pty (sans dépendance Electron)
├── tests/                        Tests end-to-end Playwright
├── scripts/                      Scripts d'outillage
└── docs/                         Rapports de phase et documentation technique
```

Stack : Electron 45 · React 19 · TypeScript 5.9 (strict) · electron-vite 6 / Vite 8 · Tailwind CSS 4 · shadcn/ui · Zustand 5 · Zod 4 · xterm.js 6 · node-pty 1.1 · tmux · Vitest 5 · Playwright 1.65. SQLite et Drizzle ORM arrivent en Phase 1.

### Fonctionnement du terminal

- Chaque session TermHub correspond à une session tmux nommée `termhub_<id>` sur un **socket dédié** (`tmux -L termhub`). Vos sessions tmux personnelles ne sont jamais visibles ni modifiées.
- Chaque terminal affiché est un client node-pty exécutant `tmux attach-session`. Détacher, fermer la fenêtre ou quitter l'application détache le client sans jamais tuer la session tmux.
- Les commandes système sont exécutées avec des tableaux d'arguments, jamais via une chaîne shell.

Pour inspecter les sessions gérées par TermHub depuis un terminal :

```bash
tmux -L termhub ls
tmux -L termhub attach -t termhub_<id>
```

### Sécurité

- `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`.
- Renderer de production servi via le protocole `app://termhub` avec une Content Security Policy stricte.
- Toutes les entrées IPC sont validées par Zod et l'émetteur de chaque message est vérifié.
- Navigation, nouvelles fenêtres et demandes de permissions bloquées.
- Aucune sortie de terminal n'est journalisée.

## Documentation

- [`CAHIER_DES_CHARGES.md`](CAHIER_DES_CHARGES.md) : spécification fonctionnelle et technique.
- [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) : phases, tâches et critères d'acceptation.
- [`docs/PHASE0_REPORT.md`](docs/PHASE0_REPORT.md) : décisions, résultats et limites de la Phase 0.
- [`tests/README.md`](tests/README.md) : stratégie de tests.
