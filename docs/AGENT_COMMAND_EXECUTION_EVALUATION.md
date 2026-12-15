# Agent Command Center : évaluation d'une exécution contrôlée (non implémentée)

**Statut :** évaluation seulement. Rien dans ce document n'est activé ni implémenté. En Phase 3 (V1), le Command Center ne fait que documenter et copier.
**Références :** `TERMHUB_AGENT_INTELLIGENCE.md` §6 « Exécution » ; `docs/AGENT_INTELLIGENCE_PHASE3_PLAN.md` (arbitrage C7).

## 1. Ce qui est en jeu

Exécuter une entrée du catalogue depuis TermHub reviendrait à **taper du texte dans une session tmux existante**. C'est le seul canal possible : TermHub ne lance pas les agents en dehors des sessions. Ce texte peut être de deux natures différentes.

| Nature | Où il est interprété | Exemple | Risque propre |
|---|---|---|---|
| Commande shell | Le shell de connexion de la session | `claude mcp list`, `codex resume --last` | Le shell interprète tout : guillemets, `;`, `$()`, variables. |
| Commande interne (slash) | L'agent en cours d'exécution dans la session | `/compact`, `/permissions` | Si l'agent n'est pas au premier plan, le texte part au shell (ou ailleurs). |

TermHub ne peut pas savoir de façon fiable ce qui est au premier plan dans un pane tmux. Le nom du processus courant (`pane_current_command`) est une indication, pas une preuve. Un agent peut aussi être en train d'attendre une confirmation, un mot de passe ou un choix dans un menu.

## 2. Conditions minimales si la fonctionnalité était proposée

1. **Session cible choisie explicitement** à chaque fois. Pas de « session active » implicite et pas de mémorisation silencieuse du dernier choix.
2. **Affichage de la commande exacte** qui sera tapée, octet par octet, avec ses arguments séparés et les caractères invisibles rendus visibles.
3. **Substitutions visibles** : chaque paramètre `<x>` ou `[x]` est saisi dans un champ dédié et validé (liste blanche de caractères par type de paramètre). Le texte final est montré avant l'envoi. Pas de construction de commande shell par interpolation : la commande est citée avec le même mécanisme que les lancements d'agents (`quoteCommandLine`).
4. **Distinction shell / slash** affichée et vérifiée : une commande slash n'est envoyée que si le processus au premier plan du pane est l'agent correspondant. Sinon c'est un refus, pas une tentative.
5. **Risques signalés** à partir de la taxonomie du catalogue (`destructive`, `permissions`, `account`, `cloud`, `files`, `config`). Si les effets ne sont pas documentés, c'est traité comme un risque inconnu, jamais comme une absence de risque.
6. **Confirmation obligatoire** pour toute entrée qui n'est pas `read-only` documentée, et une confirmation renforcée (retaper le nom) pour `destructive` et `permissions`.
7. **Aucune exécution automatique** : ni à l'ouverture d'une fiche, ni au survol, ni par un raccourci clavier, ni depuis la palette sans passer par la même confirmation.
8. **Liste d'exclusion permanente**, quelle que soit la confirmation : entrées `removed`, `requires-newer`, `detected-undocumented` (non vérifiées), et options qui désactivent les protections (`--dangerously-skip-permissions`, `--dangerously-bypass-approvals-and-sandbox`/`--yolo`, `--allow-dangerously-skip-permissions`).
9. **Pas d'envoi de retour chariot** sans action explicite séparée (« insérer » puis « valider »), pour que l'utilisateur garde la main dans le terminal.
10. **Traçabilité** : journal local de l'action (identifiant d'entrée, session, horodatage), **sans** le texte des arguments, qui peut contenir des secrets.

## 3. Ce que l'architecture actuelle permet et ne permet pas

- **Permet :** la saisie de texte dans une session passe déjà par Main et le terminal engine (`send-keys` littéral). Les identifiants de session TermHub sont stables. La citation des arguments existe (`quoteCommandLine`).
- **Ne permet pas aujourd'hui :**
  - savoir de façon fiable quel programme lit l'entrée du pane ;
  - savoir si l'agent est prêt à recevoir une commande slash, ou s'il est en pleine réponse ou dans un dialogue ;
  - connaître la sortie ou le résultat de la commande. TermHub ne lit pas la sortie terminal pour l'interpréter, et ne doit pas le faire par défaut.

## 4. Recommandation

**Ne pas exécuter.** Une étape intermédiaire raisonnable, si le besoin se confirme, serait **« Insérer dans une session » sans valider**. Le texte serait tapé dans le pane choisi mais sans retour chariot, avec les conditions 1 à 5, 7 et 8. L'utilisateur relit dans le terminal et appuie lui-même sur Entrée. La responsabilité finale reste au clavier, et TermHub n'a jamais à présumer de l'état de l'agent.

Même cette étape demanderait :
- une décision produit explicite, car elle touche à la règle « ne pas relancer automatiquement une commande » ;
- un canal IPC dédié (`commands:insert`), avec un schéma strict (identifiant d'entrée + identifiant de session + valeurs de paramètres validées). Aucun texte libre ne serait accepté ;
- des tests e2e prouvant l'absence de retour chariot et le refus d'une commande slash quand l'agent n'est pas au premier plan.

## 5. Garde-fous de la V1 (implémentés)

- Il n'existe aucun canal IPC `commands:*` autre que `commands:list`. Un test le vérifie.
- Le Command Center n'appelle aucune API terminal ni de session, et ne propose aucun bouton d'exécution ni d'insertion.
- Les liens vers la documentation sont copiables, jamais ouverts.
- Les actions TermHub restent exécutables uniquement par leur chemin existant (palette ⌘K, menu, raccourcis).
