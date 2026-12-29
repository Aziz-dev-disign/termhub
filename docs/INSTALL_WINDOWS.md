# Installer TermHub sur Windows (préversion)

> **Préversion non vérifiée.** L'installateur a été construit, installé et
> lancé sur un runner Windows, et le moteur de terminal a passé le scénario
> fondateur sur un `wsl.exe` réel, mais **sur WSL1 seulement**. WSL2 et un poste
> Windows réel n'ont pas encore été testés. Ne l'utilisez pas pour du travail
> critique. [Signaler un problème](https://github.com/Aziz-dev-disign/termhub/issues).

Sous Windows, chaque session TermHub tourne dans **tmux à l'intérieur de WSL**
(Windows Subsystem for Linux). Pour la version macOS, voir
[`INSTALL.md`](INSTALL.md).

## 1. Prérequis

| Élément | Exigence |
|---|---|
| Windows | Windows 10 (version 2004 ou plus récente) ou Windows 11, 64 bits. |
| WSL | WSL avec une distribution Linux, de préférence **WSL2** et **Ubuntu**. TermHub peut l'installer pour vous (§3). |
| tmux | Obligatoire, **dans la distribution WSL**. TermHub peut l'y installer (§3). |
| Agents (facultatif) | Claude Code et/ou Codex CLI, installés et authentifiés **dans WSL** par vos soins. Les installations Windows natives ne sont pas utilisées. Sans eux, les sessions shell fonctionnent normalement. |

## 2. Télécharger et installer

1. Sur la page de la préversion
   (<https://github.com/Aziz-dev-disign/termhub/releases/tag/windows-preview-0.1.4>),
   téléchargez `TermHub-0.1.4-win-x64.exe` et, si vous voulez vérifier
   l'intégrité, `TermHub-0.1.4-win-x64.exe.sha256`.
2. Vérification (PowerShell), à comparer au contenu du fichier `.sha256` :

   ```powershell
   (Get-FileHash .\TermHub-0.1.4-win-x64.exe -Algorithm SHA256).Hash.ToLower()
   ```

3. Lancez l'installateur. Il s'installe **pour l'utilisateur courant, sans droits
   administrateur**, par défaut dans `%LOCALAPPDATA%\Programs\TermHub` (le dossier
   peut être changé dans l'assistant).

### Avertissement SmartScreen

L'installateur n'est **pas signé** (pas de certificat Authenticode). Windows
affiche « Windows a protégé votre ordinateur » : cliquez sur **Informations
complémentaires**, puis sur **Exécuter quand même**. Ne le faites que pour un
fichier téléchargé depuis la page officielle des versions du dépôt.

## 3. Premier lancement : WSL, Ubuntu et tmux

Au démarrage, TermHub vérifie WSL, une distribution et tmux. S'il manque
quelque chose, l'écran de configuration l'indique et propose :

- **Installer pour moi** : TermHub installe WSL et Ubuntu depuis Microsoft
  (quelques centaines de Mo), prépare Ubuntu avec un utilisateur Linux portant
  le nom de votre compte Windows, puis installe tmux. **Rien ne démarre avant
  votre confirmation.** Windows demande l'accord d'un administrateur (fenêtre
  UAC) et peut demander de **redémarrer** : redémarrez Windows, rouvrez TermHub
  et cliquez sur **Continuer l'installation**.
- ou les **commandes à copier** dans PowerShell, si vous préférez les exécuter
  vous-même :

  ```powershell
  wsl --install -d Ubuntu
  wsl -d Ubuntu -u root -- apt-get update
  wsl -d Ubuntu -u root -- apt-get install -y tmux
  ```

TermHub n'installe jamais un agent et ne touche jamais à son authentification.

### Choisir la distribution

Par défaut TermHub utilise Ubuntu, sinon la distribution WSL par défaut. Pour en
choisir une autre : **Réglages → Général → Distribution WSL**. Le choix
s'applique au **prochain lancement** ; les sessions en cours restent dans leur
distribution, rien n'est déplacé ni arrêté. La variable d'environnement
`TERMHUB_WSL_DISTRO` l'emporte sur ce réglage.

## 4. Raccourcis clavier

Un terminal garde les `Ctrl+lettre` (Ctrl+C interrompt, Ctrl+W efface un mot…).
Les raccourcis de TermHub sont donc en **Ctrl+Maj+touche** : par exemple
Ctrl+Maj+P (palette), Ctrl+Maj+N (nouvelle session), Ctrl+Maj+T (nouvel
onglet), Ctrl+Maj+D / Ctrl+Maj+E (diviser), Ctrl+Maj+W (fermer le panneau),
Ctrl+Maj+F (rechercher), Ctrl+Maj+C / Ctrl+Maj+V (copier / coller ; Ctrl+C copie
aussi quand du texte est sélectionné, sinon il interrompt). Ctrl+clic ouvre un
chemin affiché dans le terminal. La liste complète est dans **Réglages →
Raccourcis**.

## 5. Mettre à jour

TermHub **ne se met pas à jour tout seul**. Quand une version est publiée, il
l'indique et renvoie vers la page de la version : téléchargez le nouvel
installateur et lancez-le **par-dessus** la version actuelle. Vos projets et vos
sessions de terminal en cours sont conservés.

## 6. Désinstaller

1. Les sessions tmux sont **indépendantes** de l'application et continuent de
   tourner dans WSL après la désinstallation. Pour les voir :

   ```powershell
   wsl -d Ubuntu --exec tmux -L termhub ls
   ```

   Pour toutes les arrêter (action destructive : les programmes en cours sont
   interrompus et tout travail non enregistré est perdu) :

   ```powershell
   wsl -d Ubuntu --exec tmux -L termhub kill-server
   ```

2. **Paramètres → Applications → Applications installées → TermHub →
   Désinstaller.**
3. Pour supprimer aussi les données de TermHub (projets, historique, préférences ;
   vos dossiers de projet ne sont jamais touchés), supprimez le dossier
   `%APPDATA%\TermHub`.

TermHub n'enlève jamais WSL, Ubuntu ni tmux.

## 7. Données et sessions

- Données de l'application : `%APPDATA%\TermHub` (base SQLite `termhub.db`,
  configuration générée).
- Sessions de terminal : serveur tmux dédié (socket `termhub`) dans la
  distribution WSL. Vos sessions tmux personnelles ne sont jamais touchées.
- Quitter TermHub ne tue pas les sessions : elles sont rattachées au prochain
  lancement. Pour que WSL ne coupe pas la distribution quand plus rien n'y est
  attaché, TermHub laisse en arrière-plan **un processus `wsl.exe … sleep`
  masqué**, sans activité. C'est une atténuation, **pas une garantie** :
  `wsl --shutdown`, `wsl --terminate`, ou un redémarrage de Windows arrêtent
  tout. Après cela, les processus ne survivent pas : TermHub l'indique et
  propose une relance explicite.
- Vos fichiers Windows sont visibles dans WSL sous `/mnt/c/…` ; les chemins
  affichés dans le terminal s'ouvrent avec l'application Windows associée.
- Ouverture à la connexion Windows : **Réglages → Général → Ouvrir à la
  connexion** (application installée uniquement ; certains textes de ce
  réglage parlent encore de macOS).

## 8. Dépannage

| Symptôme | Cause probable et solution |
|---|---|
| « Windows a protégé votre ordinateur » | Installateur non signé : voir §2. |
| Écran « TermHub a besoin de WSL et de tmux » | WSL, la distribution ou tmux manque : voir §3, puis **Vérifier à nouveau**. |
| L'installation guidée demande de redémarrer | Normal pour activer WSL : redémarrez, rouvrez TermHub, **Continuer l'installation**. |
| « La distribution WSL ne démarre pas » | Testez dans PowerShell : `wsl -d Ubuntu --exec echo ok`. La virtualisation doit être activée dans le BIOS/UEFI pour WSL2. |
| Les sessions ont disparu après un redémarrage de Windows | WSL a été arrêté : les processus ne survivent pas à un redémarrage. Relancez-les depuis TermHub. |
| Un agent (Claude Code, Codex) n'est pas détecté | Il doit être installé **dans WSL** (et présent dans le `PATH` d'un shell de connexion de la distribution). |
| Besoin des journaux | Lancez `%LOCALAPPDATA%\Programs\TermHub\TermHub.exe` depuis un terminal. Les journaux ne contiennent ni sortie de terminal ni secret. |
