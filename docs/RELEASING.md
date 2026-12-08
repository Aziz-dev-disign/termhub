# Publier une version de TermHub (mainteneurs)

Distribution : DMG par architecture (Apple Silicon `arm64`, Intel `x64`) publiés
comme assets d'une **GitHub Release** `vX.Y.Z` du dépôt public
`Aziz-dev-disign/termhub`, et **tap Homebrew** `Aziz-dev-disign/homebrew-termhub`
(cask `termhub`, source dans `packaging/homebrew-termhub/`). Guide utilisateur :
[`INSTALL.md`](INSTALL.md).

Rien n'est publié sans une commande explicite (`npm run release -- --publish`).

## 1. Une seule fois : l'identité de signature stable

Sans compte Apple Developer, une signature « ad hoc » donne à chaque build une
identité de code différente (exigence désignée `cdhash H"…"`) : macOS redemande
les autorisations d'accès aux dossiers (TCC) après chaque mise à jour, et
Homebrew ne peut pas reporter l'autorisation Gatekeeper lors de
`brew upgrade` (il ne le fait que si l'exigence de signature de l'ancienne
version est satisfaite par la nouvelle). Toutes les versions sont donc signées
avec **un même certificat auto-signé** ; l'exigence désignée devient :

```
identifier "app.termhub.desktop" and certificate leaf = H"<SHA-1 du certificat>"
```

### Créer l'identité

```bash
scripts/release/create-signing-identity.sh --backup ~/termhub-signing.p12
```

- Génère (avec `/usr/bin/openssl`, dans un dossier temporaire privé supprimé
  ensuite) une clé RSA 3072 et un certificat auto-signé
  « TermHub Self-Signed Code Signing » : usage étendu **codeSigning**
  uniquement, pas d'autorité de certification, validité 10 ans.
- L'importe dans le **trousseau de session** (par défaut ; `--keychain <fichier>`
  pour un autre) en autorisant `/usr/bin/codesign` à utiliser la clé sans
  invite.
- `--backup` écrit une sauvegarde `.p12` protégée par un mot de passe demandé
  dans le Terminal. **Conservez-la hors du Mac** (gestionnaire de mots de
  passe) : perdre la clé impose une nouvelle identité, et chaque utilisateur
  reverrait une fois les alertes de macOS. Sans `--backup` : Trousseaux d'accès
  → Mes certificats → « TermHub Self-Signed Code Signing » → Exporter.
- Refuse de s'exécuter si une identité du même nom existe déjà (ne jamais la
  régénérer).
- Restauration sur un autre Mac :
  `security import ~/termhub-signing.p12 -k ~/Library/Keychains/login.keychain-db -T /usr/bin/codesign`.

Vérification : `security find-identity -p codesigning` liste l'identité avec
`(CSSMERR_TP_NOT_TRUSTED)`. C'est **attendu** et suffisant :

- `codesign` signe avec un certificat non approuvé (vérifié) ; **aucun réglage
  de confiance** (`security add-trusted-cert`) n'est nécessaire, ni sur le Mac
  du mainteneur ni chez les utilisateurs. Ne l'ajoutez pas : un certificat
  approuvé deviendrait « valide » pour la recherche d'identités
  d'electron-builder, sans aucun bénéfice.
- electron-builder ne liste que les identités **valides** : il ne trouverait
  pas celle-ci. La configuration contourne donc sa recherche : l'identité est
  résolue en SHA-1 par `scripts/packaging/signing.mjs` puis passée
  explicitement à `@electron/osx-sign` (`mac.sign` personnalisé).
- `codesign` ne trouve une identité que dans un trousseau de la **liste de
  recherche** (`security list-keychains -d user`) ; le trousseau de session y
  est toujours. Pour un trousseau dédié : `TERMHUB_SIGNING_KEYCHAIN=<fichier>`,
  après l'avoir ajouté à la liste et déverrouillé.

