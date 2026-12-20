# TermHub sur Windows — évaluation et plan

**Statut :** préparation. Aucun terminal ne fonctionne encore sous Windows. Ce document fixe l'approche et les lots ; le lot W0 (packaging, CI, chrome de fenêtre) est livré avec lui.
**Décision validée :** moteur **tmux dans WSL2** (pas de second moteur natif). Périmètre de cette étape : évaluation + packaging + abstraction, sans toucher au moteur de terminal.
**Limite honnête :** je n'ai pas de machine Windows ici. Rien de ce qui suit n'a été exécuté sous Windows ; le build Windows de CI (`workflow_dispatch`) est la première vérification réelle.

## 1. Le problème central

TermHub s'appuie sur tmux pour la persistance (règles CLAUDE.md §5 : détacher ≠ tuer, réconciliation au démarrage…). tmux n'existe pas nativement sous Windows. Trois voies ont été comparées :

| Voie | Avantages | Inconvénients |
|---|---|---|
| **tmux dans WSL2 (retenue)** | Même moteur, mêmes règles de persistance, mêmes tests d'intégration ; shells et CLI d'agents Linux identiques à macOS | WSL2 requis ; shells = ceux de la distribution (pas PowerShell) ; traduction des chemins |
| Moteur natif ConPTY + démon | Aucun prérequis, PowerShell/cmd | Second moteur à écrire et fiabiliser ; remet en cause la décision « tmux » ; très gros chantier |
| Sans moteur | Rapide | Aucune valeur produit |

## 2. Architecture cible (WSL2)

- Le Main Windows lance le client de contrôle ainsi : `wsl.exe -d <distro> --exec tmux -L <socket> -C attach-session -t <nom>`. Les pipes stdio de `wsl.exe` portent le protocole du mode contrôle (UTF-8, sans CRLF : à vérifier, voir risques).
- Toutes les commandes tmux (`new-session`, `list-sessions`, `send-keys`…) passent par le même chemin `wsl.exe --exec tmux …` : `tmux-cli.ts` devient le seul point à adapter (argv préfixé), le reste du moteur ne change pas.
- Détection au démarrage : `wsl.exe --status`, distribution par défaut (choix dans les Réglages), `tmux -V` dans la distribution. Écrans d'aide dédiés (WSL absent, distribution absente, tmux absent) calqués sur `TmuxMissingScreen`.
- **Chemins** : un projet est un dossier Windows (`C:\Users\…`). Le moteur travaille en chemins WSL (`/mnt/c/Users/…`, via `wslpath -u`). Une couche `PathMapper` (Main) convertit dans les deux sens ; le Renderer ne voit que des chemins Windows. Les dossiers sous `\\wsl$\…` sont acceptés tels quels (côté Linux, plus rapides).
- **Agents** (Claude Code, Codex) : détectés et lancés **dans WSL** (`which claude` dans la distribution), avec leurs variantes Linux. Les installations Windows natives ne sont pas utilisées.
- **Git** : `git.exe` Windows pour les dossiers Windows (statut lecture seule), `git` WSL pour les dossiers `\\wsl$`. À trancher en W3.
- **Persistance** : tmux survit à la fermeture de TermHub tant que la distribution WSL reste active. WSL arrête une distribution inactive (`vmIdleTimeout`) : documenter/proposer `wsl.conf`/`.wslconfig`, et une session sans processus n'est pas gardée en vie par WSL. C'est la limite la plus importante par rapport à macOS.

## 3. Audit des dépendances macOS dans le code

