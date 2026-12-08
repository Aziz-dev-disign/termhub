# TermHub — IMPLEMENTATION_PLAN.md

**Version :** 1.0  
**Projet :** TermHub  
**Plateforme :** macOS  
**Référence obligatoire :** `CAHIER_DES_CHARGES.md`

---

# 1. Instructions générales pour l'agent de développement

Tu interviens comme Software Architect et Senior Electron/React Developer.

Ta mission est de développer TermHub conformément au cahier des charges.

## 1.1 Règles obligatoires

1. Lire entièrement `CAHIER_DES_CHARGES.md` avant de commencer.
2. Respecter l'architecture définie.
3. Ne pas remplacer une technologie sans justification et validation.
4. Ne pas développer toutes les fonctionnalités dans un seul bloc.
5. Avancer phase par phase.
6. Écrire les tests en même temps que les fonctionnalités.
7. Vérifier le fonctionnement réel des terminaux sur macOS.
8. Ne jamais simuler une fonctionnalité présentée comme opérationnelle.
9. Ne pas laisser de code critique sous forme de TODO.
10. Maintenir la documentation technique à jour.

## 1.2 Méthode de travail

Pour chaque tâche :

1. Analyser le besoin.
2. Identifier les fichiers concernés.
3. Proposer une courte stratégie technique.
4. Implémenter.
5. Écrire ou compléter les tests.
6. Exécuter les tests.
7. Corriger les problèmes.
8. Vérifier les critères d'acceptation.
9. Mettre à jour le statut dans ce document.

Ne jamais considérer une fonctionnalité terminée uniquement parce que le code compile.

## 1.3 Gestion du périmètre

Ne pas anticiper les fonctionnalités des versions futures.

Si une fonctionnalité nécessite une décision architecturale non définie :
- Documenter le problème.
- Présenter les solutions.
- Expliquer leurs conséquences.
- Attendre une décision avant d'introduire une rupture architecturale.

---

# 2. Structure de développement

Architecture cible :

```text
termhub/
├── apps/
│   └── desktop/
│       └── src/
│           ├── main/
│           │   ├── index.ts
│           │   ├── ipc/
│           │   ├── services/
│           │   └── lifecycle/
│           ├── preload/
│           └── renderer/
│               ├── components/
│               ├── features/
│               ├── layouts/
│               ├── hooks/
│               ├── stores/
│               └── pages/
│
├── packages/
│   ├── shared/
│   ├── terminal-engine/
│   ├── agent-manager/
│   └── database/
│
├── tests/
├── CAHIER_DES_CHARGES.md
├── IMPLEMENTATION_PLAN.md
└── README.md
```

Cette structure peut être ajustée lors de l'initialisation du projet si une contrainte réelle de l'outillage l'exige. Toute modification doit être documentée.

---

# 3. Phase 0 — Initialisation et vérification technique

## Objectif

Créer un environnement de développement propre et vérifier la compatibilité des composants critiques avec macOS.

### Tâches

- [x] Initialiser le dépôt Git.
- [x] Initialiser le monorepo.
- [x] Configurer Electron.
- [x] Configurer React.
- [x] Configurer TypeScript strict.
- [x] Configurer electron-vite.
- [x] Configurer Tailwind CSS.
- [x] Installer shadcn/ui.
- [x] Configurer Zustand.
- [x] Configurer Zod.
- [x] Configurer Vitest.
- [x] Configurer Playwright.
- [x] Vérifier node-pty sur macOS.
- [x] Vérifier l'installation et la disponibilité de tmux.
- [x] Vérifier le fonctionnement d'xterm.js.
- [x] Configurer les scripts de développement et de build.

### Vérifications techniques obligatoires

Avant de poursuivre, réaliser un prototype minimal qui démontre :

1. L'ouverture d'une fenêtre Electron.
2. Le fonctionnement de React.
3. L'ouverture d'un terminal xterm.js.
4. La création d'un processus PTY.
5. La saisie et la réception de commandes.
6. La création d'une session tmux.
7. L'attachement à une session tmux existante.
8. Le détachement sans destruction de la session.

### Critères d'acceptation

- [x] `npm run dev` fonctionne.
- [x] `npm run build` fonctionne.
- [x] Le terminal interactif fonctionne.
- [x] tmux conserve une session après détachement.
- [x] Les dépendances natives sont compatibles avec le build Electron ciblé.

Ne pas passer à la phase suivante tant que le prototype terminal n'est pas validé.

---

### Résultat Phase 0 (2026-12-05)

Voir `docs/PHASE0_REPORT.md` pour le détail des décisions et des résultats de tests.

---

