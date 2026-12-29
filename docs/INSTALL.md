# Installer TermHub

Ce guide s'adresse aux utilisateurs de TermHub. La méthode recommandée est
**Homebrew** (installation, mises à jour et désinstallation en une commande) ;
le fichier `.dmg` reste disponible en alternative (§6). Les mainteneurs
trouveront la production et la publication des versions dans
[`RELEASING.md`](RELEASING.md).

Sous Windows (préversion) : voir [`INSTALL_WINDOWS.md`](INSTALL_WINDOWS.md).

## 1. Prérequis

| Élément | Exigence |
|---|---|
| Mac | Apple Silicon (M1 ou plus récent) **ou Intel** (un fichier par architecture, choisi automatiquement par Homebrew). |
| macOS | 13 Ventura ou plus récent (testé sur macOS 26). |
| Homebrew | Recommandé ([brew.sh](https://brew.sh)), version 6 ou plus récente. |
| tmux | Obligatoire. Installé automatiquement par Homebrew avec TermHub ; avec le DMG, voir §7. TermHub ne l'installe jamais lui-même. |
| Agents (facultatif) | Claude Code et/ou Codex CLI, installés et authentifiés par vos soins. Sans eux, les sessions shell fonctionnent normalement. |

Sur un Mac Intel récent, macOS 26 peut afficher une notification indiquant que
la prise en charge des apps pour Intel prendra fin : elle concerne la version
Intel de TermHub, qui fonctionne normalement sur ces Mac.

## 2. Installer avec Homebrew (recommandé)

Si Homebrew n'est pas installé (la commande `brew --version` échoue dans le
Terminal), installez-le avec la commande officielle de
[brew.sh](https://brew.sh), puis suivez les instructions « Next steps »
affichées à la fin :

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Installez ensuite TermHub :

```bash
brew install --cask aziz-dev-disign/termhub/termhub
```

- Le nom complet (`aziz-dev-disign/termhub/termhub`) ajoute le tap
  `aziz-dev-disign/termhub` et fait confiance **à ce seul cask** : depuis
  Homebrew 6, les taps tiers exigent une confiance explicite (`brew trust`), et
  `brew tap` suivi de `brew install --cask termhub` serait refusé.
- tmux est installé s'il est absent.
- L'application est placée dans `/Applications/TermHub.app`.

Passez ensuite au premier lancement (§3).

## 3. Premier lancement : autoriser une application non notarisée

TermHub n'est **pas encore signé avec un certificat Apple Developer ID ni
notarisé par Apple**. Il est signé avec un certificat auto-signé propre au
projet, toujours le même d'une version à l'autre (§4). Comme pour tout
téléchargement, Homebrew pose l'attribut de quarantaine sur l'application :
macOS bloque donc le **premier** lancement. C'est attendu ; la procédure
ci-dessous n'est à faire qu'une seule fois.

### Ce que vous voyez

En ouvrant TermHub, macOS affiche une alerte du type :

> **« TermHub » n'a pas été ouvert**
> Apple n'a pas pu confirmer que « TermHub » ne contenait pas de logiciel
> malveillant pouvant endommager votre Mac ou compromettre la confidentialité
> de vos données.

avec les boutons **Terminé** et **Placer dans la corbeille**. Cliquez sur
**Terminé** (pas sur la corbeille). Le libellé exact varie selon la version de
macOS. Depuis macOS 15 Sequoia, le Ctrl-clic → **Ouvrir** ne permet **plus**
de contourner ce blocage.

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

Les lancements suivants se font normalement, et les mises à jour installées par
`brew upgrade` conservent cette autorisation (§4).

### Méthode 2 : Terminal

```bash
xattr -dr com.apple.quarantine /Applications/TermHub.app
```

Cette commande retire l'attribut de quarantaine ; TermHub s'ouvre ensuite sans
alerte. Elle désactive pour cette copie la vérification de Gatekeeper : ne
l'utilisez que pour une copie de TermHub obtenue auprès d'une source de
confiance (le tap officiel ou la page des versions du dépôt).

### Si macOS indique que l'application « est endommagée »

Le message « TermHub est endommagé et ne peut pas être ouvert » signifie que la
copie a été modifiée ou mal transférée (la signature ne correspond plus). Ne
contournez pas ce message : réinstallez (`brew reinstall --cask termhub`) ou
téléchargez à nouveau le DMG.

## 4. Mettre à jour

TermHub **ne se met pas à jour tout seul**. Lorsqu'une nouvelle version est
publiée, il l'indique dans la barre d'état (« Update available ») avec la
commande à copier ; la vérification se règle dans **Settings → Updates**.

```bash
brew upgrade --cask termhub
```

- Homebrew quitte TermHub pendant la mise à jour : les sessions tmux
  continuent de tourner et sont rattachées au prochain lancement.
- **Autorisation Gatekeeper conservée** : chaque version est signée avec la
  même identité. Homebrew le vérifie (exigence de signature identique) et
  reporte sur la nouvelle version l'autorisation donnée au §3 : pas de nouvelle
  alerte.
- **Autorisations d'accès aux dossiers** (Documents, Bureau, Téléchargements…) :
  macOS les rattache à l'identité de signature de l'application. Avec une
  identité stable, elles sont conservées d'une version à l'autre.
  Les versions signées « ad hoc » (antérieures à la signature stable) avaient
  une identité différente à chaque build : en passant de l'une d'elles à une
  version signée de façon stable, macOS redemande une dernière fois ces
  autorisations, ainsi que l'autorisation du §3.

## 5. Désinstaller

1. Les sessions tmux sont **indépendantes** de l'application et continuent de
   tourner après la désinstallation. Pour les voir : `tmux -L termhub ls`.
   Pour toutes les arrêter (action destructive : les programmes en cours dans
   ces sessions sont interrompus et tout travail non enregistré est perdu) :

   ```bash
   tmux -L termhub kill-server
   ```

2. Supprimez l'application (vos données sont conservées) :

   ```bash
   brew uninstall --cask termhub
   ```

3. Pour supprimer aussi les données de TermHub (projets, historique des
   sessions, préférences ; vos dossiers de projet ne sont jamais touchés) :

   ```bash
   brew uninstall --zap --cask termhub
   ```

   `--zap` supprime `~/Library/Application Support/TermHub`,
   `~/Library/Preferences/app.termhub.desktop.plist` et
   `~/Library/Saved Application State/app.termhub.desktop.savedState`. Il
   n'arrête jamais les sessions tmux.

4. Facultatif : `brew untap aziz-dev-disign/termhub`.

## 6. Alternative : installer depuis le DMG

1. Sur la page des versions
   (<https://github.com/Aziz-dev-disign/termhub/releases>), téléchargez
   `TermHub-<version>-arm64.dmg` (Apple Silicon) ou
   `TermHub-<version>-x64.dmg` (Intel). En cas de doute : menu  → **À propos
   de ce Mac** (« Puce Apple » = arm64, « Processeur Intel » = x64).
2. Double-cliquez sur le fichier, faites glisser **TermHub** sur
   **Applications**, puis éjectez l'image disque.
3. Premier lancement : §3. tmux : §7.
4. Mise à jour : quittez TermHub (⌘Q ; les sessions tmux continuent),
   remplacez `/Applications/TermHub.app` par la nouvelle version, relancez.
   Un DMG téléchargé par le navigateur est mis en quarantaine à chaque fois :
   la procédure du §3 peut être redemandée à chaque mise à jour (Homebrew,
   lui, reporte l'autorisation).
5. Désinstallation : quittez TermHub, placez `/Applications/TermHub.app` dans
   la Corbeille ; données : `rm -rf ~/Library/Application\ Support/TermHub`
   (et, s'ils existent, les deux fichiers listés au §5).

## 7. tmux

TermHub s'appuie sur tmux pour que vos sessions de terminal survivent à la
fermeture de la fenêtre. Homebrew l'installe avec TermHub. Si tmux est absent
(installation par DMG), TermHub affiche un écran d'explication avec les
commandes à copier et un bouton **Check again** : installez tmux
(`brew install tmux`) pendant que TermHub est ouvert, puis cliquez sur ce
bouton, sans relancer l'application.

TermHub cherche tmux dans `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`,
puis dans le `PATH` de votre shell de connexion.

## 8. Données et sessions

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
  modifiée). La version de développement utilise son propre socket tmux
  (`termhub-dev`).

### Autorisations macOS

Les shells et les outils lancés dans TermHub s'exécutent « au nom » de
TermHub. Lorsqu'une commande accède pour la première fois à vos dossiers
Documents, Bureau, Téléchargements, à un volume amovible ou réseau, macOS peut
demander si **TermHub** peut y accéder. Le message l'explique : TermHub
lui-même ne lit pas ces dossiers, ce sont les commandes que vous lancez.
Vous pouvez modifier ces choix dans **Réglages Système → Confidentialité et
sécurité → Fichiers et dossiers**.

**Accès complet au disque (facultatif)** : si ces demandes vous gênent, vous
pouvez ajouter TermHub dans **Réglages Système → Confidentialité et sécurité →
Accès complet au disque**. C'est un simple confort, jamais requis : toutes les
commandes lancées dans TermHub hériteraient alors de cet accès. Ne l'accordez
que si vous en comprenez la portée.

## 9. Dépannage

| Symptôme | Cause probable et solution |
|---|---|
| « TermHub n'a pas été ouvert » / Apple n'a pas pu confirmer… | Application non notarisée : voir §3. |
| « TermHub est endommagé » | Copie altérée : réinstallez (§3). |
| `brew install` refuse de charger le cask (« untrusted tap ») | Utilisez le nom complet `aziz-dev-disign/termhub/termhub` (§2), ou `brew trust --cask aziz-dev-disign/termhub/termhub`. |
| macOS redemande l'accès aux dossiers après une mise à jour | Normal une seule fois en quittant une ancienne version signée « ad hoc » (§4). Si cela se répète, signalez-le. |
| Écran indiquant que tmux est nécessaire | tmux absent ou introuvable : voir §7, puis **Check again**. |
| Erreur de base de données dans la barre d'état | La base n'est jamais supprimée ni réécrite automatiquement. Consultez les paramètres de TermHub ; conservez une copie de `~/Library/Application Support/TermHub/termhub.db` avant toute action. |
| Une commande lancée dans TermHub n'a pas accès à un dossier | Vérifiez **Réglages Système → Confidentialité et sécurité → Fichiers et dossiers** (ou **Accès complet au disque**) pour TermHub. |
| Besoin des journaux | Lancez TermHub depuis le Terminal : `/Applications/TermHub.app/Contents/MacOS/TermHub`. Les journaux ne contiennent ni sortie de terminal ni secret. |