| Zone | Constat | Traitement |
|---|---|---|
| `main/window.ts` | `titleBarStyle: 'hiddenInset'` | **Fait (W0)** : macOS seulement ; cadre natif ailleurs |
| Renderer, CSS | marge 78 px pour les boutons macOS | **Fait (W0)** : `html[data-platform='other']` |
| `lifecycle/dock-icon.ts`, `shutdown.ts` | déjà conditionnés à `darwin` | rien |
| `services/login-item.ts` | `darwin` seulement (`mainAppService`) | W4 : `setLoginItemSettings` Windows |
| `terminal-engine/tmux-path.ts` | chemins Homebrew | W1 : résolution via `wsl.exe` |
| `terminal-engine/engine.ts` | shell `$SHELL -l` | W1 : shell de la distribution |
| `packages/agents/environment.ts` | `/bin/zsh`, `/etc/shells`, PATH Homebrew | W2 : exécuté dans WSL |
| `packages/agents/codex.ts` | binaire dans `ChatGPT.app` | W2 : ignoré sous Windows |
| `packages/agents/skills` | `/Library/Application Support/ClaudeCode` | W2 : chemins WSL (`~/.claude`) et Windows |
| `packages/git/locate.ts` | shim Apple `/usr/bin/git`, `xcode-select` | W3 |
| `services/terminal-path-opener.ts` | extensions « à révéler » macOS | W3 : `.bat`, `.cmd`, `.ps1`, `.lnk`… déjà couverts ; chemins WSL à convertir |
| Raccourcis (`⌘…`) | `metaKey` partout | W4 : `Ctrl`, et `Ctrl+Shift+C/V` dans le terminal (Ctrl+C = SIGINT) |
| Menu natif | structure macOS (menu de l'app) | W4 |
| Historique des commandes | hook zsh via `ZDOTDIR` | fonctionne dans un zsh WSL ; variables d'environnement à transmettre à travers `wsl.exe` (`WSLENV`) : W2 |
| Secrets | trousseau macOS | W4 : `safeStorage` (Credential Manager) |
| Mises à jour | commande `brew upgrade` | W4 : lien de téléchargement / `winget` |
| Signature | auto-signée macOS | W4 : Authenticode (SmartScreen avertit sans certificat) |

## 4. Livré dans ce lot (W0)

- `apps/desktop/electron-builder.win.config.mjs` : installeur NSIS x64 par utilisateur, mêmes fuses et intégrité ASAR que macOS, prébuild `better-sqlite3` `win32-x64` seulement. Non signé.
- `scripts/packaging/dist-win.mjs` + `npm run dist:win`. `stage-app.mjs` accepte `--platform win32` (testé : `foreignPrebuilds`, `parseBuildPlatform`).
- `.github/workflows/windows-build.yml` : build Windows manuel (`windows-latest`) avec le fichier `.exe` en artefact.
- Chrome de fenêtre et marges adaptés hors macOS.
- Vérifié sur macOS : typecheck, tests unitaires, staging `win32`. **Non vérifié** : la construction de l'installeur (le téléchargement d'Electron Windows a expiré ici) et tout lancement sous Windows.

## 5. Lots suivants

| Lot | Contenu | Critère d'acceptation |
|---|---|---|
| W1 Moteur WSL | `wsl.exe` dans `tmux-cli`, détection WSL/distribution/tmux, écrans d'aide, `PathMapper` | créer 2 sessions, quitter TermHub, tmux vivant, rattachement (test fondateur) sous Windows |
| W2 Agents & shell | agents détectés dans WSL, historique zsh, environnement transmis | Claude Code et Codex lancés dans WSL, reprise conforme |
| W3 Fichiers & Git | chemins ⇄ WSL partout (ouverture de fichiers, Changes, Skills), Git | liens de chemin et Changes corrects sur `C:\` et `\\wsl$` |
| W4 Finitions | raccourcis Ctrl, menu, démarrage à l'ouverture de session, secrets, mises à jour, signature Authenticode | parcours complet sans macOS-isme visible |
| W5 Tests | CI Windows avec WSL (`Vampire/setup-wsl`), tests d'intégration tmux sous WSL, e2e Playwright Windows | suite verte en CI |

## 6. Risques

1. **Mode contrôle à travers `wsl.exe`** : latence, encodage, fin de ligne, débit (sorties volumineuses). À prototyper en premier (W1, 2 jours) : c'est le risque qui décide de la faisabilité.
2. **WSL arrête les distributions inactives** : la persistance « survit à la fermeture de TermHub » dépend de la configuration WSL.
3. **Performances `/mnt/c`** (Git, surveillance de fichiers) : privilégier les dossiers dans le système de fichiers Linux ; documenter.
4. **Entreprise** : WSL2 est parfois désactivé par les politiques IT.
5. **Aucune machine Windows ici** : chaque lot doit être validé par vous (ou en CI) sous Windows réel.

## 7. Décisions attendues avant W1

- Distribution WSL supportée (Ubuntu seulement au départ ?).
- Faut-il proposer d'installer WSL/tmux depuis TermHub (CLAUDE.md : on n'installe rien sans autorisation) ou seulement guider ?
- Certificat Authenticode (coût) ou installeur non signé au début.
