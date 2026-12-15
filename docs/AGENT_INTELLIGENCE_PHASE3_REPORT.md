# Agent Intelligence — Phase 3 : Agent Command Center — rapport

**Statut :** livré sur la branche `agent-intel-phase3-commands`, en attente de revue. Pas de PR ouverte.
**Références :** `docs/AGENT_INTELLIGENCE_PHASE3_PLAN.md`, `docs/AGENT_COMMAND_EXECUTION_EVALUATION.md`.

## Livré
- **Vue Agents › Commandes**, à côté de Skills (onglets dans l'en-tête). Lecture seule : aucun bouton d'exécution ni d'insertion, aucun lien ouvrable (les URL de la documentation se copient), aucun nouveau raccourci.
- **Catalogues statiques sourcés** (aucun accès réseau à l'exécution) :
  - Claude Code : 240 entrées (31 commandes CLI, 83 options, 99 commandes slash, 26 skills, 1 workflow ; 3 marquées retirées).
  - Codex : 115 entrées (28 sous-commandes dont 1 retirée, 61 commandes slash, 26 options).
  - TermHub : 14 actions, construites à partir de la palette et du catalogue de raccourcis (pas de second mécanisme d'exécution).
- **Deux dimensions indépendantes** : statut dans la documentation (`documented`, `removed`, `not-documented`, `unknown`) et détection locale (`detected-locally`, `not-detected-locally`, `agent-not-installed`, `not-checked`). La disponibilité affichée en est dérivée, avec la version installée. Une option documentée mais absente de `--help` est « documentée, absente de l'aide locale », jamais « indisponible ».
- **Entrées vues seulement dans l'aide locale** : affichées « non documentées officiellement », avec la ligne d'aide en texte brut.
- **Fraîcheur** : date de vérification, version CLI utilisée, pages sources (date, version de doc non indiquée, lacunes, empreinte), bandeau de dérive quand la version installée diffère de celle du catalogue.
- **Fiche** : syntaxe avec paramètres surlignés, exemple documenté (jamais inventé), effets (documentés ou déduits, avec la raison), avertissements destructif / permissions / compte, conditions, notes, entrées liées, source, vérification. Les commandes de session portent la mention « à taper dans une session, pas dans le shell » et sont copiées avec leur `/`.
- **Skills** : renvoi vers le Skills Explorer quand un skill de même nom existe (navigation seulement, pas de seconde découverte). La documentation ne dit pas qui l'emporte entre un skill local et un skill intégré : l'interface le dit.

## Architecture
- `packages/shared/src/commands.ts` : contrats et schéma de requête strict `{ agent, refresh? }`.
- `packages/agents/src/commands/` : schéma strict du catalogue, analyse de l'aide, comparaison de versions, résolution, trois fichiers de données Claude/Codex.
- Détection Phase 5 réutilisée : `detectDetailed` et `registry.helpText` exposent l'aide déjà lue. **Aucun processus supplémentaire.**
- Main : `CommandsService` et un seul canal `commands:list`.
- Outils : `scripts/commands/check-command-catalog.mjs` (développement uniquement, ne modifie jamais le catalogue) et l'index `doc-index.json` (noms extraits des pages, pas le texte des pages).

## Tests exacts
| Commande | Résultat |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` | 152 fichiers, 1962/1962 (un test terminal-engine a échoué une fois sous charge, puis passe seul 22/22 et dans la suite complète) |
| `npm run build` | exit 0 |
| `npx playwright test` (complet) | 171 passés, 3 échecs attendus (listes de clés de l'API : `commands` ajouté) ; ces 3 tests relancés avec Commands et Skills : 36/36 |
| `commands-explorer.spec.ts` ×2 | 16/16 |

Ce que prouvent les tests :
- **Couverture, dans les deux sens** : rien d'inventé, rien d'oublié par rapport à l'index des pages officielles. Les alias, versions minimales et retraits sont vérifiés.
- **Moteur** : analyse de vraies sorties `--help`, d'entrées hostiles et aléatoires ; versions préversion ; chaque règle de disponibilité.
- **Sécurité** : un seul canal IPC `commands:list`, le preload n'expose que `list`, 19 requêtes invalides rejetées.
- **E2E** : les faux agents n'enregistrent aucun lancement, seulement les sondes `--version` et `--help`. Pas de bouton exécuter/insérer/ouvrir, pas de lien. Français couvert.

## À vérifier (signalé par les rédacteurs)
- 17 options Codex au statut « documentation inconnue » : le tableau officiel n'est pas dans le Markdown ; leurs résumés viennent de l'aide locale 0.174.0-alpha.17.
- `--ask-for-approval` est marquée documentée sur la seule foi d'une recommandation d'usage.
- Effets déduits (avec note), notamment `update`, `install`, `rm`, `stop`, `daemon stop`, `/batch`, `/design`, `/daemon`, `codex sandbox`. Plusieurs entrées n'ont aucun effet documenté (affiché comme tel, jamais « sans risque »).
- `claude mcp add` : la page ne documente que la forme `--web` ; sa version minimale 2.1.330 est traitée comme valable pour toute l'entrée.
- Les comptes de l'aide locale (Claude 67 options et 19 sous-commandes, Codex 26 options) sont inférieurs aux ≈84 et ≈28 du brief initial, qui venaient de la documentation.
- Un test de `terminal-engine` est sensible à la charge machine (non lié à cette phase).

## Limites
- Catalogue figé au 2026-12-15 : les CLI évoluent. Le script de maintenance détecte les écarts, la mise à jour reste manuelle.
- Les sources ne sont pas ajoutées au dépôt (droits d'auteur) ; l'index des noms suffit pour les tests.
- Pas d'exécution (volontaire) : voir le document d'évaluation.

## Captures
`docs/assets/agent-intel-phase3/` (8 captures : option non détectée, slash en session, destructif, aide locale seule, sources, Codex préversion, actions TermHub, français).
