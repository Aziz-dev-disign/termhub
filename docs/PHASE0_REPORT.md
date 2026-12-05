# Phase 0 — Initialisation et prototype terminal

**Date :** 2026-12-05 · **Statut :** En validation (en attente de validation utilisateur)

## Environnement vérifié

| Élément | Version |
|---|---|
| macOS | 26.5.1 (arm64) |
| Node / npm | 24.22.1 / 11.19.1 |
| tmux | 3.8 (Homebrew, `/opt/homebrew/bin/tmux`) |
| Electron | 45.6.1 |
| electron-vite / Vite | 6.0 / 8.4 |
| node-pty | 1.1.0 (prebuilds N-API, aucun rebuild nécessaire) |
| @xterm/xterm | 6.0 |
| React / Zustand / Zod | 19.3 / 5.1 / 4.6 |
| Tailwind CSS | 4.3 (+ shadcn/ui configuré manuellement) |
| TypeScript | 5.9.3 (strict) |
| Vitest / Playwright | 5.1 / 1.65 |

## Décisions validées

- **npm workspaces** (pas pnpm) : conforme à `npm run dev`, plus simple avec les modules natifs.
- **TypeScript 5.9.x** : TypeScript 7 reporté (compatibilité de l'outillage).
- **Socket tmux dédié** `tmux -L termhub` + préfixe `termhub_<id>` : les sessions tmux personnelles de l'utilisateur ne sont jamais visibles ni touchées.

## Décisions techniques prises pendant la Phase 0

- **Renderer de production servi via `app://termhub`** (protocole privilégié) au lieu de `file://` — recommandation Electron security checklist #18 ; le handler impose la CSP, refuse le path traversal, GET uniquement.
- **CSP** stricte en production ; relaxée uniquement en dev non packagé (HMR Vite).
- **Preload** sans dépendance runtime (canaux redéclarés et vérifiés par `satisfies` contre le contrat partagé) ; compatible `sandbox: true`.
- **`spawn-helper` de node-pty** : livré sans bit exécutable par npm (constaté : 644) → `scripts/fix-node-pty-permissions.mjs` en `postinstall`.
- **npm 11 `allowScripts`** : `node-pty@1.1.0` explicitement autorisé dans `package.json`.
- **Commande à un seul argument** : tmux l'exécuterait via `sh -c` ; le moteur l'encapsule en `/usr/bin/env -- <cmd>` pour éviter toute interprétation shell.
- **Variable `TERMHUB_TMUX_SOCKET`** (validée) : isole les tests e2e du socket réel.
- **Quit** : `before-quit` → `detachAll()` (timeout 3 s) → quit ; jamais de `kill-session` / `kill-server`.

## Architecture livrée

```
packages/shared/            Contrat IPC (canaux, schémas Zod, TermHubApi, IpcResult)
packages/terminal-engine/   TmuxService + PtyTerminalClient (réels) + tests d'intégration
apps/desktop/src/main/      Lifecycle, sécurité, IPC validé, TerminalService
apps/desktop/src/preload/   API window.termhub minimale
apps/desktop/src/renderer/  React + Tailwind + Zustand + TerminalView (xterm.js)
tests/e2e/                  Playwright Electron (isolation socket + user-data-dir)
```

## Tests

| Suite | Commande | Résultat |
|---|---|---|
| Typecheck (tous workspaces + racine) | `npm run typecheck` / `npx tsc -p tsconfig.json` | OK |
| Intégration moteur (vrai tmux) | `npm test` | 13/13 |
| Build | `npm run build` | OK |
| End-to-end Electron | `npx playwright test` | 5/5 (répété, sans flakiness) |

Scénarios e2e : fenêtre + React ; sandbox du renderer ; terminal interactif ;
détachement sans destruction + rattachement ; **test fondateur** (deux sessions
avec processus actifs, fermeture complète de l'app, processus toujours vivants,
relance, rattachement sans perte).

## Limites connues / à traiter dans les phases suivantes

- `~/.tmux.conf` de l'utilisateur est chargé par le serveur tmux dédié (préfixe, status bar, `default-command`…) → décider en Phase 3 d'une config TermHub (`-f`).
- PATH minimal quand l'app est lancée depuis le Finder : tmux est trouvé (chemins fixes), mais les sessions héritent d'un PATH réduit → résolution du PATH du shell de login à prévoir (Phase 3/5).
- Le dimensionnement de fenêtre tmux suit le dernier client actif (comportement par défaut) — à revoir avec le split view (Phase 6).
- Copier/coller : `navigator.clipboard` bloqué par le refus global des permissions ; copie via `execCommand('copy')`, collage via le menu Edit par défaut d'Electron. Un menu applicatif personnalisé devra conserver le rôle Edit.
- Codex CLI non installé sur la machine (requis à partir de la Phase 5).
- Packaging (`zod` et `node-pty` externes dans main) traité en Phase 10.
