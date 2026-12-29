<p align="center"><img src="docs/assets/termhub-logo.png" alt="TermHub" width="480"></p>

# TermHub

TermHub est une application desktop macOS destinée aux développeurs qui utilisent plusieurs outils en ligne de commande : Claude Code, OpenAI Codex CLI et les terminaux classiques.

Elle organise des **projets** (dossiers réels) et des **sessions de terminal persistantes** dans une interface unique. Les sessions reposent sur tmux : fermer la fenêtre ou quitter TermHub ne tue pas les processus, qui restent rattachables à la réouverture.

TermHub n'est ni un chatbot ni un IDE : son rôle est de piloter des environnements de travail en terminal.

> **État d'avancement :** Phases 0 à 4 terminées, Phase 5 (agents) en validation : une session peut lancer Claude Code, Codex ou un shell classique depuis la même interface (détection, version, modes nouvelle conversation / reprise de la dernière / reprise par identifiant / sélecteur, relance explicite). Chaque session appartient à un projet : nom, dossier de travail, shell ou commande de démarrage (tapée une fois dans votre shell), renommage, arrêt confirmé, relance explicite, suppression des métadonnées, statuts réels (actif, détaché, processus terminé, à récupérer après un redémarrage) et sessions tmux non liées adoptables. L'application crée des sessions tmux persistantes et s'y attache dans un terminal xterm.js via un client tmux en mode contrôle : la sortie est transmise sans perte (y compris lors de sorties très rapides), le scrollback est natif et l'état de l'écran (historique, applications plein écran comme vim, modes du terminal) est reconstruit au rattachement. Les sessions survivent au détachement et à la fermeture complète de l'application. Recherche dans le terminal, arrêt explicite et confirmé d'une session, informations de session (processus, dossier, PID). Elle permet aussi d'organiser ses projets (dossiers réels) : création via le sélecteur macOS, nom, couleur, icône, favoris, recherche, détection des dossiers indisponibles et suppression sans jamais toucher au dossier sur disque. Suite du plan — voir [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md).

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

- npm 11 bloque les scripts d'installation par défaut : `better-sqlite3` est explicitement autorisé via `allowScripts` dans `package.json` (better-sqlite3 est compilé localement, d'où le besoin des Xcode Command Line Tools).
- better-sqlite3 utilise N-API : un même binaire fonctionne sous Node (tests) et sous Electron, aucun rebuild spécifique n'est nécessaire. En cas de besoin : `npm run rebuild:native`.
- Le binaire Electron est téléchargé automatiquement au premier lancement.

## Commandes