# 4. Phase 1 — Fondations de l'application

## Objectif

Construire la structure technique et visuelle de TermHub.

### Backend desktop

- [x] Configurer le Main Process.
- [x] Configurer le Preload.
- [x] Définir les contrats IPC.
- [x] Mettre en place les services applicatifs.
- [x] Configurer la gestion des erreurs.
- [x] Configurer le lifecycle Electron.
- [x] Définir les règles de sécurité.

### Base de données

- [x] Installer SQLite.
- [x] Configurer Drizzle ORM.
- [x] Créer le système de migrations.
- [x] Créer la table projects.
- [x] Créer la table sessions.
- [x] Créer la table agent_sessions.
- [x] Créer la table terminal_views.
- [x] Créer la table workspace_state.
- [x] Créer la table preferences.
- [x] Créer la table session_events.

### Frontend

- [x] Créer le design system.
- [x] Définir les couleurs.
- [x] Configurer les typographies.
- [x] Créer les composants de base.
- [x] Créer la sidebar.
- [x] Créer la zone principale.
- [x] Créer la barre inférieure.
- [x] Configurer le routage interne si nécessaire.
- [x] Configurer les stores Zustand.

### Critères d'acceptation

- [x] L'application démarre.
- [x] La navigation fonctionne.
- [x] La base de données est initialisée.
- [x] Les migrations fonctionnent.
- [x] Le design de base est cohérent.
- [x] Le Renderer n'a pas d'accès direct aux API Node.js.

### Résultat Phase 1 (2026-12-05)

Voir `docs/PHASE1_REPORT.md` et `docs/SECURITY.md`.

---

# 5. Phase 2 — Project Manager

## Objectif

Permettre à l'utilisateur d'organiser ses dossiers de développement.

### Fonctionnalités

- [x] Créer un projet.
- [x] Sélectionner un dossier avec le sélecteur macOS.
- [x] Enregistrer le chemin.
- [x] Modifier le nom.
- [x] Modifier l'icône.
- [x] Modifier la couleur.
- [x] Supprimer un projet.
- [x] Ajouter aux favoris.
- [x] Afficher les projets dans la sidebar.
- [x] Rechercher un projet.
- [x] Afficher les sessions associées.
- [x] Gérer les dossiers devenus indisponibles.

### Règles métier

- Un projet correspond à un dossier réel.
- Le chemin doit être validé.
- Un projet ne peut pas être créé avec un chemin inexistant.
- La suppression d'un projet ne supprime jamais le dossier physique.
- Les sessions actives doivent être signalées avant suppression.

### Tests

- Création.
- Modification.
- Suppression.
- Chemin invalide.
- Dossier inaccessible.
- Projet sans session.
- Projet contenant plusieurs sessions.

### Critères d'acceptation

Un utilisateur peut organiser plusieurs projets et retrouver leurs informations après fermeture et réouverture de l'application.

### Résultat Phase 2 (2026-12-05)

Voir `docs/PHASE2_REPORT.md`.

---

# 6. Phase 3 — Terminal Engine

## Objectif

Construire le moteur de terminal réel et persistant.

C'est la phase techniquement la plus importante.

### 6.1 TmuxService

Développer les fonctions suivantes :

- [x] Vérifier la disponibilité de tmux.
- [x] Vérifier la version.
- [x] Vérifier le serveur tmux.
- [x] Démarrer le serveur si nécessaire.
- [x] Créer une session.
- [x] Lister les sessions.
- [x] Vérifier une session.
- [x] Attacher un client.
- [x] Détacher un client.
- [x] Arrêter une session explicitement.
- [x] Récupérer les informations d'une session.

Utiliser un namespace spécifique à TermHub pour identifier les sessions gérées par l'application.

Ne jamais supprimer une session tmux qui n'appartient pas à TermHub.

### 6.2 PtyService

- [x] Créer un client node-pty. *(remplacé, décision utilisateur Phase 3 : client tmux en mode contrôle `tmux -C`, sans pty côté client — voir résultat ci-dessous)*
- [x] Attacher le client à tmux.
- [x] Transmettre les entrées.
- [x] Transmettre les sorties.
- [x] Gérer les dimensions.
- [x] Gérer les signaux.
- [x] Gérer la fermeture du client.
- [x] Gérer les erreurs.
- [x] Éviter les fuites de processus.

### 6.3 TerminalView

- [x] Intégrer xterm.js.
- [x] Configurer le thème.
- [x] Configurer JetBrains Mono.
- [x] Ajouter FitAddon.
- [x] Gérer le redimensionnement.
- [x] Gérer le copier-coller.
- [x] Gérer le focus.
- [x] Gérer la recherche.
- [x] Gérer le scroll.
- [x] Nettoyer correctement les listeners.

