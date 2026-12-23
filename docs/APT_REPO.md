# Dépôt APT de TermHub (préparation)

**Statut : préparation.** Ce document décrit l'outillage pour publier et
utiliser un dépôt APT une fois le paquet Linux vérifié sur une vraie machine
(voir `docs/LINUX_SUPPORT_EVALUATION.md`, lot L1). Ne pas publier ce dépôt ni
communiquer la commande d'installation ci-dessous avant d'avoir franchi L1 :
publier un dépôt signé pour une application non vérifiée serait trompeur.

## 1. Pourquoi un dépôt signé

`apt install termhub` suppose que `apt` puisse vérifier l'authenticité des
paquets avant de les installer. Cela passe par un fichier `Release`/`InRelease`
signé par une clé GPG que l'utilisateur importe une fois ; tant qu'il n'a pas
cette clé, `apt update` refuse le dépôt. La clé doit rester **stable dans le
temps** : la changer invalide la confiance de tous les utilisateurs déjà
configurés (ils devraient réimporter la nouvelle clé à la main).

## 2. Mise en place (une seule fois, par le mainteneur)

1. Générer la clé de signature (sur votre machine, jamais en CI) :
   ```bash
   scripts/release/create-apt-signing-key.sh
   ```
   Le script explique les étapes suivantes à l'écran : il écrit la clé
   **publique** dans `packaging/apt-termhub/termhub-archive-keyring.gpg`
   (à committer) et un export temporaire de la clé **privée** que vous collez
   vous-même dans les secrets du dépôt GitHub — jamais transmis ailleurs.
2. Dans les réglages du dépôt GitHub (`Settings > Secrets and variables >
   Actions`), ajouter :
   - `APT_GPG_PRIVATE_KEY` : le contenu de l'export temporaire.
   - `APT_GPG_KEY_ID` : l'identifiant de clé affiché par le script.
3. Supprimer l'export temporaire (`packaging/apt-termhub/.private-key-export.asc`)
   et sauvegarder la clé (dossier `packaging/apt-termhub/.gnupg/`, tous deux
   ignorés par git) dans un gestionnaire de mots de passe, hors de cette
   machine.
4. Activer GitHub Pages pour le dépôt : `Settings > Pages > Source: GitHub
   Actions`.
5. Committer et pousser `packaging/apt-termhub/termhub-archive-keyring.gpg`.

## 3. Publier une version

Après une publication GitHub Release contenant le `.deb` (lot L1/L2 du plan
Linux), déclencher manuellement le workflow **APT repository publish
(preparation)** (`workflow_dispatch`, onglet Actions), en indiquant le tag de
la release (ex. `v0.2.0`). Le workflow :

1. télécharge le `.deb` de cette release ;
2. construit l'arborescence APT (`scripts/release/build-apt-repo.sh`) :
   `Packages`, `Release`, `Release.gpg`, `InRelease` ;
3. publie le résultat sur GitHub Pages.

Rien ne se publie automatiquement à chaque release : ce déclenchement reste
une action manuelle explicite, comme le reste du processus de publication
(`docs/RELEASING.md`).

## 4. Utilisation (une fois publié et vérifié — pas encore valable)

```bash
curl -fsSL https://<org>.github.io/termhub/termhub-archive-keyring.gpg \
  | sudo gpg --dearmor -o /usr/share/keyrings/termhub-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/termhub-archive-keyring.gpg] \
  https://<org>.github.io/termhub stable main" \
  | sudo tee /etc/apt/sources.list.d/termhub.list
sudo apt update
sudo apt install termhub
```

`<org>` est à remplacer par l'organisation/compte GitHub réel une fois les
Pages activées (§2.4) ; l'URL exacte dépend du nom du dépôt GitHub Pages.

## 5. Rotation de la clé

Si la clé privée est compromise ou expire (3 ans par défaut, voir
`create-apt-signing-key.sh --days`) : générer une nouvelle clé avec le même
script (il refuse d'écraser une clé existante : déplacer ou supprimer
`packaging/apt-termhub/.gnupg/` d'abord, en connaissance de cause), mettre à
jour les secrets GitHub, republier le dépôt, et prévenir les utilisateurs
qu'ils doivent réimporter la nouvelle clé publique (la commande du §4,
relancée).
