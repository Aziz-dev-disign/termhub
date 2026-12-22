# W1 — Prototype : mode contrôle tmux à travers `wsl.exe`

**Résultat : concluant sur un vrai `wsl.exe` (11/11), avec une réserve : WSL1 seulement.**
Les runners Windows hébergés par GitHub ne permettent pas WSL2 (pas de virtualisation imbriquée). Le relais stdio de `wsl.exe`, la conversion des arguments et le cycle de vie du processus sont les mêmes ; les comportements propres à WSL2 (arrêt d'une distribution inactive, performances de `/mnt/c`, réseau) ne sont **pas** couverts.

## Environnement mesuré

GitHub Actions `windows-latest`, WSL1, Ubuntu 24.04, tmux 3.4, Node 22. Script : `scripts/windows/wsl-control-prototype.mjs` (autonome, socket tmux dédiée `termhub_proto_<pid>`, ne touche jamais une autre socket). Workflow : `.github/workflows/windows-wsl-prototype.yml`. Le script est aussi validé en local avec un double de `wsl.exe` (`scripts/windows/fake-wsl.sh`) : cela ne prouve que la logique du script.

## Résultats sur `wsl.exe` réel

| # | Vérification | Résultat |
|---|---|---|
| 01 | `wsl --status`, `tmux -V` | OK (tmux 3.4) |
| 02 | arguments transmis tels quels (espaces, guillemets, accents, emoji, `\`, `%`, `$`, `;`, **argument vide**) | OK |
| 03 | erreurs « no server » / session inconnue : code de sortie et stderr exploitables | OK |
| 04 | client de contrôle : poignée de main, UTF-8 (2, 3 et 4 octets) en stdin et stdout, événements `%output` asynchrones, **aucun CR brut** sur le flux | OK |
| 05 | latence frappe → `%output` | p50 0,7 ms, p95 1,2 ms |
| 06 | 300 000 lignes (2,2 Mio) complètes et dans l'ordre | OK, 1,5 Mio/s |
| 07 | erreur de commande reportée dans le flux (`%error`), le client survit | OK |
| 08 | `wsl.exe` tué brutalement : 0 client tmux restant, session et contenu conservés | OK |
| 09 | ré-attachement : écran conservé | OK |
| 10 | fermeture de stdin : le client se termine proprement (code 0) | OK |
| 11 | 3 sessions simultanées, pas de mélange | OK |

## Défauts trouvés dans mon propre script (pas dans le protocole)

Taper avec `send-keys -l` casse les caractères hors BMP (il faut `send-keys -H`, comme le fait déjà le moteur) ; une manipulation de chaîne UTF-16 coupait les emoji ; `Ctrl+U` ne vide pas la ligne de `dash`. Aucun n'est lié à `wsl.exe`.

## Ce que le prototype ne prouve pas

- WSL2 réel (arrêt d'une distribution inactive, `/mnt/c`, intégration réseau).
- Le moteur TermHub lui-même à travers `wsl.exe` : seul le protocole est validé, le moteur n'est pas encore adapté.
- Un poste Windows avec des politiques d'entreprise, d'autres distributions que Ubuntu, ou un tmux plus ancien (la mission fixe Ubuntu).

## Tester sur votre machine Windows (WSL2)

Prérequis : WSL2 + Ubuntu + `tmux` (`sudo apt install tmux` dans Ubuntu), Node 22 sous Windows.

```powershell
git clone https://github.com/Aziz-dev-disign/termhub.git
cd termhub
git checkout windows-w1-wsl-engine
node scripts/windows/wsl-control-prototype.mjs --wsl wsl.exe --distro Ubuntu --report proto.json
```

Le script n'utilise que sa propre socket tmux et la supprime à la fin ; il ne modifie rien d'autre. Envoyez-moi la sortie (ou `proto.json`).

## Implémentation W1 (après le prototype)

- `packages/terminal-engine` : `TmuxLauncher` (`tmux-cli.ts`, seul endroit qui enveloppe la commande), `trustPaths`, `EnginePathMapper`. Sans lanceur, comportement macOS inchangé (tests inchangés).
- `apps/desktop/src/main/wsl/` : `path-mapper.ts` (C:\ ⇄ /mnt/c, `\\wsl$\<distro>\`, UNC refusés, aucun chemin Linux vers le Renderer), `wsl-environment.ts` (détection WSL / distribution / tmux, sortie UTF-16), `wsl-engine.ts` (lanceur + erreur `WslSetupError` = `TMUX_NOT_FOUND` avec guide).
- Renderer : l'écran « tmux manquant » affiche le guide (commandes à exécuter soi-même ; TermHub n'installe rien). `TERMHUB_WSL_DISTRO` choisit la distribution (pas encore de sélecteur dans les réglages).
- Test fondateur du moteur via lanceur : `packages/terminal-engine/test/launcher.test.ts` (double de `wsl.exe` en local, vrai `wsl.exe` en CI : 2 sessions, commandes, fermeture complète, processus toujours vivants, ré-attachement par un nouveau moteur).

### Installation guidée (« Installer pour moi »)

`apps/desktop/src/main/wsl/wsl-installer.ts` (+ `wsl-install-runner.ts`, `WslInstallPanel.tsx`). Jamais au démarrage, jamais sans la confirmation de l'utilisateur (`confirm: true`, schéma strict) ; Ubuntu uniquement ; ne touche aucune distribution existante.

1. `wsl --install --no-launch -d Ubuntu` (avec UAC via PowerShell `-Verb RunAs` si WSL est absent). Code 3010/1641, ou échec de l'étape suivante juste après : « redémarrage nécessaire », mémorisé dans `<userData>/wsl-install-state.json` ; l'utilisateur clique sur « Continuer l'installation » après le redémarrage (rien ne reprend seul).
2. `ubuntu.exe install --root`, puis un utilisateur Linux nommé d'après le compte Windows et défini par défaut (sinon root reste par défaut).
3. `apt-get update` / `apt-get install -y tmux` en root.

Puis détection, démarrage du moteur et réconciliation. Hook de test : `TERMHUB_WSL_SETUP_FAKE=<problème>`.

Vérifié : logique (tests unitaires avec faux exécuteur), UI (Playwright macOS, hook), et **l'étape tmux contre un vrai `wsl.exe`** en CI. **Non vérifié** : l'installation depuis zéro de WSL/Ubuntu, l'UAC, le redémarrage (impossible sur un runner hébergé).

Limites W1 : agents (Claude/Codex), historique shell zsh, ouverture de chemins et notifications restent à faire (W2+) ; le shell par défaut est `bash -l` de la distribution.

## W2 — agents, historique shell, chemins (branche `windows-w2-agents-wsl`)

Décision utilisateur : W2 commencé avant la validation de W1 sur un Windows réel.

- **Agents Claude Code / Codex dans WSL** : `AgentEnvironment.launcher` (`packages/agents`). La détection (`findExecutable`, `--version`, `--help`) s'exécute derrière `wsl.exe -d <distro> --exec` ; le PATH est celui du shell de connexion de la distribution ; les installations Windows natives ne sont jamais utilisées ; le dossier ChatGPT.app n'est pas cherché. Le lancement/la reprise passent par tmux (donc dans WSL) avec le PATH de connexion (`baseSessionEnv`).
- **Shell par défaut** : le shell de la distribution (`getent passwd`, listé dans `/etc/shells`), bash sinon.
- **Historique** : zsh (ZDOTDIR privé, comme sur macOS) et **bash** (`bash --rcfile` qui reproduit un shell de connexion puis enregistre) ; les dossiers affichés sont convertis en chemins Windows. Limite bash : une commande que l'historique bash lui-même n'a pas gardée (`HISTCONTROL=ignorespace`/`ignoredups`) n'est pas enregistrée.
- **Chemins** : Cmd/Ctrl+clic sur `/mnt/c/…` → `C:\…`, `/home/…` et `~/…` → `\\wsl$\<distro>\…` (`wsl-terminal-path.ts`) ; plus d'extensions exécutables Windows en « révéler seulement ».
- **Skills / usage Claude** : lus dans le home WSL via `\\wsl$\…` ; l'usage Claude retrouve la transcription par le chemin Linux du dossier.
- **Git** : Git for Windows (`git.exe`) sur les dossiers Windows ; non installé = « Git indisponible » (lecture seule).

Vérifié : unités + tests réels bash (macOS) + doubles de `wsl.exe` ; en CI un vrai `wsl.exe` (WSL1) pour la détection des agents. **Non vérifié** : un vrai agent Claude/Codex dans WSL (nécessite un compte/une installation), bash 5 (celui d'Ubuntu) pour le hook d'historique, WSL2, l'interface sous Windows.