### 6.4 Gestion des événements

Définir un système d'événements typés :

- `terminal:data`
- `terminal:resize`
- `terminal:attached`
- `terminal:detached`
- `terminal:error`
- `terminal:exited`

### 6.5 Tests critiques

Scénarios obligatoires :

**Scénario A — Détachement**
1. Créer une session.
2. Lancer une commande longue.
3. Détacher le client.
4. Vérifier que le processus continue.
5. Réattacher le client.
6. Vérifier que le processus est toujours vivant.

**Scénario B — Fermeture de l'application**
1. Créer une session tmux.
2. Lancer un processus identifiable.
3. Fermer complètement TermHub.
4. Vérifier que le serveur tmux conserve la session.
5. Relancer TermHub.
6. Réattacher la session.

**Scénario C — Sessions multiples**
1. Créer trois sessions.
2. Exécuter une commande différente dans chacune.
3. Naviguer entre les terminaux.
4. Vérifier leur indépendance.

### Critères d'acceptation

- [x] Le terminal est réellement interactif.
- [x] Plusieurs sessions fonctionnent indépendamment.
- [x] La fermeture du client ne détruit pas tmux.
- [x] Les sessions sont retrouvables.
- [x] Les erreurs sont correctement gérées.

### Résultat Phase 3 (2026-12-06)

