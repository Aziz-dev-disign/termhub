# TermHub — Cahier des charges technique

**Version :** 1.0  
**Statut :** Spécification initiale validée pour développement  
**Plateforme cible :** macOS  
**Nom du produit :** TermHub

---

## 1. Présentation du produit

TermHub est une application desktop destinée aux développeurs qui utilisent plusieurs outils de développement en ligne de commande, notamment Claude Code, OpenAI Codex et les terminaux classiques.

L'application centralise les projets et les sessions de travail dans une interface unique.

Elle permet de créer des projets, d'y associer plusieurs sessions de terminal, de lancer différents agents de développement et de retrouver les sessions précédemment ouvertes.

TermHub n'est pas un chatbot, un IDE complet ou un éditeur de code. Son rôle principal est d'organiser et de piloter les environnements de travail en terminal.

### 1.1 Objectifs

- Centraliser tous les projets de développement.
- Éviter l'ouverture manuelle de nombreuses fenêtres de terminal.
- Organiser plusieurs sessions indépendantes par projet.
- Prendre en charge plusieurs agents CLI.
- Conserver les processus après fermeture de l'application.
- Restaurer automatiquement l'environnement après redémarrage.
- Faciliter le travail parallèle sur plusieurs tâches.
- Fournir une interface desktop moderne et ergonomique.

### 1.2 Public cible

Développeurs utilisant régulièrement :
- Claude Code.
- OpenAI Codex CLI.
- Bash, Zsh et autres shells.
- Git et les outils de développement locaux.
- Docker, npm, pnpm, Flutter, Java et autres CLI.

---

## 2. Décisions produit

| Élément | Décision |
|---|---|
| Nom | TermHub |
| Plateforme initiale | macOS |
| Application desktop | Electron |
| Frontend | React + TypeScript |
| Gestion des sessions | tmux |
| Clients terminal | tmux en mode contrôle (`tmux -C`), sans pty côté client |
| Affichage terminal | xterm.js |
| Base de données | SQLite |
| ORM | Drizzle ORM |
| State management | Zustand |
| Validation | Zod |
| Tests | Vitest + Playwright |
| Git | Intégration basique MVP |
| Organisation | Onglets + split view |
| Restauration | Automatique |
| Stockage | Local-first |
| Thème initial | Dark |

---

## 3. Architecture fonctionnelle

TermHub repose sur trois niveaux principaux.

### 3.1 Project

Un projet représente un dossier réel sur l'ordinateur.

Exemples :
- Hoola
- ORVANO
- Yenga
- YooKaalis

Chaque projet possède :
- Un identifiant unique.
- Un nom.
- Un chemin local.
- Une icône.
- Une couleur.
- Une date de création.
- Une liste de sessions associées.

Un même dossier physique ne doit pas obligatoirement être enregistré plusieurs fois.

### 3.2 Session

Une session représente un environnement de travail indépendant au sein d'un projet.

Exemples pour Hoola :
- Backend API.
- Intégration Mobile Money.
- Tests E2E.
- Base de données.

Une session possède :
- Un identifiant TermHub.
- Un projet parent.
- Un nom.
- Un agent associé.
- Un répertoire de travail.
- Un identifiant tmux.
- Un identifiant externe d'agent si disponible.
- Une configuration de démarrage.
- Une date de création.
- Une date de dernière activité.

L'identifiant de session TermHub doit rester indépendant de l'identifiant de conversation Claude ou Codex.

### 3.3 Terminal instance

Une session peut disposer d'un ou plusieurs terminaux visuels.

Chaque terminal visuel est un client attaché à une session tmux.

Il doit permettre :
- La saisie de commandes.
- La lecture de la sortie.
- Le redimensionnement.
- Le copier-coller.
- La recherche.
- Le détachement et le rattachement.

Les dispositions de plusieurs terminaux sont gérées par l'interface.

---

## 4. Gestion des agents

TermHub doit être indépendant des fournisseurs d'agents.

### 4.1 Agents du MVP

**Claude Code**
- Détection de l'installation.
- Lancement interactif.
- Reprise d'une session existante lorsque son identifiant est connu.
- Configuration du répertoire de travail.

**OpenAI Codex CLI**
- Détection de l'installation.
- Lancement interactif.
- Reprise d'une session connue.
- Configuration du répertoire de travail.

**Terminal classique**
- Lancement du shell configuré.
- Exécution de commandes personnalisées.
- Support de Zsh et Bash.

### 4.2 Architecture des adaptateurs

Chaque agent doit être intégré par un adaptateur indépendant.

