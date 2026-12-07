# Installer TermHub

Ce guide s'adresse aux personnes qui reçoivent TermHub sous forme de fichier
`.dmg`. La dernière section (« Mainteneurs ») explique comment produire ce
fichier.

## 1. Prérequis

| Élément | Exigence |
|---|---|
| Mac | Apple Silicon (M1 ou plus récent). Les Mac Intel ne sont pas encore pris en charge. |
| macOS | 13 Ventura ou plus récent (testé sur macOS 26). |
| tmux | Obligatoire. TermHub ne l'installe jamais lui-même (voir §4). |
| Agents (facultatif) | Claude Code et/ou Codex CLI, installés et authentifiés par vos soins. Sans eux, les sessions shell fonctionnent normalement. |

## 2. Installer l'application

1. Téléchargez `TermHub-<version>-arm64.dmg`.
2. Double-cliquez sur le fichier : une fenêtre s'ouvre avec l'icône TermHub
   et un raccourci vers le dossier **Applications**.
3. Faites glisser **TermHub** sur **Applications**.
4. Éjectez l'image disque (bouton d'éjection dans le Finder).

## 3. Premier lancement : autoriser une application non notarisée

La version actuelle de TermHub n'est **pas encore signée avec un certificat
Apple Developer ID ni notarisée par Apple** (signature « ad hoc »). macOS bloque
donc le premier lancement d'une copie téléchargée par un navigateur, une
messagerie ou AirDrop. C'est attendu ; la procédure ci-dessous n'est à faire
qu'une seule fois.

### Ce que vous voyez

En double-cliquant sur TermHub dans Applications, macOS affiche une alerte du
type :

> **« TermHub » n'a pas été ouvert**
> Apple n'a pas pu confirmer que « TermHub » ne contenait pas de logiciel
> malveillant pouvant endommager votre Mac ou compromettre la confidentialité
> de vos données.

avec les boutons **Terminé** et **Placer dans la corbeille**. Cliquez sur
**Terminé** (pas sur la corbeille). Le libellé exact varie selon la version de
macOS.

Depuis macOS 15 Sequoia, le Ctrl-clic (ou clic droit) → **Ouvrir** ne permet
**plus** de contourner ce blocage.

### Méthode 1 : Réglages Système (recommandée)

