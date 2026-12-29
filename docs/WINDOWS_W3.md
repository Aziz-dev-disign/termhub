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
- **Tests unitaires sous Windows** : le job est vert, mais parce que des
  fichiers sont exclus sur win32 dans `vitest.config.ts` : 6 suites exigeant un
  tmux hôte (couvertes par le workflow WSL) et 23 suites à fixtures POSIX
  (scripts `sh`, modes `0600`, `chmod`, `/bin/zsh`, `/Users/…`, `EBUSY`
  SQLite, groupes de processus). Ce n'est **pas** une preuve que ces chemins
  fonctionnent sur l'hôte Windows (git.exe, project-paths, app-protocol,
  ouverture de chemins, usage Claude) : à réécrire avec des fixtures Windows.
- **Signature** : `electron-builder.win.config.mjs` signe si `CSC_LINK` /
  `CSC_KEY_PASSWORD` existent (secrets `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`
  du workflow `windows-release.yml`) ; aucun certificat n'est fourni.
- **Publication** : `windows-release.yml` (manuel) construit l'installateur et
  l'attache à une release existante avec son SHA-256. winget/scoop : manifestes
  à écrire une fois une release Windows publiée (hash réel requis).
- **Non fait** : certificat Authenticode, manifestes winget/scoop, sélecteur de distribution dans
  les Réglages, Playwright sur Windows, session Claude/Codex réelle dans WSL.