Pas de hardened runtime avec cette signature : la validation des bibliothèques
exige un identifiant d'équipe (Team ID) que seuls les certificats Apple
portent ; sans lui, Electron Framework ne se charge pas (même raison que pour
l'ad hoc, `SECURITY.md` §18b/§18c). Fuses et intégrité ASAR sont inchangés.

## 2. Une seule fois : GitHub CLI et dépôt du tap

```bash
brew install gh
gh auth login            # GitHub.com, HTTPS, navigateur
gh auth status
```

Créer le dépôt du tap (public, nom imposé par `brew tap` :
`homebrew-<nom>`), puis y copier le contenu de `packaging/homebrew-termhub/` :

```bash
gh repo create Aziz-dev-disign/homebrew-termhub --public \
  --description "Homebrew tap for TermHub"
git clone https://github.com/Aziz-dev-disign/homebrew-termhub.git ~/homebrew-termhub
cp -R packaging/homebrew-termhub/. ~/homebrew-termhub/
```

Ne poussez le cask qu'après la première publication (§4) : avant, il contient
des sommes de contrôle nulles.

## 3. Construire

```bash
export TERMHUB_SIGNING_IDENTITY="TermHub Self-Signed Code Signing"
npm run dist            # arm64 + x64 ; ou dist:arm64 / dist:x64
```

`scripts/packaging/dist.mjs`, pour chaque architecture : `stage-app.mjs --arch`
(dossier minimal `dist/app`, seul le binaire natif `better-sqlite3` de
l'architecture est conservé), electron-builder (`TERMHUB_BUILD_ARCH`), puis
`verify-app.mjs --arch`. Résultat : `release/TermHub-X.Y.Z-arm64.dmg`,
`release/TermHub-X.Y.Z-x64.dmg`, `release/mac-arm64/TermHub.app`,
`release/mac/TermHub.app`. Le premier build x64 télécharge l'archive Electron
x64 officielle (somme vérifiée, cache `~/Library/Caches/electron`).

`npm run dist:verify` contrôle, pour chaque application : signature
(`codesign --verify --deep --strict`), mode de signature et hardened runtime,
exigence désignée (identifiant + certificat en signature stable), entitlements
(`allow-jit` seul), fuses, intégrité ASAR, `Info.plist`, un seul module natif
(hors archive, de la bonne architecture), et l'architecture de **tous** les
fichiers Mach-O.

Test de fumée isolé (userData temporaire, socket tmux `termhub-smoke-<pid>`,
jamais les vraies données ni le vrai socket) :

```bash
node scripts/packaging/smoke-app.mjs --arch arm64
node scripts/packaging/smoke-app.mjs --arch x64     # sous Rosetta 2 sur Apple Silicon
```

Il vérifie : base créée, réconciliation, client tmux rattaché à une session
existante au second lancement, session toujours vivante après la fermeture.
Sous Rosetta, le premier lancement d'un nouveau build x64 peut prendre plus
d'une minute (traduction d'Electron), et macOS 26 peut afficher une
notification « fin de prise en charge des apps Intel » : limitez ces
lancements au nécessaire. Ne lancez jamais un build de `release/` sans
`--user-data-dir=<dossier temporaire>` et un `TERMHUB_TMUX_SOCKET` isolé.

## 4. Publier

1. Mettre la version dans `apps/desktop/package.json` (`X.Y.Z`, sans suffixe),
   committer, pousser la branche publiée.
2. Répétition (rien n'est publié) :

   ```bash
   npm run release
   ```

   Contrôles : arbre Git propre, tag `vX.Y.Z` absent en local et sur `origin`,
   `HEAD` présent sur une branche distante, identité de signature définie.
   Puis build des deux DMG, SHA-256, `release/release-notes-vX.Y.Z.md`
   (squelette à compléter, jamais écrasé ensuite) et aperçu du cask
   `release/termhub.rb`.
3. Compléter les notes, puis publier :

   ```bash
   npm run release -- --publish --skip-build
   ```

   Exige en plus `gh` authentifié ; refuse si un contrôle échoue. Exécute
   `gh release create vX.Y.Z <les deux DMG> --target <HEAD> --notes-file …`
   (le tag est créé par GitHub sur ce commit) puis régénère
   `packaging/homebrew-termhub/Casks/termhub.rb` (version, deux SHA-256).
   `--allow-ad-hoc` permet une publication non signée de façon stable
   (déconseillé).
4. Committer le cask régénéré dans ce dépôt, puis dans le tap :

   ```bash
   cp packaging/homebrew-termhub/Casks/termhub.rb ~/homebrew-termhub/Casks/
   cd ~/homebrew-termhub && git add -A && git commit -m "termhub X.Y.Z" && git push
   ```

Noms d'assets stables : `TermHub-X.Y.Z-arm64.dmg`, `TermHub-X.Y.Z-x64.dmg`
(le cask et l'avis de mise à jour de l'application en dépendent). Les tags
non conformes `vX.Y.Z`, brouillons et pré-versions sont ignorés par l'avis de
mise à jour.

## 5. Vérifier une version publiée

```bash
brew update
brew install --cask aziz-dev-disign/termhub/termhub     # ou : brew upgrade --cask termhub
brew audit --cask --strict --online aziz-dev-disign/termhub/termhub
codesign -d -r- /Applications/TermHub.app
# attendu : identifier "app.termhub.desktop" and certificate leaf = H"<SHA-1 de l'identité>"
```

`brew audit` est une commande « développeur » de Homebrew (elle active le mode
développeur ; `brew developer off` pour le désactiver) et exige que le cask
soit approuvé (`brew trust`). Avant publication, seule l'erreur « livecheck /
URL 404 » est attendue en mode `--online` ; les taps tiers ne sont pas soumis à
l'exigence de notarisation de `homebrew/cask`.

## 6. Signature Developer ID et notarisation (plus tard)

Rien à modifier dans le dépôt : tout s'active par variables d'environnement,
sans secret dans le dépôt (et `TERMHUB_SIGNING_IDENTITY` ne doit pas être
défini en même temps).

1. Prérequis : compte Apple Developer, certificat **Developer ID Application**
   dans le trousseau de session, Xcode Command Line Tools.
2. Identifiants de notarisation (mot de passe spécifique à l'app) :

   ```bash
   xcrun notarytool store-credentials termhub-notary \
     --apple-id "<adresse Apple ID>" --team-id "<TEAMID>"
   ```

3. Construire :

   ```bash
   CSC_NAME="<Nom> (<TEAMID>)" APPLE_KEYCHAIN_PROFILE=termhub-notary npm run dist
   ```

   Hardened runtime activé, signature Developer ID, notarisation et agrafage
   par electron-builder, DMG signé. Identité introuvable : le build échoue.
   `APPLE_KEYCHAIN_PROFILE` sans `CSC_NAME`/`CSC_LINK` est refusé.
4. Vérifier : `npm run dist:verify`, puis
   `spctl --assess -vv --type execute release/mac-arm64/TermHub.app`
   (attendu : `accepted, source=Notarized Developer ID`).

Passer au Developer ID change l'identité de signature : une seule fois, macOS
redemandera les autorisations et Homebrew signalera « signer changed ». Mettre
alors `INSTALL.md` §3 à jour (la procédure de premier lancement disparaît).
