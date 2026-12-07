# Phase 9 — Sécurité, tests et stabilisation

**Date :** 2026-12-07 · **Statut :** En validation (en attente de l'utilisateur)

## Décisions de l'utilisateur
1. **Plantage de l'interface** : rechargement automatique, limité. Au 3ᵉ plantage en moins de 60 s, un dialogue natif propose « Reload » ou « Quit ». tmux n'est jamais tué.
2. **e2e en parallèle** (`workers: 3`) : retenus seulement si 3 passes complètes en parallèle sont aussi stables qu'en série. Ils sont retenus.
3. **Fuses Electron et hardened runtime** : appliqués en Phase 10. Leurs valeurs exactes sont documentées (`docs/SECURITY.md` §18).
4. **Identité visuelle** (demande en cours de phase) : l'icône et le logo fournis sont intégrés.

## Audit de sécurité
Un audit indépendant a été mené en lecture seule. Chaque constat est appuyé par une preuve `fichier:ligne`.

**Résultat** : aucun constat critique ni élevé, 1 moyen, 9 faibles et 9 informatifs.

**Vérifié conforme** :
- fenêtre isolée (sandbox, isolation du contexte, pas de Node dans le renderer) et protocole `app://` protégé contre la sortie du dossier ;
- les 33 canaux IPC passent tous par la vérification de l'émetteur, puis Zod, puis un mapping d'erreurs fixe ;
- le preload expose exactement le contrat, rien de générique ;
- les commandes sont passées en argv, jamais via un shell, avec délais et arrêt du groupe de processus ;
- jamais de `kill-server`, jamais d'action sur une session tmux non gérée ;
- les fichiers de données sont en 0600 ;
- toute action destructive est confirmée.

| Constat | Correction |
|---|---|
| **M1** : le `git status` automatique pouvait exécuter un programme déclaré par un dépôt piégé (filtres clean/smudge/process, sous-modules) | Chaque filtre configuré est d'abord lu, ce qui n'exécute rien, puis neutralisé (`-c filter.X.clean= …`, `required=false`). Les sous-modules sont ignorés. Un nom de filtre impossible à neutraliser donne un état d'erreur et `git status` n'est pas lancé. **Faille supplémentaire trouvée en corrigeant** : le téléchargement automatique d'objets d'un clone partiel lançait aussi un programme ; il est bloqué (`GIT_ALLOW_PROTOCOL=''`, `GIT_NO_LAZY_FETCH=1`). **Preuve** : 7 tests à fichier témoin ; sans la correction, les 7 échouent. |
| **L1** : une requête IPC très imbriquée faisait lever une exception à Zod | Avant Zod, la profondeur et la taille sont bornées (64 niveaux, 20 000 valeurs). Tout échec de validation devient un `VALIDATION_ERROR` propre, journalisé sans son contenu. |
| **L2** : `projects:delete` n'exigeait pas de confirmation côté Main | `confirm: true` est obligatoire, comme pour les autres actions destructives. |
| **L3** : des chemins et des lignes de commande tmux pouvaient atteindre les journaux | Les messages d'erreur sont expurgés (`<path>`, plus de ligne de commande) et les erreurs tmux n'incluent plus la commande. |
| **L4** : tmux et les shells héritaient des variables internes (`TERMHUB_*`, `ELECTRON_*`, `npm_*`, `NODE_OPTIONS`…) | Ces variables sont retirées ; l'environnement de l'utilisateur est conservé. |
| **L6** : une navigation bloquée ouvrait l'URL dans le navigateur | Elle est seulement refusée, et seul le schéma de l'URL est journalisé. |
| **L8** : nombre illimité de clients terminal par fenêtre | Plafond de 32 (l'interface en utilise au plus 4) ; au-delà, l'erreur `TOO_MANY_CLIENTS`. |
| **L9a** : permissions du dossier de données | Il est remis en 0700 au démarrage. |
| **L9b** : rapports de plantage contenant du texte de terminal ? | Vérifié : aucun rapport n'est écrit (dossier `Crashpad` vide après un vrai plantage). |
| Informatifs | Tous les schémas IPC sont stricts. La CSP ajoute `form-action 'none'`, `frame-src 'none'` et `worker-src 'self'`. Une garde globale s'applique à tout nouveau contenu web. Le message « tmux introuvable » ne contient plus le PATH. |

**Reporté en Phase 10** (application packagée uniquement) :
- **L5** : les variables `TERMHUB_*` de test restent lues dans l'application packagée ;
- **L7** : les outils de développement restent disponibles dans l'application packagée ;
- les fuses, la signature et la notarisation.

**Risques acceptés** :
- I3 : le lien OSC 8 de xterm peut afficher un dialogue, mais rien ne s'ouvre ;
- I6 : `$SHELL` n'est pas validé pour les sessions tmux ;
- n'importe quel processus du même utilisateur peut piloter le socket tmux (inhérent à tmux).

**Dépendances** : aucune vulnérabilité dans ce qui est livré avec l'application. Deux alertes ne concernent que des outils de développement et sont justifiées (§17) : `tar` et `esbuild`.

## Résilience
- **Plantage de l'interface** (`main/lifecycle/renderer-recovery.ts`, politique pure, 15 tests unitaires) :
  - les clients tmux sont toujours libérés d'abord, sans être tués ;
  - aux 1ᵉʳ et 2ᵉ plantages, la fenêtre se recharge ;
  - au 3ᵉ plantage en moins de 60 s, le dialogue « Reload » / « Quit » s'affiche ;
  - aucune action pendant l'arrêt de l'application ; jamais de rechargement en boucle.
- **Nouveaux tests e2e** (`tests/e2e/phase9-resilience.spec.ts`) :
  - plantage de l'interface en split view : rattachement aux mêmes sessions (même PID), sortie intacte, saisie fonctionnelle, un seul client par session ;
  - 3 plantages, puis « Reload » ou « Quit » : après « Quit », tmux et les processus continuent, et la relance rattache les sessions ;
  - **SIGKILL de Main** : sessions et processus survivent ; la base s'ouvre (fichier WAL présent), les sessions se rattachent, sans doublon ni perte ;
  - dossier de travail ou de projet en `chmod 000` : la création est refusée et rien n'est lancé ; une session déjà active survit ;
  - **rafale de 50 Mo** : l'autre volet répond en 97 à 152 ms ; l'historique est borné sans perte dans la partie conservée ; la mémoire revient à son niveau initial ; l'interface ne plante pas.
- **tmux indisponible** (e2e `phase9-security.spec.ts`) :
  - l'application démarre, l'affiche clairement et les projets restent utilisables ;
  - les actions de session sont refusées par `TMUX_NOT_FOUND`.
  - Ce test utilise le point d'entrée `TERMHUB_TMUX_PATH`, réservé aux tests et ignoré dans l'application packagée.

## Tests de non-régression sécurité
- **Unitaires** : vérification de l'émetteur, `app://` (y compris les traversées encodées), durcissement et navigation, bornes IPC, journaux sans chemin ni ligne de commande, plafond de clients, environnement tmux, contrat strict.
- **e2e** (`tests/e2e/phase9-security.spec.ts`) :
  - CSP présente et script en ligne refusé ;
  - 8 URL de traversée jamais servies ;
  - navigation et `window.open` bloqués, sans aucune ouverture externe ;
  - fenêtre étrangère refusée (`FORBIDDEN_SENDER`) ;
  - suppression sans confirmation, clé en trop, requête imbriquée, écriture trop longue et redimensionnement hors bornes refusés ;
  - dossier de données remis en 0700 ;
  - tmux indisponible.

## Matrice de tests
`docs/TEST_MATRIX.md` : sur 36 exigences de test du plan et de CLAUDE.md, **35 sont couvertes** et une ne s'applique plus (node-pty, remplacé par les tests d'intégration tmux en mode contrôle). Il ne reste aucune lacune.

## Régression trouvée grâce aux e2e en parallèle, et corrigée
Les schémas devenus stricts refusaient la relecture d'une configuration de démarrage shell enregistrée en base (`{ mode, command: undefined }`). Une session shell normale était alors signalée à tort comme « configuration illisible ». La relecture est corrigée, et un test unitaire d'aller-retour écriture/relecture a été ajouté.

## Identité visuelle et menus
- L'icône et le logo viennent de `assets/branding/termhub-branding-source.png`. Le script `scripts/branding/generate-icons.py` en produit :
  - l'`.icns` macOS, sur fond transparent ;
  - le pictogramme de la barre latérale ;
  - les images de la documentation.
- L'icône est affichée dans le Dock en développement ; le logo est en tête du README.
- Les menus affichent « About / Hide / Quit TermHub ».
- **Limite** : en développement, le titre en gras de la barre de menus reste « Electron ». macOS le lit dans le bundle `Electron.app`. Le nom interne n'est pas modifié, car il fixe le dossier de données ; nom et dossier seront fixés au packaging en Phase 10, avec migration si nécessaire.

## Tests

| Suite | Résultat |
|---|---|
| `npm run typecheck` | 0 erreur |
| `npm test` | **868/868** (71 fichiers) |
| `npm run build` | OK |
| `npx playwright test --workers=3` | **106/106**, 3 passes (5,1 min, 5,7 min, 5,1 min) ; aucune mise en veille du Mac ; aucun socket tmux restant |
| Passe finale (configuration par défaut `workers: 3`, avec la correction des menus) | **106/106** (5,3 min) |

Avant la correction de la régression, les 3 passes en parallèle donnaient 104/106 : les 2 mêmes tests échouaient à chaque passe, à cause de la relecture de la configuration de démarrage.

## Critères (plan §12)

| Exigence | Statut |
|---|---|
| Paramètres Electron, contrats IPC, validations Zod | ✅ Audités et testés |
| Chemins locaux, commandes système | ✅ Audités et testés ; M1 corrigé |
| Permissions des fichiers | ✅ 0600 pour les fichiers, 0700 pour le dossier de données |
| Stockage des secrets | ✅ Aucun secret stocké ; journaux expurgés |
| Opérations destructives | ✅ Confirmation dans l'interface et `confirm: true` exigé par Main pour toutes |
| Tests unitaires, d'intégration, e2e et de résilience | ✅ Matrice : 35/35 couverts (node-pty ne s'applique plus) |
