# Phase 3 — Terminal Engine

**Date :** 2026-12-06 · **Statut :** En validation (en attente de l'utilisateur)

## Décisions utilisateur

1. Configuration tmux propre à TermHub (`<userData>/tmux.conf`, mode 0600, `~/.tmux.conf` ignoré).
2. Préfixe tmux désactivé (Ctrl+B parvient au programme).
3. Scrollback natif xterm.js.
4. **Client tmux en mode contrôle** (`tmux -C attach-session`). Le client `attach-session` dans un pty perdait des lignes lors des sorties rapides : tmux redessine l'écran au lieu de faire défiler, mesuré par exemple avec `seq 1 2000`, où au moins 238 lignes manquaient dans le scrollback.

## Livré

### Moteur (`packages/terminal-engine`)
- **`ControlModeClient`** derrière le contrat `TerminalClient` inchangé.
  - **Processus :** `child_process.spawn` avec des pipes ; Node récupère le processus fils, donc aucun zombie.
  - **Aucun pty côté client :** la fuite d'environ 1 descripteur par attachement observée avec node-pty 1.1.0 disparaît (delta mesuré : 0).
- **Protocole :**
  - parseur d'octets robuste aux fragments, même octet par octet ;
  - blocs `%begin` / `%end` / `%error` appariés par horodatage, numéro et drapeaux ;
  - `%output` décodé (échappements octaux) puis passé dans un décodeur UTF-8 en flux par client ;
  - entrée via `send-keys -H` par blocs de 2 048 octets ;
  - redimensionnement via `refresh-client -C`.
- **Reconstruction au rattachement :**
  - un instantané atomique contient l'état du pane (25 champs), l'historique, l'écran visible, l'écran normal sauvegardé (si l'écran alternatif est actif) et une séquence d'échappement en attente ;
  - il restaure le curseur, la zone de défilement, les modes clavier et souris, le collage entre crochets (bracketed paste) et la forme du curseur ;
  - la frontière entre l'instantané et le flux en direct est exacte : la sortie antérieure à l'instantané est ignorée, car il la contient déjà.
- **Réponses de terminal en double :** tmux répond déjà lui-même à DA, DSR, CPR, etc. Les réponses identiques émises par xterm.js sont filtrées pour qu'elles n'arrivent pas au programme comme une saisie.
- **Contrôle de flux sans perte :** la pause cesse de lire le pipe, et tmux garde le retard en mémoire.

| Flot | Durée de pause | Lignes reçues | Mémoire maximale du serveur tmux |
|---|---|---|---|
| 20 Mo | aucune | 100 % | 5 Mo |
| 100 Mo | 10 s | 100 % | 113 Mo |
| 300 Mo | 20 s | 100 % | 302 Mo |

- **Configuration tmux :**
  - préfixe désactivé, raccourcis supprimés, barre de statut masquée, `history-limit 50000` ;
  - `focus-events off` : les événements de focus passent directement par xterm.js ;
  - les surcharges de terminal liées au rendu tmux sont réinitialisées.

### Main
- Écriture de la configuration tmux (0600) et démarrage du serveur avec `-f`.
- Contrôle de flux par client : pause au-delà de 1 000 000 caractères non acquittés, reprise sous 250 000.
- `terminal:get-session-info` (processus, dossier, PID, taille, activité).
- `terminal:kill-session` : `confirm: true` obligatoire, sessions gérées uniquement.
- Arrêt ordonné sur SIGTERM et SIGINT.

### Interface
- Recherche (Cmd+F, Cmd+G / Cmd+Maj+G, Entrée / Maj+Entrée, expression régulière, casse, mot entier), bouton « Bottom », Cmd+A, Cmd+K, Maj+PgPréc / PgSuiv, Cmd+↑ / ↓.
- Barre d'informations de session et dialogue d'arrêt confirmé.
- Distinction entre processus terminé et session terminée.
- File d'attachement sérialisée pour les changements rapides de session.

## Corrections d'intégration (Tech Lead)
- **Recherche :** Échap ne fermait pas la recherche après un clic sur suivant / précédent. Les touches globales sont maintenant gérées sur le conteneur de la recherche.
- **xterm à la taille d'attachement :** xterm est créé exactement à la taille envoyée avec `attach()`, puis ajusté à son conteneur, car l'instantané positionne les lignes pour cette taille.
- **Espaces de fin parasites dans l'instantané :** `capture-pane -N` conserve les espaces de fin, ce qui cassait la recherche par ligne entière (`^3000$`) et la copie après un rattachement. Les espaces sans attribut visible sont maintenant supprimés ; ceux qui portent un fond, une inversion ou un soulignement, comme les barres d'état des applications plein écran, sont conservés. Tests unitaires ajoutés.
- **Test e2e de configuration :** adapté au mode contrôle, qui ne renseigne pas `client_height` ; il compare maintenant la hauteur de la fenêtre à celle du pane.
- **Contrats :** la documentation de `types.ts` et `ipc.ts` est mise à jour (`TerminalClient.pid` = PID du client de contrôle).

## Tests

| Suite | Résultat |
|---|---|
| Typecheck (tous les workspaces et la racine) | OK |
| `npm test` | **266/266** (23 fichiers) |
| `npm run build` | OK, sans avertissement, 0 occurrence de Zod dans le renderer |
| `npx playwright test` | **38/38**, 3 passes consécutives (2,7 min, 2,8 min, 2,7 min) |

**Preuves sans perte (moteur, xterm headless) :**
- `seq 1 20000` en 80x24 et en 119x35 : chaque ligne présente exactement une fois, en direct et après rattachement ;
- un flot `yes` de 300 000 lignes suivi de `seq 1 5000` ;
- 3 rattachements pendant la sortie ;
- UTF-8 multi-octets sans U+FFFD ;
- écran de vim et d'une application plein écran identiques à `capture-pane`.

**Preuves e2e :**
- scénarios A (détachement), B (fermeture complète et SIGTERM) et C (3 sessions, changements rapides, au plus 1 client à la fois) ;
- `seq 1 3000` : 34 lignes vérifiées, chacune présente exactement une fois, en direct et après rattachement ;
- configuration tmux isolée (HOME factice avec `~/.tmux.conf`) ;
- préfixe désactivé ;
- arrêt confirmé, sans toucher aux autres sessions ;
- 15 cycles attacher / détacher sans fuite ;
- flot de 300 000 lignes en environ 1 s, interface toujours réactive.

## Critères d'acceptation

| Critère | Statut |
|---|---|
| Le terminal est réellement interactif | ✅ |
| Plusieurs sessions fonctionnent indépendamment | ✅ |
| La fermeture du client ne détruit pas tmux | ✅ |
| Les sessions sont retrouvables | ✅ |
| Les erreurs sont correctement gérées | ✅ |

## Limites / décisions ouvertes
- **node-pty** n'est plus utilisé par le code mais reste une dépendance. Le cahier des charges le cite dans la pile validée ; sa suppression (lockfile, `allowScripts`, postinstall) attend votre décision.
- **Mémoire pendant une pause :** le serveur tmux conserve le retard en mémoire. tmux peut déconnecter un client trop en retard (`%exit too far behind`) ; dans ce cas la session reste vivante et le rattachement restaure tout.
- **Modes non exposés par tmux :** jeux de caractères, attribut graphique (SGR) courant, curseur sauvegardé (DECSC), tabulations. Une application plein écran peut s'afficher légèrement différemment jusqu'à son prochain rafraîchissement.
- **Réponses de terminal :** le filtrage se fait par motif ; un bloc mêlant une réponse et une saisie passe tel quel.
- Testé sur tmux 3.8 uniquement.
- Proposition : ajouter `ClientExit.reason` pour distinguer un détachement normal d'une déconnexion « too far behind ».