Contrat indicatif :

```typescript
interface AgentAdapter {
  id: string;
  name: string;

  detect(): Promise<AgentInstallation>;

  buildStartCommand(
    context: AgentStartContext
  ): Promise<CommandSpec>;

  buildResumeCommand(
    context: AgentResumeContext
  ): Promise<CommandSpec>;

  getCapabilities(): AgentCapabilities;
}
```

Les commandes doivent être construites sous forme de tableaux d'arguments et exécutées sans interpolation shell non contrôlée.

### 4.3 Détection des agents

L'application doit vérifier :
- La présence de l'exécutable.
- Son chemin.
- Sa disponibilité.
- Sa version lorsque la commande correspondante est supportée.

Si un agent n'est pas installé, l'utilisateur doit être informé et pouvoir ouvrir sa documentation d'installation.

TermHub ne doit pas installer ou authentifier automatiquement les agents sans autorisation.

### 4.4 Reprise des conversations

Il faut distinguer :
- La reprise d'un processus toujours vivant dans tmux.
- La reprise d'une conversation sauvegardée par un agent.
- La création d'une nouvelle conversation.

Pour Claude Code, utiliser les mécanismes CLI documentés `--resume` et `--continue`.

Pour Codex, utiliser `codex resume` avec un identifiant ou les options de reprise documentées.

Ne jamais supposer que les identifiants de conversation sont interchangeables entre TermHub et les agents.

---

## 5. Moteur de terminal

### 5.1 Responsabilités

Le moteur de terminal est responsable de :
- La création des sessions tmux.
- La création des clients terminal (clients tmux en mode contrôle).
- L'attachement aux sessions existantes.
- La transmission des entrées et sorties.
- La gestion des dimensions.
- Le détachement.
- La récupération après fermeture de l'application.

### 5.2 Fonctionnement

Lorsqu'une session est créée :

1. TermHub génère un identifiant unique.
2. Il crée une session tmux nommée avec un identifiant stable.
3. Il définit le répertoire de travail.
4. Il démarre le shell ou l'agent demandé.
5. Il crée un client tmux en mode contrôle attaché à la session.
6. Il transmet les sorties à xterm.js.

Lorsqu'une session est rouverte :

1. TermHub vérifie l'existence de la session tmux.
2. Il crée un nouveau client tmux en mode contrôle.
3. Il s'attache à la session.
4. Il restaure l'affichage et les dimensions du terminal.

### 5.3 Persistance

La fermeture de la fenêtre ne doit pas détruire les sessions tmux.

La fermeture complète de TermHub doit détacher ses clients et laisser le serveur tmux fonctionner.

Au redémarrage du Mac, les processus précédents ne sont pas considérés comme persistants. TermHub doit proposer une restauration :
- Des projets.
- Des onglets ouverts.
- Des dispositions.
- Des configurations.
- Des sessions d'agents récupérables.

Pour un terminal classique interrompu, l'application peut relancer une configuration de démarrage, mais ne doit pas prétendre avoir restauré l'état mémoire de l'ancien processus.

### 5.4 États d'une session

États internes :
- `running`
- `detached`
- `process_exited`
- `recovery_required`
- `error`

L'état `running` indique que le processus ou la session tmux existe. Il ne signifie pas nécessairement qu'un agent travaille activement.

Les états d'activité propres aux agents seront enrichis ultérieurement.

---

## 6. Gestion des projets

Fonctionnalités :
- Créer un projet.
- Ajouter un dossier existant.
- Modifier le nom.
- Modifier la couleur et l'icône.
- Supprimer un projet de TermHub.
- Épingler un projet.
- Rechercher un projet.
- Afficher les sessions associées.

La suppression d'un projet ne doit jamais supprimer son dossier de code.

Si des sessions sont encore actives, une confirmation explicite est obligatoire.

---

## 7. Gestion des sessions

Fonctionnalités :
- Créer une session.
- Renommer une session.
- Choisir un agent.
- Choisir le dossier de travail.
- Définir une commande de démarrage.
- Fermer un onglet sans tuer le processus.
- Terminer explicitement une session.
- Reprendre une session.
- Supprimer une session enregistrée.
- Retrouver les sessions interrompues.

La suppression et l'arrêt d'une session sont deux actions différentes.

TermHub doit demander confirmation avant de tuer un processus.

---

## 8. Interface utilisateur

### 8.1 Principes visuels

Direction artistique :
- Minimaliste.
- Moderne.
- Inspirée des outils de développement.
- Dark mode prioritaire.
- Interface compacte.
- Priorité à l'espace disponible pour le terminal.