| Commande | Description |
|---|---|
| `npm run dev` | Lance l'application en mode développement (Vite + HMR) |
| `npm run build` | Typecheck puis build de production (`apps/desktop/out/`) |
| `npm start` | Prévisualise le build de production |
| `npm run typecheck` | Vérification TypeScript stricte de tous les workspaces |
| `npm test` | Tests Vitest (dont les tests d'intégration réels avec tmux) |
| `npm run test:e2e` | Build puis tests end-to-end Playwright sur l'application Electron |

Détails des tests et de leur isolation : [`tests/README.md`](tests/README.md).

### Variables d'environnement

| Variable | Rôle |
|---|---|
| `TERMHUB_AGENT_DISABLE_FALLBACK` | Tests uniquement (ignoré dans l'application packagée) : `1` désactive la recherche de Codex dans l'application ChatGPT (`/Applications/ChatGPT.app/.../codex-cli/bin`). |
| `TERMHUB_AGENT_EXTRA_PATH` | Tests uniquement (ignoré dans l'application packagée) : dossiers (absolus, séparés par `:`) ajoutés en tête du PATH de détection des agents, pour injecter un agent factice. |
| `TERMHUB_GIT_PATH` | Tests uniquement (ignoré dans l'application packagée) : chemin absolu de l'exécutable `git` à utiliser pour le statut Git (lecture seule), p. ex. un wrapper lent. Un chemin relatif ou non exécutable donne l'état « Git indisponible ». |
| `TERMHUB_IMPORT_SOURCE` | Tests uniquement (ignoré dans l'application packagée) : chemin absolu de la base proposée par « Importer depuis la version de développement ». Sans elle, une build de développement ne propose jamais d'import. L'application packagée utilise toujours `~/Library/Application Support/@termhub/desktop/termhub.db`. |
| `TERMHUB_TMUX_PATH` | Tests uniquement (ignoré dans l'application packagée) : chemin absolu de l'exécutable `tmux`. Un chemin absent, relatif ou non exécutable donne « tmux introuvable » (`TMUX_NOT_FOUND`) ; utilisé par le test e2e « tmux indisponible ». |
| `TERMHUB_TMUX_SOCKET` | Remplace le socket tmux dédié. Par défaut : `termhub` pour l'application packagée, `termhub-dev` pour les builds de développement (`npm run dev` / `npm start`), qui ne gèrent donc jamais les mêmes sessions que l'application installée. Format `[A-Za-z0-9_-]{1,64}`. Honorée dans les deux cas (elle ne fait qu'isoler) : utilisée par les tests, y compris les tests de fumée de l'application packagée, pour ne jamais toucher les vraies sessions. |
| `TERMHUB_UPDATE_INITIAL_DELAY_MS` | Tests uniquement (ignoré dans l'application packagée) : délai en ms (entier 0 à 600000) avant la première vérification de mise à jour après le démarrage. Par défaut : 10 s. |
| `TERMHUB_UPDATE_URL` | Tests uniquement (ignoré dans l'application packagée) : remplace l'API GitHub « dernière release » par un serveur local. Seule une adresse `http://127.0.0.1:<port>/...` est acceptée (toute autre valeur est ignorée). La définir active aussi la vérification des mises à jour dans une build de développement (sinon état « non pris en charge », aucune requête). |

Les builds de développement gardent leur dossier de données `~/Library/Application Support/@termhub/desktop` ; l'application packagée utilise `~/Library/Application Support/TermHub`. Au premier lancement, si sa base est vide et qu'une base de développement existe, l'application packagée propose de l'importer (copie cohérente, la base de développement n'est jamais modifiée).

L'option Electron `--user-data-dir=<dossier>` permet d'isoler les données de l'application (base SQLite, verrou d'instance unique).

## Raccourcis clavier

| Raccourci | Action |
|---|---|
| Cmd + N | Nouvelle session |
| Cmd + 1 à 9 | Aller à la session n de la liste |
| Cmd + Shift + N | Nouveau projet |
| Cmd + , | Paramètres |
| Échap | Fermer les paramètres / effacer la recherche / fermer la recherche du terminal |
| Cmd + F | Rechercher dans le terminal (Entrée / Maj+Entrée : suivant / précédent) |
| Cmd + G / Cmd + Maj + G | Résultat suivant / précédent |
| Cmd + A | Tout sélectionner dans le terminal |
| Cmd + K | Effacer l'affichage local du terminal (la session tmux garde son contenu) |
| Maj + PgPréc / PgSuiv | Défiler d'une page |
| Cmd + ↑ / Cmd + ↓ | Haut / bas du scrollback |

### Configuration tmux

TermHub utilise son propre serveur tmux (socket `termhub`) avec un fichier de configuration généré dans le dossier de données de l'application (`tmux.conf`, mode 0600). Votre `~/.tmux.conf` n'est pas chargé pour ces sessions, le préfixe tmux (Ctrl+B) est désactivé (la touche parvient au programme) et la barre de statut est masquée. Vos sessions tmux personnelles ne sont jamais touchées.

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
│   └── terminal-engine/          Moteur tmux en mode contrôle (sans dépendance Electron)
├── tests/                        Tests end-to-end Playwright
├── scripts/                      Scripts d'outillage
└── docs/                         Rapports de phase et documentation technique
```

Stack : Electron 45 · React 19 · TypeScript 5.9 (strict) · electron-vite 6 / Vite 8 · Tailwind CSS 4 · shadcn/ui · Zustand 5 · Zod 4 · xterm.js 6 · tmux · SQLite (better-sqlite3 13) · Drizzle ORM 0.45 · Vitest 5 · Playwright 1.65.

### Fonctionnement du terminal

- Chaque session TermHub correspond à une session tmux nommée `termhub_<id>` sur un **socket dédié** (`tmux -L termhub`). Vos sessions tmux personnelles ne sont jamais visibles ni modifiées.
- Chaque terminal affiché est un client tmux en mode contrôle (`tmux -C attach-session`, piloté par pipes, sans pty). Détacher, fermer la fenêtre ou quitter l'application détache le client sans jamais tuer la session tmux.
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

## Packaging (application installable)

Installation pour les utilisateurs : `brew install --cask aziz-dev-disign/termhub/termhub`, mises à jour `brew upgrade --cask termhub` (voir [`docs/INSTALL.md`](docs/INSTALL.md)). Production et publication des versions : [`docs/RELEASING.md`](docs/RELEASING.md).

| Commande | Description |
|---|---|
| `npm run dist` | Build, packaging et vérification des deux architectures : `release/TermHub-<version>-arm64.dmg` (Apple Silicon) et `release/TermHub-<version>-x64.dmg` (Intel) |
| `npm run dist:arm64` / `npm run dist:x64` | Idem pour une seule architecture |
| `npm run dist:package` | Packaging seul (deux architectures), à partir d'un build existant (`apps/desktop/out/`) |
| `npm run dist:verify` | Vérifie les applications packagées : signature et exigence désignée, entitlements, fuses Electron, intégrité ASAR, `Info.plist`, architecture de chaque fichier Mach-O |
| `npm run release` | Prépare une version (répétition par défaut : contrôles, DMG, SHA-256, notes, cask) ; `-- --publish` publie la GitHub Release et régénère le cask (`docs/RELEASING.md`) |

- Outil : electron-builder (`apps/desktop/electron-builder.config.mjs`), à partir d'un dossier d'application minimal préparé par `scripts/packaging/stage-app.mjs --arch <arm64|x64>` (`dist/app` : le build et les seuls modules chargés à l'exécution ; seul le binaire natif `better-sqlite3` de l'architecture visée est conservé). Un DMG par architecture (pas d'application universelle).
- Identifiant `app.termhub.desktop`, nom `TermHub`, macOS 13 minimum. L'application installée range ses données dans `~/Library/Application Support/TermHub` et utilise le socket tmux `termhub`.
- Signature, choisie par variables d'environnement uniquement (jamais de secret dans le dépôt) : ad hoc par défaut ; `TERMHUB_SIGNING_IDENTITY` (+ `TERMHUB_SIGNING_KEYCHAIN` facultatif) pour l'identité auto-signée **stable** des versions publiées (`scripts/release/create-signing-identity.sh`) ; `CSC_NAME`/`CSC_LINK` (+ `APPLE_KEYCHAIN_PROFILE`) pour Developer ID et notarisation. `TERMHUB_BUILD_ARCH` (`arm64`/`x64`) est fixé par `scripts/packaging/dist.mjs`.
- Fuses Electron, entitlements (`allow-jit` seul) et intégrité ASAR : voir [`docs/SECURITY.md`](docs/SECURITY.md) §18–§18c. Le hardened runtime est actif uniquement avec une signature Developer ID (sans Team ID, ad hoc ou auto-signée, Electron Framework ne se charge pas sous hardened runtime).
- Test de fumée isolé d'une application packagée (userData temporaire, socket tmux dédié) : `node scripts/packaging/smoke-app.mjs --arch <arm64|x64>`.
- Tap Homebrew : source dans [`packaging/homebrew-termhub/`](packaging/homebrew-termhub/) (dépôt `Aziz-dev-disign/homebrew-termhub`).

## Documentation

- [`CAHIER_DES_CHARGES.md`](CAHIER_DES_CHARGES.md) : spécification fonctionnelle et technique.
- [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) : phases, tâches et critères d'acceptation.
- [`docs/PHASE0_REPORT.md`](docs/PHASE0_REPORT.md), [`docs/PHASE1_REPORT.md`](docs/PHASE1_REPORT.md), [`docs/PHASE2_REPORT.md`](docs/PHASE2_REPORT.md) : décisions, résultats et limites par phase.
- [`docs/SECURITY.md`](docs/SECURITY.md) : règles de sécurité.
- [`docs/INSTALL.md`](docs/INSTALL.md) : installation (Homebrew ou DMG), premier lancement, mises à jour, désinstallation.
- [`docs/INSTALL_WINDOWS.md`](docs/INSTALL_WINDOWS.md) : installation sous Windows (préversion, WSL + tmux), non signé, non vérifié sur WSL2.
- [`docs/RELEASING.md`](docs/RELEASING.md) : identité de signature stable, build, publication d'une version et du cask Homebrew, Developer ID.
- [`TERMHUB_SETTINGS_PREFERENCES.md`](TERMHUB_SETTINGS_PREFERENCES.md) et [`docs/SETTINGS_PLAN.md`](docs/SETTINGS_PLAN.md) : spécification des Réglages, décisions validées et avancement par lot.
- [`tests/README.md`](tests/README.md) : stratégie de tests.

## Identité visuelle

- Source : `assets/branding/termhub-branding-source.png` (icône de fenêtre et logo).
- Fichiers générés, et commités, par `python3 scripts/branding/generate-icons.py` (outil de développement ; il demande Pillow et `iconutil` de macOS) :
  - `apps/desktop/build/icon.icns` et `icon.png` (1024 × 1024, avec la marge transparente du gabarit Apple) : l'icône de l'application. En développement, elle est appliquée au Dock ; l'`.icns` est l'icône de l'application packagée ;
  - `apps/desktop/src/renderer/src/assets/termhub-mark.png` : le pictogramme de la barre latérale ;
  - `docs/assets/termhub-logo.png` et `termhub-icon.png` : le logo et l'icône pour la documentation.