1. Essayez d'abord d'ouvrir TermHub une fois (l'alerte ci-dessus apparaît),
   puis cliquez sur **Terminé**.
2. Ouvrez **Réglages Système → Confidentialité et sécurité**.
3. Faites défiler jusqu'à la section **Sécurité** : un message indique que
   l'ouverture de « TermHub » a été bloquée. Cliquez sur **Ouvrir quand même**.
   Ce bouton n'apparaît que pendant environ une heure après la tentative
   d'ouverture : recommencez l'étape 1 s'il n'est pas visible.
4. Confirmez avec votre mot de passe ou Touch ID.
5. Relancez TermHub et, dans la nouvelle alerte, cliquez sur **Ouvrir**.

Les lancements suivants se font normalement.

### Méthode 2 : Terminal

Après avoir copié l'application dans Applications :

```bash
xattr -dr com.apple.quarantine /Applications/TermHub.app
```

Cette commande retire l'attribut de quarantaine posé par le navigateur ;
TermHub s'ouvre ensuite sans alerte. N'utilisez cette commande que pour une
copie de TermHub obtenue auprès d'une source de confiance.

### Si macOS indique que l'application « est endommagée »

Le message « TermHub est endommagé et ne peut pas être ouvert » signifie que la
copie a été modifiée ou mal transférée (la signature ne correspond plus). Ne
contournez pas ce message : supprimez l'application et téléchargez à nouveau
le DMG.

## 4. Installer tmux

TermHub s'appuie sur tmux pour que vos sessions de terminal survivent à la
fermeture de la fenêtre. Si tmux est absent, TermHub affiche un écran
d'explication avec les commandes à copier et un bouton **Check again** : vous
pouvez installer tmux pendant que TermHub est ouvert, puis cliquer sur ce
bouton, sans relancer l'application.

1. Si Homebrew n'est pas installé (la commande `brew --version` échoue dans le
   Terminal), installez-le avec la commande officielle de
   [brew.sh](https://brew.sh) :

   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```

   Suivez les instructions affichées à la fin (« Next steps ») pour ajouter
   Homebrew à votre `PATH`.

2. Installez tmux :

   ```bash
   brew install tmux
   ```

3. Dans TermHub, cliquez sur **Check again**.

TermHub cherche tmux dans `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`,
puis dans le `PATH` de votre shell de connexion.

## 5. Données et sessions

- Données de l'application : `~/Library/Application Support/TermHub`
  (base SQLite `termhub.db`, configuration tmux générée). Le dossier est en
  mode 0700 et la base en 0600.
- Sessions de terminal : serveur tmux dédié, socket `termhub`
  (`tmux -L termhub ls` pour les lister). Vos sessions tmux personnelles ne
  sont jamais touchées.
- Quitter TermHub ne tue pas les sessions : les programmes continuent de
  tourner et sont rattachés au prochain lancement. Après un redémarrage du
  Mac, les processus ne survivent pas : TermHub l'indique et propose une
  relance explicite.
- Si vous utilisiez auparavant la version de développement de TermHub, le
  premier lancement de l'application installée propose d'**importer** vos
  projets et sessions (copie ; la base de développement n'est jamais
  modifiée). La version de développement utilise désormais son propre socket
  tmux (`termhub-dev`).

### Autorisations macOS

Les shells et les outils lancés dans TermHub s'exécutent « au nom » de
TermHub. Lorsqu'une commande accède pour la première fois à vos dossiers
Documents, Bureau, Téléchargements, à un volume amovible ou réseau, macOS peut
demander si **TermHub** peut y accéder. Le message l'explique : TermHub
lui-même ne lit pas ces dossiers, ce sont les commandes que vous lancez.
Vous pouvez modifier ces choix dans **Réglages Système → Confidentialité et
sécurité → Fichiers et dossiers**.

## 6. Mettre à jour

1. Quittez TermHub (⌘Q). Vos sessions tmux continuent de tourner.
2. Remplacez `/Applications/TermHub.app` par la nouvelle version (glisser
   depuis le nouveau DMG, puis **Remplacer**).
3. Relancez TermHub : les données et les sessions en cours sont conservées.
   Tant que l'application n'est pas notarisée, la procédure du §3 peut être
   demandée à nouveau.

## 7. Désinstaller

1. Quittez TermHub (⌘Q).
2. Les sessions tmux sont **indépendantes** de l'application et continuent de
   tourner. Pour les voir : `tmux -L termhub ls`. Pour toutes les arrêter
   (action destructive : les programmes en cours dans ces sessions sont
   interrompus et tout travail non enregistré est perdu) :

   ```bash
   tmux -L termhub kill-server
   ```

3. Supprimez l'application : `/Applications/TermHub.app` → Corbeille.
4. Supprimez les données (projets, historique des sessions ; vos dossiers de
   projet ne sont jamais touchés) :

   ```bash
   rm -rf ~/Library/Application\ Support/TermHub
   ```

5. Facultatif, s'ils existent : `~/Library/Preferences/app.termhub.desktop.plist`
   et `~/Library/Saved Application State/app.termhub.desktop.savedState`.

## 8. Dépannage

| Symptôme | Cause probable et solution |
|---|---|
| « TermHub n'a pas été ouvert » / Apple n'a pas pu confirmer… | Application non notarisée : voir §3. |
| « TermHub est endommagé » | Copie altérée : retéléchargez le DMG (§3). |
| Écran indiquant que tmux est nécessaire | tmux absent ou introuvable : voir §4, puis **Check again**. |
| L'application ne démarre pas sur un Mac Intel | Seuls les Mac Apple Silicon sont pris en charge pour l'instant. |
| Erreur de base de données dans la barre d'état | La base n'est jamais supprimée ni réécrite automatiquement. Consultez les paramètres de TermHub ; conservez une copie de `~/Library/Application Support/TermHub/termhub.db` avant toute action. |
| Une commande lancée dans TermHub n'a pas accès à un dossier | Vérifiez **Réglages Système → Confidentialité et sécurité → Fichiers et dossiers** (ou **Accès complet au disque**) pour TermHub. |
| Besoin des journaux | Lancez TermHub depuis le Terminal : `/Applications/TermHub.app/Contents/MacOS/TermHub`. Les journaux ne contiennent ni sortie de terminal ni secret. |

## 9. Mainteneurs : produire le DMG

### Build local (signature ad hoc)

Depuis la racine du dépôt (Mac Apple Silicon, Node ≥ 22.12, dépendances
installées avec `npm install`) :

```bash
npm run dist
```

Étapes : build de production (`npm run build`), préparation d'un dossier
d'application minimal (`dist/app`, `scripts/packaging/stage-app.mjs` :
uniquement le build et les modules chargés à l'exécution, `better-sqlite3` et
`zod`), packaging par electron-builder
(`apps/desktop/electron-builder.config.mjs`), puis vérification
(`npm run dist:verify`).

Résultat : `release/TermHub-<version>-arm64.dmg` et
`release/mac-arm64/TermHub.app` (dossiers `dist/` et `release/` ignorés par
Git). Le premier build télécharge l'archive officielle d'Electron (somme de
contrôle vérifiée, mise en cache dans `~/Library/Caches/electron`) et l'outil
de création de DMG.

`npm run dist:verify` contrôle : signature (`codesign --verify --deep
--strict`), entitlements (uniquement `com.apple.security.cs.allow-jit`),
fuses Electron (docs/SECURITY.md §18), intégrité ASAR, `Info.plist`, seul le
module natif hors de l'archive, architecture arm64.

Le build ad hoc n'active **pas** le hardened runtime : avec une signature ad
hoc, la validation des bibliothèques du hardened runtime refuse de charger
Electron Framework (pas d'identifiant d'équipe) et l'application ne démarre
pas. Le seul contournement serait l'entitlement
`disable-library-validation`, interdit par docs/SECURITY.md §18. Le hardened
runtime est activé automatiquement avec une signature Developer ID.

Tester le build sans toucher à vos vraies données ni à vos vraies sessions :

```bash
TERMHUB_TMUX_SOCKET=termhub-smoke \
  release/mac-arm64/TermHub.app/Contents/MacOS/TermHub --user-data-dir="$(mktemp -d)"
# après avoir quitté TermHub :
tmux -L termhub-smoke ls; tmux -L termhub-smoke kill-server
```

### Signature Developer ID et notarisation

Rien n'est à modifier dans le dépôt : tout s'active par variables
d'environnement, et aucun secret n'est jamais enregistré dans le dépôt.

1. Prérequis : un compte Apple Developer, le certificat **Developer ID
   Application** installé dans le trousseau de session, Xcode Command Line
   Tools.
2. Enregistrez une fois les identifiants de notarisation dans le trousseau
   (mot de passe spécifique à l'app généré sur appleid.apple.com) :

   ```bash
   xcrun notarytool store-credentials termhub-notary \
     --apple-id "<adresse Apple ID>" --team-id "<TEAMID>"
   ```

3. Construisez :

   ```bash
   CSC_NAME="<Nom> (<TEAMID>)" APPLE_KEYCHAIN_PROFILE=termhub-notary npm run dist
   ```

   - `CSC_NAME` : nom du certificat sans le préfixe « Developer ID
     Application: ». Alternative : `CSC_LINK` (fichier `.p12`) et
     `CSC_KEY_PASSWORD`.
   - `APPLE_KEYCHAIN_PROFILE` : profil créé à l'étape 2 (`APPLE_KEYCHAIN`
     facultatif pour un autre trousseau).
   - Effets : hardened runtime activé, application signée Developer ID,
     notarisée et agrafée (staple) par electron-builder, DMG signé. Si
     l'identité est introuvable, le build **échoue** (pas d'application
     non signée par erreur). `APPLE_KEYCHAIN_PROFILE` sans `CSC_NAME`/`CSC_LINK`
     est refusé.

4. Facultatif mais recommandé : notariser aussi le DMG, pour un premier
   lancement sans réseau :

   ```bash
   xcrun notarytool submit release/TermHub-<version>-arm64.dmg \
     --keychain-profile termhub-notary --wait
   xcrun stapler staple release/TermHub-<version>-arm64.dmg
   ```

5. Vérifications :

   ```bash
   npm run dist:verify
   spctl --assess -vv --type execute release/mac-arm64/TermHub.app
   # attendu : accepted, source=Notarized Developer ID
   xcrun stapler validate release/mac-arm64/TermHub.app
   ```

Une fois la notarisation en place, la procédure du §3 disparaît pour les
utilisateurs : mettez ce guide à jour en conséquence.