Statut : **terminé (validé par l'utilisateur)** — voir [`docs/PHASE3_REPORT.md`](docs/PHASE3_REPORT.md).
Décisions utilisateur : configuration tmux propre à TermHub (`<userData>/tmux.conf`, `~/.tmux.conf` ignoré), préfixe tmux désactivé, scrollback natif xterm.js, puis **client tmux en mode contrôle** (le client `attach-session` dans un pty perdait des lignes lors des sorties rapides). Le client « PtyService » de 6.2 est donc un processus `tmux -C attach-session` piloté par pipes ; node-pty n'est plus utilisé par le code (dépendance conservée en attente de décision).

---

# 7. Phase 4 — Session Manager

## Objectif

Créer la logique métier de gestion des sessions.

### Fonctionnalités

- [x] Créer une session.
- [x] Renommer.
- [x] Associer à un projet.
- [x] Définir le répertoire de travail.
- [x] Choisir un agent. *(shell lançable ; Claude Code et Codex visibles mais désactivés jusqu'à la Phase 5)*
- [x] Définir la commande de démarrage.
- [x] Démarrer.
- [x] Détacher.
- [x] Réattacher.
- [x] Terminer.
- [x] Supprimer les métadonnées.
- [x] Afficher les statuts.
- [x] Gérer les sessions orphelines.

### Règles

- L'identifiant TermHub est indépendant de tmux.
- L'identifiant TermHub est indépendant des identifiants d'agents.
- Une session ne peut être supprimée silencieusement si son processus fonctionne.
- Un processus interrompu doit être identifié comme tel.
- Le statut affiché doit correspondre à l'état réel connu.

### Critères d'acceptation

Un projet peut contenir plusieurs sessions indépendantes, avec une navigation fiable et des opérations de cycle de vie cohérentes.

### Résultat Phase 4 (2026-12-07)

Statut : **terminé (validé par l'utilisateur)** — voir [`docs/PHASE4_REPORT.md`](docs/PHASE4_REPORT.md).
Décisions utilisateur : sessions tmux gérées sans métadonnées affichées dans une section « Unlinked » (attacher, adopter, arrêter avec confirmation) ; commande de démarrage tapée une fois dans le shell de connexion ; node-pty supprimé.

---

# 8. Phase 5 — Agent Manager

## Objectif

Ajouter la gestion multi-agents.

### 8.1 Agent Registry

- [x] Créer le registre d'agents.
- [x] Définir le contrat commun.
- [x] Enregistrer les adaptateurs.
- [x] Détecter les installations.
- [x] Récupérer les versions.
- [x] Gérer les erreurs d'installation.

### 8.2 Claude Code Adapter

- [x] Détecter Claude Code.
- [x] Identifier son exécutable.
- [x] Lancer Claude Code.
- [x] Définir le répertoire de travail.
- [x] Reprendre une session par identifiant.
- [x] Continuer la dernière session du répertoire lorsque demandé.
- [x] Enregistrer l'identifiant externe lorsque disponible.

### 8.3 Codex Adapter

- [x] Détecter Codex CLI.
- [x] Identifier son exécutable.
- [x] Lancer Codex.
- [x] Définir le répertoire de travail.
- [x] Reprendre une session par identifiant.
- [x] Gérer la reprise de la dernière session lorsque supportée.
- [x] Enregistrer l'identifiant externe lorsque disponible.

### 8.4 Shell Adapter

- [x] Détecter le shell.
- [x] Récupérer le shell configuré.
- [x] Lancer le shell.
- [x] Définir le répertoire.
- [x] Permettre une commande personnalisée.

### 8.5 Tests

- Agent installé.
- Agent absent.
- Version incompatible.
- Erreur de lancement.
- Reprise valide.
- Identifiant externe absent.
- Session agent interrompue.

### Critères d'acceptation

L'utilisateur peut créer une session avec Claude Code, Codex ou un shell classique sans changer d'interface.

### Résultat Phase 5 (2026-12-07)

Statut : **terminé** (validé par l'utilisateur) — voir [`docs/PHASE5_REPORT.md`](docs/PHASE5_REPORT.md).
Décisions utilisateur : la commande de l'agent est tapée une fois dans le shell de connexion (l'utilisateur revient au shell à la sortie de l'agent) ; Codex, d'abord absent, a ensuite été installé via l'application ChatGPT ; il est détecté dans ce bundle après le PATH et son lancement réel est vérifié dans un `CODEX_HOME` isolé ; l'identifiant de conversation Claude est assigné au lancement (`--session-id <uuid>`) puis repris avec `--resume <uuid>`.

---

# 9. Phase 6 — Workspace et interface complète

## Objectif

Finaliser l'expérience de travail.

### Sidebar

- [x] Liste des projets.
- [x] Expansion des projets.
- [x] Liste des sessions.
- [x] Indicateurs d'état.
- [x] Favoris.
- [x] Menu contextuel.
- [x] Création rapide.

### Navigation

- [x] Sélection d'un projet.
- [x] Sélection d'une session.
- [x] Onglets.
- [x] Fermeture d'un onglet.
- [x] Réouverture d'une session.
- [x] Raccourcis clavier.
- [x] Recherche globale.

### Split view

- [x] Split vertical.
- [x] Split horizontal.
- [x] Redimensionnement.
- [x] Sélection du panneau actif.
- [x] Fermeture d'un panneau.
- [x] Disposition sauvegardée.
- [x] Restauration de la disposition.

Chaque panneau doit disposer de sa propre connexion PTY et être associé à une session existante.

### Création de session

- [x] Dialog.
- [x] Nom.
- [x] Projet.
- [x] Agent.
- [x] Dossier.
- [x] Mode de démarrage.
- [x] Validation.
- [x] Affichage des erreurs.

### Critères d'acceptation

L'interface permet de travailler quotidiennement sans ouvrir de terminal externe.

### Résultat Phase 6 (2026-12-07)

Statut : **terminé** (validé par l'utilisateur) — voir [`docs/PHASE6_REPORT.md`](docs/PHASE6_REPORT.md).
Décisions utilisateur : Cmd+K = recherche globale (vider le terminal : Cmd+Shift+K et menu contextuel) ; split à l'intérieur de l'onglet (1 à 4 panneaux) ; onglets cachés détachés puis rattachés à l'affichage ; une session dans un seul panneau.

---

# 10. Phase 7 — Git Integration

## Objectif

Fournir les informations Git essentielles directement dans l'interface.

### Fonctionnalités

- [x] Détecter un dépôt Git.
- [x] Afficher la branche.
- [x] Afficher les fichiers modifiés.
- [x] Afficher les fichiers non suivis.
- [x] Détecter un état propre.
- [x] Afficher les informations de synchronisation disponibles.
- [x] Rafraîchir les informations.

### Contraintes

- Lecture seule.
- Aucun commit automatique.
- Aucun push automatique.
- Aucun changement de branche.
- Ne pas bloquer l'interface.
- Utiliser des commandes Git explicites.

### Critères d'acceptation

Les informations Git affichées correspondent à l'état réel du dépôt.

### Résultat Phase 7 (2026-12-07)

Statut : **terminé** (validé par l'utilisateur) — voir [`docs/PHASE7_REPORT.md`](docs/PHASE7_REPORT.md).
Lecture seule stricte : jamais de fetch (synchronisation calculée depuis les refs locales), `--no-optional-locks` et `core.fsmonitor=false` sur chaque commande ; le renderer demande un projet ou une session, jamais un chemin.

---

# 11. Phase 8 — Restauration automatique

## Objectif

Restaurer l'espace de travail à l'ouverture de TermHub.

### 11.1 Au démarrage

- [ ] Initialiser SQLite.
- [ ] Charger les préférences.
- [ ] Vérifier tmux.
- [ ] Vérifier le serveur.
- [ ] Lister les sessions gérées.
- [ ] Comparer avec SQLite.
- [ ] Réconcilier les sessions.
- [ ] Charger le dernier projet.
- [ ] Restaurer les onglets.
- [ ] Restaurer les dispositions.
- [ ] Réattacher les sessions nécessaires.

### 11.2 Gestion des incohérences

Cas à traiter :
- Session présente dans SQLite mais absente de tmux.
- Session présente dans tmux mais absente de SQLite.
- Projet dont le dossier a été déplacé.
- Agent désinstallé.
- Session interrompue par un redémarrage.
- Identifiant d'agent invalide.
- Base de données partiellement corrompue.

### 11.3 Règles

- Ne pas supprimer automatiquement les sessions inconnues.
- Ne pas lancer automatiquement un agent si cela peut déclencher une action inattendue.
- Ne pas relancer aveuglément une commande personnalisée.
- Distinguer les sessions récupérables des sessions interrompues.
- Permettre une reprise manuelle si nécessaire.

### Résultat Phase 8 (2026-12-06)

Statut : **terminé** (validé par l'utilisateur) — voir [`docs/PHASE8_REPORT.md`](docs/PHASE8_REPORT.md).
Panneau de reprise après redémarrage du Mac (rien n'est relancé sans clic, relance groupée en shell seul confirmée), lecture ligne par ligne robuste aux corruptions partielles (rien n'est supprimé), récupération confirmée d'une base illisible (fichier mis de côté, jamais supprimé), « Locate… » met à jour les dossiers de travail des sessions.

### Critères d'acceptation

L'utilisateur retrouve son espace de travail après fermeture de l'application et dispose d'une procédure claire après redémarrage du Mac.

---

# 12. Phase 9 — Sécurité, tests et stabilisation

## Sécurité

- [x] Vérifier les paramètres Electron.
- [x] Vérifier les contrats IPC.
- [x] Vérifier les validations Zod.
- [x] Vérifier les chemins locaux.
- [x] Vérifier les commandes système.
- [x] Vérifier les permissions fichiers.
- [x] Vérifier le stockage des secrets.
- [x] Vérifier le comportement lors d'une opération destructive.

## Tests

### Unitaires
- Services.
- Repositories.
- Adaptateurs.
- Validation.
- États de session.

### Intégration
- SQLite.
- tmux.
- node-pty.
- Agents CLI.
- IPC.

### End-to-end
- Création projet.
- Création session.
- Lancement agent.
- Navigation.
- Split view.
- Fermeture.
- Restauration.
- Git.

### Tests de résilience
- Crash Renderer.
- Crash Main.
- tmux indisponible.
- Processus terminé.
- Agent absent.
- Dossier inaccessible.
- Sorties terminal volumineuses.

### Résultat Phase 9 (2026-12-07)

Statut : **terminé** (validé par l'utilisateur) — voir [`docs/PHASE9_REPORT.md`](docs/PHASE9_REPORT.md) et [`docs/TEST_MATRIX.md`](docs/TEST_MATRIX.md).
Audit de sécurité : aucun constat critique ni élevé ; le constat moyen (filtres Git) et 7 faibles corrigés ; L5, L7 et les fuses reportés en Phase 10. Reprise automatique après un plantage de l'interface ; tests de SIGKILL de Main, d'une rafale de 50 Mo et de tmux indisponible. Tests e2e en parallèle (`workers: 3`, environ 5 min par passe).

---

# 13. Phase 10 — Packaging macOS

## Objectif

Produire une application installable.

### Tâches

- [x] Configurer le packaging Electron.
- [x] Vérifier les dépendances natives.
- [x] Reconstruire les modules natifs (better-sqlite3) pour la version Electron ciblée. *(node-pty supprimé en Phase 4, décision utilisateur)*
- [x] Générer le bundle macOS.
- [x] Générer le DMG.
- [x] Tester l'installation.
- [x] Tester le lancement depuis Applications.
- [x] Tester les permissions.
- [x] Tester la persistance après fermeture.
- [x] Préparer la signature et la notarisation Apple.

La signature et la notarisation nécessitent les certificats et comptes développeur appropriés.

**Résultat :** DMG arm64 `TermHub-0.1.0-arm64.dmg` (signature ad hoc, sans
hardened runtime — exception documentée dans `docs/SECURITY.md` §18b), fuses
vérifiés, écran « tmux manquant » avec « Check again », import unique des
données de développement, socket `termhub-dev` pour le développement.
Developer ID et notarisation activables par variables d'environnement
(`docs/INSTALL.md` §9). Compléments livrés sur la même branche : onglets
vivants (6) avec chargeur et dépôt de fichiers (0.1.1), avis « nouvelle
version disponible », DMG Intel (x64) séparé, identité de signature
auto-signée stable, script de release et cask Homebrew
(`docs/RELEASING.md`). Statut : **en validation** — voir
[`docs/PHASE10_REPORT.md`](docs/PHASE10_REPORT.md).

### Critères d'acceptation

TermHub peut être installé et utilisé comme une application macOS indépendante du dépôt de développement.

---

# 13bis. Phase 11 — Onglet Accueil (vue d'ensemble des projets)

**Statut : implémentée (2026-12-08), avec une extension à risque accepté (voir ci-dessous).**
Demandée après la Phase 9, sur le modèle visuel d'une maquette externe ("Track Your Shit"). Décisions déjà tranchées avec l'utilisateur (2026-12-08) :

- **Pas de comptabilité tokens/coûts.** `CAHIER_DES_CHARGES.md` §16 l'exclut explicitement du MVP. On n'ajoute aucun calcul, agrégation ou stockage de tokens côté TermHub.
- **Pas d'historique de conversation agent.** Également exclu du MVP (§16).
- **"Sessions Claude"** = les sessions TermHub déjà suivies en base dont `agentType = 'claude-code'` (table `sessions` + `agentSessions`), filtrées sur l'Accueil — aucune nouvelle donnée à collecter.
- **Avertissement de décalage avec la maquette fournie** : son modèle (phases, todos, blockers, % d'avancement) appartient à un outil de suivi de tâches différent de TermHub. TermHub n'a pas aujourd'hui de phases/todos par projet en base (`projects` ne contient que `name`, `path`, `color`, `icon`, `isFavorite`, `sortOrder`). L'onglet Accueil reprendra la mise en page en cartes de la maquette mais avec les données réelles de TermHub (ci-dessous), pas les concepts de la maquette.

## Objectif

Donner une vue d'ensemble de tous les projets et de leurs sessions actives, sans avoir à ouvrir chaque projet.

### Contenu de chaque carte projet

- Nom, couleur/icône, favori (`isFavorite`).
- Branche Git courante et statut (propre/modifié) — via le service Git en lecture seule existant (Phase 7).
- Nombre de sessions par statut (`running`, `detached`, `process_exited`, `recovery_required`, `error`).
- Agents actifs sur ce projet (quels `agentType` ont une session non terminée).
- Date de dernière activité (`max(sessions.lastActiveAt)` du projet).

### Section globale (au-dessus ou à côté des cartes)

- Nombre total de projets, de sessions actives, de sessions en `recovery_required` (à signaler, pas une notification bloquante).
- Liste des sessions Claude Code actives tous projets confondus (nom de session, projet, statut) — simple filtre sur les données déjà en mémoire/store, pas une nouvelle requête lourde.

### Hors périmètre de cette phase

- Phases/todos/blockers par projet (n'existe pas dans le modèle TermHub).

### Extension à risque accepté (2026-12-08) — barre d'usage de contexte Claude Code

Décision explicite de l'utilisateur, après avertissement des risques : remplacer la ligne de branche Git de la carte projet par une barre de progression de l'usage du contexte de la session Claude Code la plus récemment active du projet. Contrairement à la limite initialement posée ci-dessus, ceci **lit le fichier de transcript interne de Claude Code** (`~/.claude/projects/<slug>/<uuid>.jsonl`), un format non documenté et non stable :

- Risque assumé : un changement de format Claude Code peut faire disparaître la fonctionnalité silencieusement (elle retombe alors sur `available: false`, jamais sur un chiffre faux présenté comme réel).
- Toujours en lecture seule ; Main résout seul le chemin (jamais depuis le Renderer) et le valide avant ouverture.
- Implémenté : `packages/agents/src/claude-usage.ts` (parsing), `ClaudeUsageService` (Main), IPC `agents:claude-usage`, `ProjectOverviewCard.tsx` (barre).

### Tâches

- [ ] Valider la maquette d'écran avec l'utilisateur avant de coder (fidélité cartes/disposition, pas le contenu phases/todos).
- [ ] Nouvelle vue renderer `Home` + entrée de navigation dans `Sidebar.tsx`.
- [ ] Sélecteur Zustand agrégeant projets + sessions + statut Git par projet (lecture seule, pas de nouvel IPC si les données existent déjà côté store).
- [ ] Carte projet (composant) réutilisable.
- [ ] Liste des sessions Claude Code actives (filtrage simple).
- [ ] Tests unitaires du sélecteur d'agrégation.
- [ ] Tests UI/e2e de l'onglet Accueil (affichage correct, navigation vers un projet au clic).

### Critères d'acceptation

1. L'onglet Accueil affiche tous les projets avec leurs vraies données (Git, sessions, agents) sans halluciner de champ absent du modèle.
2. Aucune donnée de tokens/coûts n'est calculée ou stockée par TermHub.
3. Cliquer une carte projet navigue vers ce projet.
4. Les tests passent.

---

# 13ter. Phase 12 — Terminal Art Engine (v1 réduite)

**Statut : proposée et validée par l'utilisateur pour une v1 réduite (2026-12-08).**
Demandée par l'utilisateur sous forme d'un cahier des charges complet (moteur de rendu ASCII/ANSI/Unicode en arrière-plan, configurable, galerie d'images, 4 modes de rendu, surcharge par projet). Ce périmètre complet est très large ; décisions de réduction validées avec l'utilisateur avant de coder :

- **v1 = un seul mode de rendu (ASCII Classic)**, un seul emplacement d'affichage (**fond graphique discret**), réglages **globaux uniquement** (pas de surcharge par projet dans cette v1). Unicode Half-Block, Braille Art, ANSI True Color, les autres emplacements (écran de bienvenue, écran d'attente) et la surcharge par projet sont différés à une itération suivante, après validation de la v1.
- **Galerie par défaut = illustrations originales uniquement**, pas de reproduction de personnages manga protégés par le droit d'auteur : TermHub ne peut pas générer ni distribuer d'art de personnages existants. L'utilisateur peut toujours importer SA PROPRE image manga/portrait ; elle sera convertie en ASCII comme n'importe quelle image importée. Les illustrations par défaut livrées sont des motifs géométriques/logo simples, originaux.
- **Dépendance de décodage d'image : `jimp`** (pur JS, zéro binding natif), choisi explicitement par l'utilisateur plutôt que `sharp`, pour ne pas réintroduire de risque de build natif sur cette machine (Node/Electron ont déjà posé des problèmes de ce type en Phase 10bis). Jimp 2.x exige Node ≥ 22 (déjà la version utilisée localement).

## Objectif

Permettre d'afficher, en arrière-plan discret derrière xterm.js, une illustration convertie en ASCII art à partir d'une image importée par l'utilisateur (ou d'une illustration par défaut), configurable depuis Settings, sans jamais interférer avec le flux de commandes ou les agents.

## Règles non négociables (reprises du cahier des charges utilisateur)

1. Jamais injecté dans le flux de données tmux/xterm.js : rendu dans une couche React indépendante, derrière le terminal.
2. Masqué automatiquement dès qu'une commande ou un agent devient actif dans la session (c'est un fond "au repos", pas une décoration permanente).
3. Aucune fenêtre supplémentaire, aucun processus additionnel, aucune interférence avec tmux, Claude Code ou Codex.
4. Traitement d'image fait uniquement à l'import ou au changement de réglages (jamais à chaque frame) ; le rendu ASCII résultant est mis en cache.
5. Entièrement désactivable (switch global).

## Architecture (v1)

- **`packages/terminal-art`** (nouveau package, pur, testable) :
  - `image-processor.ts` : décode un buffer (PNG/JPEG/WebP via `jimp`), le redimensionne à une grille de colonnes/lignes données (le ratio hauteur tient compte de l'aspect ~0.5 d'un caractère de terminal), retourne une grille de luminance.
  - `ascii-renderer.ts` : pure, grille de luminance -> lignes de caractères ASCII (rampe de densité fixe pour la v1).
  - `index.ts`, tests unitaires.
- **Main** : `TerminalArtService` (`apps/desktop/src/main/services/terminal-art-service.ts`) : lit/écrit les préférences (réutilise `PreferencesRepository` existant, clé `terminalArt` — pas de nouvelle table/migration pour la v1), stocke l'image importée sur disque sous `userData/terminal-art/` (jamais en BLOB SQLite, jamais le chemin construit depuis une entrée Renderer non validée), appelle `packages/terminal-art` pour produire et mettre en cache le rendu ASCII.
- **IPC** : `terminal-art:get-preferences`, `terminal-art:set-preferences`, `terminal-art:import-image` (reçoit les octets + l'extension déclarée, jamais un chemin disque), `terminal-art:get-rendered` (retourne le texte ASCII déjà en cache ou le calcule). Schémas Zod stricts, mêmes règles IPC que le reste (Phase 9).
- **Renderer** : `stores/terminal-art-store.ts` (Zustand, lecture des préférences + du rendu), `components/settings/TerminalArtSettings.tsx` (switch, galerie par défaut + bouton d'import, aperçu), couche d'affichage discrète dans la vue terminal existante (derrière xterm.js, masquée dès qu'il y a de l'activité dans la session).

### Tâches

- [ ] `packages/terminal-art` : `image-processor.ts`, `ascii-renderer.ts`, tests unitaires (grille connue -> ASCII attendu).
- [ ] Ajout dépendance `jimp` (package `terminal-art` uniquement).
- [ ] Contrat partagé (`packages/shared`) : `TerminalArtPreferences`, schémas IPC, nouveaux canaux `InvokeChannel`.
- [ ] `TerminalArtService` (Main) : lecture/écriture préférences, stockage image sur disque, cache du rendu.
- [ ] Handlers IPC + `AppContext` + preload.
- [ ] `terminal-art-store.ts` (Renderer).
- [ ] `TerminalArtSettings.tsx` dans Settings → Appearance.
- [ ] Couche d'affichage discrète derrière xterm.js, masquage automatique sur activité de session.
- [ ] Tests : unitaires (rendu, service), IPC, et vérification manuelle qu'aucune donnée n'est injectée dans le flux tmux.

### Critères d'acceptation (v1 réduite)

1. Terminal Art est configurable depuis Settings (switch global, choix d'image, import).
2. Le mode ASCII Classic produit un rendu visible en fond discret derrière un terminal inactif.
3. L'illustration disparaît dès qu'une commande/agent devient actif dans la session.
4. Les préférences survivent à un redémarrage de TermHub.
5. Aucune image/illustration n'est jamais écrite dans le flux tmux ou la sortie d'un agent.
6. La fonctionnalité est désactivable entièrement et n'affecte alors ni performance ni comportement.
7. Les tests passent.

---

# 14. Definition of Done

Une tâche n'est terminée que si :

1. Le code est implémenté.
2. Les tests correspondants existent.
3. Les tests passent.
4. Le comportement réel a été vérifié.
5. Les erreurs sont gérées.
6. Les types sont corrects.
7. Aucun accès non autorisé n'est introduit.
8. La documentation est mise à jour.
9. Les critères d'acceptation sont respectés.

---

# 15. Gestion de l'avancement

Maintenir ce tableau à jour :

| Phase | Description | Statut |
|---|---|---|
| 0 | Initialisation et prototype terminal | Terminé |
| 1 | Fondations | Terminé |
| 2 | Project Manager | Terminé |
| 3 | Terminal Engine | Terminé |
| 4 | Session Manager | Terminé |
| 5 | Agent Manager | Terminé |
| 6 | Workspace et interface | Terminé |
| 7 | Git Integration | Terminé |
| 8 | Restauration | Terminé |
| 9 | Sécurité et tests | Terminé |
| 10 | Packaging macOS | En validation |
| 11 | Onglet Accueil (vue d'ensemble) + barre d'usage Claude Code (risque accepté) | Implémentée |
| 12 | Terminal Art Engine (v1 réduite : ASCII Classic, fond discret) | En cours |

Statuts autorisés :
- À faire.
- En cours.
- Bloqué.
- En validation.
- Terminé.

Ne jamais marquer une phase comme terminée si ses critères d'acceptation ne sont pas vérifiés.

---

# 16. Livrables attendus

À la fin du MVP :

- Application TermHub fonctionnelle.
- Code source documenté.
- Architecture modulaire.
- Base SQLite et migrations.
- Moteur terminal persistant.
- Adaptateurs Claude Code, Codex et Shell.
- Interface avec onglets et split view.
- Intégration Git basique.
- Système de restauration.
- Tests automatisés.
- Documentation d'installation.
- Guide utilisateur.
- Package macOS DMG.

---

# 17. Consigne finale à l'agent

Ne commence pas par développer toutes les fonctionnalités.

Commence par lire le cahier des charges et ce plan.

Ensuite :
1. Analyse la structure existante du dépôt.
2. Vérifie l'environnement macOS.
3. Identifie les éventuels conflits techniques.
4. Présente la stratégie de réalisation de la Phase 0.
5. Réalise uniquement la Phase 0.
6. Exécute les tests et présente les résultats.
7. Attends la validation avant d'engager la Phase 1.

Tu dois privilégier la fiabilité du moteur de terminal et la persistance des sessions avant les fonctionnalités visuelles avancées.

**La priorité absolue de TermHub est de permettre à l'utilisateur de gérer plusieurs vrais environnements de terminal, de manière fiable et indépendante de l'interface graphique.**

---

**Fin du plan d'implémentation — TermHub v1.0**