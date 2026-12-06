# Phase 5 — Agent Manager

**Date :** 2026-12-07 · **Statut :** Terminé (validé par l'utilisateur)

## Décisions utilisateur

1. **Lancement :** la commande de l'agent est tapée une seule fois dans le shell de connexion, avec l'environnement du profil (PATH, nvm, variables). Quand l'agent se termine, l'utilisateur revient dans son shell.
2. **Codex** : non installé au départ (adaptateur écrit selon la documentation officielle). L'utilisateur l'a ensuite installé via l'application ChatGPT ; il a alors été vérifié en réel (voir « Correctifs après retour utilisateur »).
3. **Identifiant de conversation Claude :** assigné au lancement (`claude --session-id <uuid>`), enregistré, puis repris avec `claude --resume <uuid>`.

## Faits vérifiés avant l'intégration
- **Claude Code 2.1.337 (installé).** Son `--help` confirme `--session-id <uuid>`, `-r, --resume [value]` et `-c, --continue`.
- **Codex (documentation officielle) :**
  - `-C, --cd` ;
  - `codex resume <id>` ;
  - `codex resume --last` (conversation la plus récente du dossier courant) ;
  - `codex resume` (sélecteur).
  - Aucun moyen documenté d'assigner un identifiant au démarrage ni de lister les conversations. TermHub n'enregistre donc un identifiant Codex que s'il a été fourni par l'utilisateur.

## Livré

### `@termhub/agents` (nouveau package, Node pur)
- **Contrat commun** `AgentAdapter` : `detect`, `buildStartCommand`, `buildResumeCommand`. Chaque commande est un `CommandSpec` composé d'un exécutable absolu et d'arguments séparés.
- **Adaptateurs** Claude Code et Codex, plus la détection du shell (zsh ou bash, validé contre `/etc/shells`).
- **Détection :**
  - Le PATH utilisé est celui du shell de connexion, lu par une commande fixe à marqueurs (timeout 5 s, avec repli). Une application lancée depuis le Finder n'a sinon qu'un PATH minimal.
  - L'exécutable trouvé est un fichier exécutable.
  - La version est lue via `--version`.
  - Les capacités sont déduites de l'aide de la version installée. Une option obligatoire absente donne le statut `unsupported` (« version incompatible »).
  - Statuts possibles : `available`, `missing`, `unsupported`, `error`. La détection ne lève jamais d'exception.
- **`quoteCommandLine` :** chaque argument est échappé, et les caractères de contrôle sont refusés. Vérifié dans de vrais zsh, bash et sh.
- **Registre :** détection mise en cache, rafraîchissement à la demande.

### Base
- Le dépôt `agent_sessions` contient une seule conversation par session (upsert transactionnel). Elle est supprimée en cascade avec la session.

### Main
- **IPC :**
  - `agents:list` renvoie le shell en premier, puis Claude Code et Codex.
  - `agents:open-docs` ouvre uniquement l'URL officielle d'installation, fixée dans Main, en https.
- **Création d'une session d'agent :**
  - la disponibilité est vérifiée avant de créer quoi que ce soit (`AGENT_UNAVAILABLE`, `AGENT_RESUME_UNSUPPORTED`) ;
  - l'enregistrement de la session et celui de la conversation sont écrits dans la même transaction ;
  - la commande est tapée une seule fois ;
  - l'UUID Claude est distinct de l'identifiant TermHub et du nom tmux.
- **Relance explicite :** `none` (shell seul, par défaut), `resume` (identifiant enregistré), `continue-last`, `picker`, `new` (nouvel UUID).
- **Aucun démarrage ni aucune reprise automatique d'un agent.** Les événements ne contiennent ni identifiant, ni commande, ni sortie.

### Interface
- **Dialogue de création :**
  - agents affichés avec leur statut et leur version ;
  - lien vers le guide d'installation si l'agent est absent ;
  - bouton de rafraîchissement de la détection ;
  - modes de lancement limités aux capacités de l'agent ;
  - identifiant validé avant envoi.
- **Dialogue de relance :** « shell seul » sélectionné par défaut ; la reprise est désactivée, avec la raison affichée, quand aucun identifiant n'est connu.
- **Indicateur d'agent** sur chaque session. Dans la barre d'informations, identifiant de conversation copiable.
- **Panneau de session terminée :** il indique que la reprise dépend de l'agent, sans rien promettre.
- **Section « Agents »** dans les paramètres.

## Correctifs après retour utilisateur
- **Écran vide sans projet :** le bouton principal « New session » était désactivé, une impasse. Il est remplacé par « Add project folder… », qui ouvre le sélecteur de dossier. Test e2e ajouté (Phase 2).
- **Codex installé avec l'application ChatGPT :** le CLI se trouve dans `ChatGPT.app/Contents/Resources/codex-cli/bin/codex` (point d'entrée déclaré dans `codex-package.json`), sans être dans le PATH.
  - L'adaptateur cherche maintenant cet emplacement après le PATH ; le PATH reste prioritaire.
  - Le mécanisme de test `TERMHUB_AGENT_DISABLE_FALLBACK=1` désactive ce repli. Il garde déterministes les tests « Codex absent » et est activé dans la configuration Vitest et l'environnement e2e par défaut.
