# Agent Intelligence — Phase 5 : Intelligent Command Palette — rapport

**Branche :** `agent-intel-phase5-palette` (depuis `main` @ `80544a7`).
**Références :** `docs/AGENT_INTELLIGENCE_PHASE5_PLAN.md`, `TERMHUB_AGENT_INTELLIGENCE.md` §8.

## Livré
La palette ⌘K est étendue en point d'accès unifié, **sans nouveau canal IPC, sans changement Main ni preload** (Renderer seul). Trois nouveaux types de résultats :
- **Commandes et options des agents** (Claude Code, Codex), depuis le catalogue de la Phase 3 (`commands-store`).
- **Skills** du projet sélectionné, depuis le store de la Phase 2 (`skills-store`, `skills:list`).
- **Sections des paramètres** (les 7).

Les 15 actions TermHub étaient déjà dans la palette : elles ne sont pas ajoutées une seconde fois (test d'unicité).

## Comportement
| Résultat | Entrée | ⌥Entrée |
|---|---|---|
| Commande ou option d'agent | ouvre sa fiche (Agents › Commandes, entrée sélectionnée, filtres levés) | copie la syntaxe (le `/` ou les `--` sont conservés) |
| Skill | ouvre sa fiche (Agents › Skills) | aucun effet |
| Section des paramètres | ouvre la section | aucun effet |
| Session, projet, non liée, action | inchangé | inchangé |

Échap ferme. Le pied de page change avec la ligne sélectionnée et dit toujours « Selecting never runs a command ». **Rien n'est exécuté, rien n'est écrit dans un terminal, aucune URL n'est ouverte.**

- **Catégorie et source** sur chaque ligne (Documentation officielle, Aide locale, Fichier local, TermHub).
- **Cinq états de vérification distincts, en texte :** vérifiée, non vérifiée, version non confirmée, retirée, version minimale non satisfaite. Une commande retirée n'est jamais rangée avec les « non vérifiées ». La raison vient des règles de la Phase 3.
- **Recherche vide** : sessions, projets, actions seulement (aucune entrée d'agent, de skill ni de paramètres).
- **Préfixes** : `/` limite aux commandes de session et skills ; `-` aux options. Retirés avant le classement ; la syntaxe copiée n'est pas modifiée. `a/b` et `x-y` restent des recherches normales.
- **Classement puis plafonds** : 6 commandes et 6 skills au plus hors correspondance exacte, total de 50, ordre stable, compteur de résultats masqués. Les sessions, projets et actions ne sont jamais masqués par les plafonds.
- **Skill local et entrée du catalogue de même nom** : deux lignes, mention « Same name as … » sur chacune.

## Chargement des données (états distincts)
`idle`, `loading`, `loaded` (même vide), `error`, sans jamais déduire « non chargé » d'une liste vide. Lecture seulement depuis `idle` ; jamais de seconde lecture pendant une lecture ni après une lecture terminée ; une erreur est retentée une fois par ouverture. Le projet sélectionné est respecté : la réponse tardive d'un autre projet atterrit dans sa propre portée et n'apparaît jamais. Une ligne d'état non sélectionnable signale « chargement » ou « erreur ».

## Tests
Voir « Résultats » ci-dessous.

## Écarts et décisions
- **⌥Entrée sur une section des paramètres** : aucun effet et la palette reste ouverte (la décision était ouverte, traitée comme les skills).
- **Échec de copie** : la palette reste ouverte avec une ligne d'erreur en place, au lieu de se fermer sur un faux succès.
- **Mention « Same name as »** : uniquement entre skill local et entrée du catalogue de type skill ou workflow (donc Claude Code : le catalogue Codex ne contient pas de skill).
- **Lignes plus hautes** : les nouveaux types affichent deux ou trois lignes (catégorie, source, vérification, raison) au lieu de la hauteur fixe des anciens.
- **Les lignes vérifiées** n'ont pas de badge ; leur raison (règle de disponibilité de la Phase 3) est affichée.
- Un test e2e nommait un skill « release-notes » : c'est un alias réel de `/changelog` ; renommé.

## Captures
`docs/assets/agent-intel-phase5/` : recherche vide, `mcp` plafonné, commande retirée, option vue seulement dans l'aide locale, même nom, option documentée, paramètres, français.