### 8.2 Structure générale

**Sidebar gauche**
- Logo TermHub.
- Recherche.
- Liste des projets.
- Sessions du projet sélectionné.
- Création rapide.
- Favoris.
- Paramètres.

**Zone centrale**
- Barre d'onglets.
- Terminal actif.
- Split view.
- Barre d'informations de session.

**Barre inférieure**
- État du moteur local.
- Nombre de sessions.
- État Git.
- Informations de runtime.

### 8.3 Organisation des terminaux

Deux modes complémentaires :

**Mode onglets**
- Une session affichée à la fois.
- Navigation rapide.
- Plusieurs sessions conservées ouvertes.

**Mode split view**
- Plusieurs sessions visibles simultanément.
- Disposition horizontale ou verticale.
- Redimensionnement des panneaux.
- Sélection du terminal actif.

La disposition doit être sauvegardée et restaurée.

### 8.4 Création d'une session

Le formulaire doit demander :
- Nom.
- Projet.
- Agent.
- Répertoire de travail.
- Mode de démarrage.
- Commande personnalisée facultative.

### 8.5 Design system

Palette initiale :

| Élément | Couleur |
|---|---|
| Background | #171719 |
| Surface | #202024 |
| Surface secondaire | #252529 |
| Accent | #9B80F5 |
| Success | #55C58A |
| Secondary text | #85858F |
| Primary text | #F4F4F5 |

Typographie :
- Interface : Inter.
- Terminal : JetBrains Mono.

Composants :
- Sidebar.
- ProjectItem.
- SessionItem.
- TerminalTabs.
- TerminalView.
- SplitContainer.
- NewSessionDialog.
- ProjectDialog.
- StatusIndicator.
- SearchCommand.
- SettingsPanel.

---

## 9. Intégration Git

Le MVP doit proposer une intégration Git en lecture seule.

Informations :
- Branche actuelle.
- Branche principale si détectable.
- Nombre de fichiers modifiés.
- Nombre de fichiers non suivis.
- État propre ou modifié.
- État de synchronisation avec le remote si disponible.

Les commandes Git doivent être exécutées avec des arguments explicites, sans passer par une commande shell construite dynamiquement.

TermHub ne doit pas effectuer automatiquement de commit, push, pull ou changement de branche.

Les Git worktrees sont hors périmètre du MVP.

---

## 10. Persistance des données

SQLite est la source de vérité des métadonnées TermHub.

Tables principales :

### projects

- id
- name
- path
- color
- icon
- created_at
- updated_at
- sort_order

### sessions

- id
- project_id
- name
- agent_type
- working_directory
- tmux_session_name
- status
- startup_config
- created_at
- updated_at
- last_active_at

### agent_sessions

- id
- session_id
- provider
- external_session_id
- metadata

### terminal_views

- id
- session_id
- view_config
- sort_order

### workspace_state

- id
- selected_project_id
- active_session_id
- layout_config
- updated_at

### preferences

- key
- value
- updated_at

### session_events

- id
- session_id
- event_type
- payload
- created_at

Prévoir des migrations versionnées et des transactions.

Les événements ne doivent pas contenir de secrets, tokens ou sorties de terminal sensibles par défaut.

---

## 11. Architecture technique

### Renderer

Responsabilités :
- React.
- Affichage.
- Navigation.
- xterm.js.
- Zustand.
- Interaction utilisateur.

### Preload

Responsabilités :
- Exposer une API minimale.
- Typage des contrats.
- Transmission sécurisée des événements.

### Main Process

Responsabilités :
- Lifecycle Electron.
- IPC.
- Services applicatifs.
- Orchestration.
- Accès SQLite.
- Accès au système de fichiers.
- Gestion des processus.

### Services

- ProjectService.
- SessionService.
- TerminalService.
- TmuxService.
- AgentService.
- GitService.
- PersistenceService.
- RecoveryService.

### Runtime

- tmux server local.
- Shell utilisateur.
- Claude Code.
- Codex CLI.
- Clients tmux en mode contrôle pour les terminaux affichés.

Le MVP ne nécessite pas un service réseau ou un backend distant.

---

## 12. Sécurité

Paramètres Electron obligatoires :
- `nodeIntegration: false`
- `contextIsolation: true`
- `sandbox: true` lorsque compatible.
- Content Security Policy restrictive.
- Validation des messages IPC.
- Vérification de l'origine des messages.
- Preload avec API explicitement autorisée.