- **Vérification réelle de Codex 0.174.0-alpha.17 :**
  - son `--help` liste `resume`, et `resume --help` définit `--last` et `[SESSION_ID]` (UUID ou nom), ce qui confirme les hypothèses de l'adaptateur ;
  - détection `available` avec toutes les capacités attendues ;
  - lancement réel dans un `CODEX_HOME` isolé (votre `~/.codex` n'est jamais touché), **sans envoyer de message** ;
  - Ctrl+C ramène au shell.

## Corrections d'intégration (Tech Lead)
- **Test e2e de validation :** `relaunch(undefined)` déclenchait la valeur par défaut du paramètre et gardait le faux Codex dans le PATH. Le helper accepte maintenant `null` pour relancer sans agent factice.

## Tests

| Suite | Résultat |
|---|---|
| Typecheck (tous les workspaces et la racine) | OK |
| `npm test` | **510/510** (37 fichiers) |
| `npm run build` | OK, 0 occurrence de Zod dans le renderer |
| `npx playwright test` | **59/59**, 3 passes consécutives (6,1 min, 6,0 min, 6,0 min) |

### Réel et factice
- **Réel :**
  - détection de Claude Code (disponible, version 2.1.337, toutes les capacités) et de Codex (absent) ;
  - lancement réel de Claude avec `--session-id <uuid>` dans une configuration isolée (`CLAUDE_CONFIG_DIR` temporaire), **sans jamais envoyer de message** ;
  - retour au shell après Ctrl+C.
- **Factice (exécutable de test injecté par `TERMHUB_AGENT_EXTRA_PATH`) :**
  - tous les modes Codex et les modes de reprise de Claude, avec l'argv exact, le dossier de travail et une seule exécution ;
  - session d'agent interrompue (serveur tmux tué), puis relance avec chaque action ;
  - isolation des erreurs : un agent qui sort en erreur n'affecte pas les autres sessions.

## Critère d'acceptation

| Critère | Statut |
|---|---|
| Créer une session avec Claude Code, Codex ou un shell classique sans changer d'interface | ✅ Claude Code, Codex (version de l'application ChatGPT) et shell, lancés en réel. Les modes de reprise de Codex sont vérifiés par l'argv avec un exécutable factice et par l'aide réelle. |

## Limites / points ouverts
- **Codex de l'application ChatGPT :** c'est une version alpha. Son emplacement dans le bundle peut changer avec une mise à jour de ChatGPT ; la détection affichera alors « missing » avec le lien d'installation. La reprise réelle d'une conversation Codex n'est pas testée, car elle nécessiterait une conversation réelle (réseau, compte).
- **Reprise d'une conversation Claude jamais sauvegardée** (aucun message envoyé) : Claude affiche sa propre erreur, et l'utilisateur reste dans le shell.
- **`continue-last` et `picker`** ne mettent pas à jour l'identifiant enregistré : TermHub ne peut pas savoir quelle conversation l'agent a choisie.
- **Détection relancée à chaque ouverture** du dialogue de création, ce qui exécute `--version` et `--help` des agents. Si c'est trop coûteux, on peut passer au cache seul.
- **Bannière parasite :** tuer une session tmux attachée depuis l'extérieur de TermHub affiche « Attaching failed SESSION_NOT_FOUND ». Ce comportement existait déjà avant cette phase et sera traité en Phase 6 ou 9.
