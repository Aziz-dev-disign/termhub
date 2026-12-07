# Phase 10 — Packaging macOS : rapport

**Statut :** En validation (en attente de l'utilisateur)

## Objectif
Produire une application TermHub installable et partageable, indépendante du
dépôt de développement.

## Décisions utilisateur
1. Pas encore de compte Apple Developer : DMG signé ad hoc, Developer ID et
   notarisation prêts à activer par configuration.
2. tmux est un prérequis : écran d'aide avec commandes à copier et « Check
   again », sans relance ; TermHub n'installe rien.
3. Apple Silicon uniquement (arm64).
4. Données : l'app installée utilise `~/Library/Application Support/TermHub`
   et le socket `termhub` ; import proposé (copie) des données de
   développement ; le développement utilise désormais le socket `termhub-dev`.

## Livré
- **Packaging** : electron-builder 26.18 (`apps/desktop/electron-builder.config.mjs`),
  app minimale préparée par `scripts/packaging/stage-app.mjs` (seuls
  `better-sqlite3`, `zod` et leurs dépendances de production), ASAR avec
  intégrité, seul `darwin-arm64.node` décompressé, macOS ≥ 13, textes
  d'autorisation macOS (Documents, Bureau, Téléchargements, volumes, Apple
  Events), `npm run dist` / `dist:verify` (27 contrôles).
- **Sécurité** : 8 fuses conformes à SECURITY.md §18 (vérifiés en pratique),
  L5 (hooks de test ignorés une fois packagé), L7 (devTools désactivés), L9b
  (aucun crash dump), refus de `--remote-debugging-port/pipe`.
- **Onboarding** : écran `tmux-missing-screen` (Homebrew si nécessaire,
  `brew install tmux`, boutons de copie, « Check again » qui démarre tmux et
  réconcilie sans relance) ; dialogue d'import des données de développement.
- **Import** : copie d'octets stable de la source (jamais ouverte sur place),
  instantané SQLite, refus d'une base plus récente, ancienne base mise de côté
  (`.pre-import-<ts>`), retour arrière en cas d'échec, nettoyage des fichiers
  de travail d'un import interrompu au démarrage.
- **Correctif** : les boutons de copie (écran tmux, identifiant de
  conversation d'agent) échouaient silencieusement car la permission
  presse-papiers est refusée par Main ; copie désormais via
  `execCommand('copy')` (`renderer/src/lib/clipboard.ts`), sans élargir les
  permissions.
- **Docs** : `docs/INSTALL.md` (installation, premier lancement Gatekeeper,
  tmux, données, désinstallation, dépannage, mainteneurs), README, SECURITY.md
  §18b. Version 0.1.0.

## Agents mobilisés
Main (sockets, L5/L7, revérification tmux, import), Interface (écran tmux,
dialogue d'import), Packaging (electron-builder, fuses, signature, Gatekeeper,
INSTALL.md), QA (`tests/e2e/phase10-onboarding.spec.ts`). Tech Lead : contrats,
intégration, garde débogage distant, nettoyage au démarrage, correctif
presse-papiers, vérifications du DMG.

## Tests et résultats exacts
- `npm run typecheck` : 0 erreur.
- `npx vitest run` : 78 fichiers, 919/919.
- e2e complète, 3 passes (3 workers) : 111/111, 111/111, 111/111 (5,1 / 5,2 /
  5,2 min) ; pas de veille pendant les passes ; aucun socket résiduel.
- `npm run dist` : rc 0, `release/TermHub-0.1.0-arm64.dmg` (125 Mo),
  `dist:verify` tous contrôles OK, `codesign --verify --deep --strict` OK.
- App packagée (userData et socket isolés) : base créée, tmux prêt,
  réconciliation, fichiers d'import périmés supprimés, arrêt propre ; avec
  `--remote-debugging-port` l'app quitte et n'ouvre aucun port.
- Agent Packaging : session shell créée, quit, session tmux toujours vivante,
  rattachée après relance ; Gatekeeper reproduit sur une copie en quarantaine
  (`spctl` : rejected, attendu en ad hoc), lancement OK après
  `xattr -dr com.apple.quarantine`.

## Critères d'acceptation
- [x] Bundle et DMG générés, module natif vérifié arm64.
- [x] Installation et lancement hors dépôt (dossier temporaire) ; persistance
  après fermeture.
- [x] Permissions : textes d'usage, dossier 0700 / base 0600.
- [x] Signature / notarisation préparées (activation par variables
  d'environnement).
- [ ] Non vérifiable ici : installation réelle dans `/Applications` (interdite
  aux agents) et bouton « Ouvrir quand même » (interface graphique) — à
  tester par l'utilisateur.

## Risques et limites
- Sans hardened runtime tant que la signature est ad hoc (exception §18b).
- Premier lancement chez les destinataires : procédure Réglages Système →
  « Ouvrir quand même » ou `xattr` (documentée), jusqu'à la notarisation.
- Developer ID : décider de `com.apple.security.automation.apple-events`
  (osascript dans les shells).
- Mac Intel non pris en charge.
- Les sessions tmux du socket `termhub` ne sont plus visibles en `npm run dev`
  (socket `termhub-dev`) : utilisez l'app installée et son import.