Règles supplémentaires :
- Aucun accès système direct depuis le Renderer.
- Aucun shell construit à partir d'une chaîne non validée.
- Pas de suppression automatique de fichiers de projet.
- Pas d'arrêt implicite de processus.
- Pas de stockage de tokens en clair.
- Confirmation avant toute opération destructive.

---

## 13. Restauration automatique

Au lancement :

1. Initialiser la base SQLite.
2. Charger les préférences.
3. Détecter tmux.
4. Vérifier ou démarrer le serveur tmux.
5. Récupérer les sessions TermHub connues.
6. Comparer les métadonnées et l'état réel.
7. Réconcilier les états.
8. Restaurer le dernier workspace.
9. Réattacher les terminaux nécessaires.
10. Proposer la reprise des agents interrompus lorsque possible.

Les sessions tmux inconnues ne doivent jamais être supprimées automatiquement.

---

## 14. Raccourcis clavier

| Raccourci | Action |
|---|---|
| Cmd + N | Nouvelle session |
| Cmd + Shift + N | Nouveau projet |
| Cmd + K | Recherche globale |
| Cmd + 1 à 9 | Navigation entre sessions |
| Cmd + W | Fermer l'onglet |
| Cmd + D | Split vertical |
| Cmd + Shift + D | Split horizontal |
| Cmd + , | Paramètres |

Les raccourcis doivent être configurables ultérieurement.

---

## 15. Exigences non fonctionnelles

### Performance
- Interface fluide.
- Navigation sans rechargement de page.
- Chargement progressif des terminaux.
- Gestion efficace des sorties volumineuses.
- Pas de blocage du Renderer par les opérations système.

### Fiabilité
- Une fermeture de fenêtre ne doit pas tuer les sessions.
- Une erreur d'un agent ne doit pas arrêter les autres sessions.
- Une session perdue doit être signalée.
- Les données doivent être cohérentes après un crash.
- Les opérations de restauration doivent être idempotentes.

### Compatibilité
- macOS Apple Silicon prioritaire.
- Compatibilité Intel à évaluer lors du packaging.
- Détection des environnements et exécutables installés.
- Support du shell utilisateur configuré.

---

## 16. Périmètre MVP

Inclus :
- Gestion des projets.
- Gestion des sessions.
- Claude Code.
- Codex CLI.
- Shell classique.
- Terminal intégré.
- Persistance tmux.
- Restauration automatique.
- Onglets.
- Split view.
- SQLite.
- Git basique.
- Paramètres essentiels.

Exclus :
- Éditeur de code intégré.
- Collaboration cloud.
- Synchronisation entre ordinateurs.
- Git worktrees.
- Gestion avancée des branches.
- Marketplace d'agents.
- Automatisation des agents.
- Historique complet des conversations des agents.
- Comptabilité des tokens et coûts.

---

## 17. Critères de validation du produit

TermHub sera considéré comme fonctionnel lorsque :

1. Un utilisateur peut créer plusieurs projets.
2. Chaque projet peut contenir plusieurs sessions.
3. Il est possible de lancer Claude Code, Codex et un shell.
4. Plusieurs sessions peuvent fonctionner simultanément.
5. Fermer l'application ne détruit pas les sessions tmux.
6. Rouvrir l'application permet de retrouver les sessions.
7. Les sessions peuvent être affichées en onglets ou en split view.
8. Le redémarrage du Mac déclenche un processus de restauration cohérent.
9. L'état Git est correctement affiché.
10. Une session peut être arrêtée explicitement sans affecter les autres.
11. Un crash du Renderer ne détruit pas les processus gérés par tmux.
12. Les données des projets et sessions sont conservées localement.

---

## 18. Références techniques

Documentation officielle à consulter pendant le développement :

- Electron Security: https://www.electronjs.org/docs/latest/tutorial/security/
- Electron IPC: https://www.electronjs.org/docs/latest/tutorial/ipc/
- Electron Context Isolation: https://www.electronjs.org/docs/latest/tutorial/context-isolation/
- xterm.js: https://xtermjs.org/docs/
- tmux control mode: https://github.com/tmux/tmux/wiki/Control-Mode
- tmux: https://github.com/tmux/tmux/wiki
- Claude Code: https://code.claude.com/docs/
- Codex CLI: https://developers.openai.com/codex/cli/
- Drizzle ORM: https://orm.drizzle.team/docs/overview
- Zustand: https://zustand.docs.pmnd.rs/

---

**Fin du cahier des charges technique — TermHub v1.0**