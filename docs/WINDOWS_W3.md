# Windows — lot W3 (installateur, raccourcis, persistance)

État au 2026-12-29. **Windows n'est pas déclaré supporté** : le scénario
fondateur (CLAUDE.md §12) n'a pas été exécuté sur WSL2 ni sur un poste Windows
réel (les runners GitHub n'offrent que WSL1).

## Livré et vérifié

| Sujet | Résultat |
| --- | --- |
| Installateur NSIS (`npm run dist:win`) | Construit sur runner Windows : `TermHub-<version>-win-x64.exe` (~125 Mo), non signé. |
| Installation silencieuse (`/S`) | `%LOCALAPPDATA%\Programs\TermHub\TermHub.exe` présent. |
| Lancement de l'app installée | Reste vivante 20 s, crée `termhub.db` (SQLite natif + ASAR intact), sans WSL2 disponible. |
| Raccourcis Windows/Linux | Ctrl+Maj+touche (Ctrl+, / Ctrl+PgUp/PgDn pour les touches inutilisées par un shell). `Ctrl+lettre` seul n'est jamais intercepté (Ctrl+C = SIGINT). Tests unitaires. |
| Menu natif hors macOS | Aucun accélérateur enregistré (sinon Ctrl+C/W/V seraient pris avant le terminal). Tests unitaires. |
| Avis de mise à jour | Hors macOS : pas de commande Homebrew, renvoi vers la page de la version / l'installateur. |
| Ouverture à la connexion | Windows : clé Run (`setLoginItemSettings`), uniquement app installée. |
| Persistance WSL | Un `wsl.exe -d <distro> --exec sleep` détaché garde la distribution allumée après la fermeture de TermHub ; réutilisé aux lancements suivants (pid vérifié). Testé contre un vrai `wsl.exe` (WSL1). |

## Limites connues

- **Persistance** : le keepalive est une atténuation, pas une garantie.
  `wsl --terminate` / `wsl --shutdown`, ou un redémarrage de Windows, arrêtent
  tout. À valider sur WSL2 réel (l'idle de WSL2 n'est pas reproductible sur un runner WSL1).
- **Tests unitaires sous Windows** : le job `unit-tests` reste rouge
  (`continue-on-error`). Les suites qui exigent un tmux hôte sont exclues sur
  win32 (`vitest.config.ts`, couvertes par le workflow WSL). Restent ~24 fichiers
  qui supposent POSIX : modes de fichiers `0600/0700`, `chmod`, `/bin/zsh`,
  chemins `/Users/…`, `EBUSY` à la suppression de SQLite, localisation de `git`.
  À corriger fichier par fichier (certains peuvent révéler de vrais écarts, p. ex. `project-paths`).
- **Non fait** : signature Authenticode (certificat requis), publication de
  l'installateur (release GitHub, winget/scoop), sélecteur de distribution dans
  les Réglages, Playwright sur Windows, session Claude/Codex réelle dans WSL.
