# Agent Intelligence — Phase 5 : Intelligent Command Palette — plan technique

**Statut :** proposition, en attente de validation. Aucun code n'a été modifié.
**Branche :** `agent-intel-phase5-palette`, créée depuis `main` @ `80544a7` (PR #26 fusionnée).
**Références :** `TERMHUB_AGENT_INTELLIGENCE.md` §8 et « Phase 5 » ; `AGENT_INTELLIGENCE_AUDIT.md` (T10).

## 0. Objectif

Étendre la palette ⌘K existante en **point d'accès unifié** à : commandes et options documentées (Claude Code, Codex), skills, actions TermHub, projets, sessions et sections des paramètres.

Exigences de la spécification :
- chaque résultat indique sa **catégorie** et sa **source** ;
- les résultats **non vérifiés sont marqués** ;
- **la sélection ne déclenche jamais une commande** : elle navigue (ouvre la fiche) ou copie ;
- la palette **réutilise les registres existants** : pas de second catalogue, pas de second index, pas de doublons ;
- Échap annule.

## 1. État des lieux (audit, 2026-12-15)

- `CommandPalette.tsx` (358 lignes) : entrées `session`, `unlinked`, `project`, `action`, classées par `palette-search.ts` (`rankEntries`, pur, testé). Entrée : ouvrir ; ⌥Entrée : ouvrir « dans l'autre sens » (onglet ou volet). Les actions passent par `runAppAction`, le même chemin que les raccourcis.
- Les 15 actions TermHub viennent de `PALETTE_ACTIONS`. Le catalogue TermHub de la Phase 3 (Agents › Commandes) en est **dérivé**. Les actions sont donc déjà dans la palette : **elles ne seront pas ajoutées une seconde fois**.
- Catalogue Claude/Codex : `commands-store` (listing par agent, via `commands:list`, mis en cache côté Main, sans nouveau processus). 355 entrées, chacune avec sa disponibilité, son statut de documentation et sa source.
- Skills : `skills-store` (par projet, via `skills:list`, qui lit le disque). Les skills intégrés de Claude (`/batch`…) sont des entrées du catalogue de commandes, de type `skill` : un skill de ce nom présent sur le disque est une autre chose (la fiche de la Phase 3 les relie déjà).
- Sections des paramètres : 7 (`settings-sections.ts`).

## 2. Contrat proposé

**Aucun canal IPC nouveau, aucun changement Main.** Tout est Renderer, sur les stores et canaux existants (`commands:list`, `skills:list`).

```ts
type PaletteKind = 'session' | 'unlinked' | 'project' | 'action'          // existants
                 | 'agent-command' | 'skill' | 'settings-section';       // nouveaux

interface PaletteEntry {
  kind; id; name; fields; live?;
  source: PaletteSource;        // 'termhub' | 'claude-code-docs' | 'codex-docs' | 'local-skill' | 'settings'…
  verification: 'verified' | 'unverified' | 'not-applicable';
  unverifiedReason?: 'not-documented' | 'documentation-unknown' | 'removed' | 'requires-newer' | 'version-unconfirmed' | 'local-only';
}
```

- `id` d'une commande = l'id du catalogue (`cc.opt.add-dir`) ; d'un skill = sa clé (`skillKeyOf`) ; d'une section = son id. **Une entrée par objet sous-jacent**, vérifié par un test (pas deux lignes pour le même id).
- La **vérification** réutilise les règles de la Phase 3 (`availability`, `docStatus`) : une entrée vue seulement dans l'aide locale, de documentation inconnue, retirée ou exigeant une version plus récente est marquée « non vérifiée », avec la raison dans le texte, jamais seulement une couleur.

## 3. Comportement

| Résultat | Entrée | ⌥Entrée |
|---|---|---|
| Session, projet, non liée, action | comme aujourd'hui | comme aujourd'hui |
| Commande ou option de l'agent | **ouvre sa fiche** dans Agents › Commandes (navigation, entrée sélectionnée) | **copie la syntaxe** (commande slash : avec son `/`) |
| Skill | **ouvre sa fiche** dans Agents › Skills | pas d'action (le pied de page ne l'annonce pas) |
| Section des paramètres | ouvre la section | — |

- Rien n'est exécuté, rien n'est inséré dans un terminal, aucun lien externe n'est ouvert.
- Le **pied de page** de la palette change selon la ligne sélectionnée et dit explicitement ce que fait chaque touche (« ouvrir la fiche », « copier la syntaxe »).
- Les commandes de session (slash, skills, workflows) portent le rappel « à taper dans la session de l'agent, pas dans le shell », comme dans la fiche.
- Chaque ligne affiche : nom, détail court, **catégorie** (« Commande Claude Code », « Option Codex », « Skill », « Paramètres »…) et **source** (« Documentation officielle », « Aide locale », « Fichier local », « TermHub »), plus le marqueur « non vérifié » quand il s'applique.
- Palette ouverte avec une recherche vide : comportement actuel (sessions, projets, actions). Les entrées d'agents n'y apparaissent pas : 355 lignes noieraient le reste.

## 4. Classement à grande échelle

355 entrées + skills changent l'équilibre du classement actuel. Propositions :
- **Plafond par catégorie** dans la liste non filtrée (par exemple 6 commandes d'agent et 6 skills par requête) pour qu'une requête courte comme `mcp` ne chasse pas les sessions et les projets ; le total reste plafonné à 50.
- **Préfixes de portée**, optionnels : `/` limite aux commandes de session et skills (`/compact`), `-` aux options (`--add-dir`). Sans préfixe, tout est cherché.
- Le classement garde ses règles (score, puis catégorie, puis ordre stable). Les nouveaux types se placent après les actions à score égal.

## 5. Chargement des données

- **Catalogue des commandes** : à l'ouverture de la palette, si le listing d'un agent n'est pas chargé, `commands.list` est appelé (lecture seule, déjà en cache côté Main). Les résultats apparaissent à l'arrivée, sans bloquer la saisie.
- **Skills** : c'est une lecture du disque. Voir la décision D3.
- **Fraîcheur** : les entrées héritent du listing (date de vérification, version installée) ; le bandeau de dérive de la Phase 3 n'est pas dupliqué, mais la raison « version non confirmée » est portée par la ligne.

## 6. Décisions à valider

- **D1. Action de la touche Entrée sur une commande d'agent** : ouvrir la fiche (navigation). *Recommandé.* Alternative : copier directement. La fiche donne le contexte (effets, disponibilité) avant toute copie.
- **D2. ⌥Entrée sur une commande** : copier la syntaxe. *Recommandé.* Cela réutilise le geste « autre action » déjà appris pour les sessions, sans rien exécuter.
- **D3. Skills dans la palette** : charger à l'ouverture les skills du projet sélectionné **si le store est vide** (même appel et même lecture que la vue Skills), de façon asynchrone et marquée avec sa date. *Recommandé.* Alternative : n'afficher que les skills déjà chargés, avec une ligne « Skills non chargés : ouvrez Agents › Skills ». Plus prudent, mais la recherche de skills ne marche qu'après une visite de la vue.
- **D4. Doublons entre un skill local et une entrée du catalogue de même nom** : deux lignes, avec sources et catégories distinctes (« Skill intégré, documentation » / « Skill local, fichier ») et la mention « même nom que… », parce que ce ne sont pas le même objet (la documentation ne dit pas lequel l'emporte). *Recommandé.* Alternative : une seule ligne fusionnée, qui affirmerait une équivalence non établie.
- **D5. Sections des paramètres** : les 7 sections deviennent des entrées de navigation. *Recommandé* (la spécification demande la navigation vers les paramètres). Alternative : s'en tenir à l'action « Settings » existante.
- **D6. Préfixes `/` et `-`** et plafond par catégorie (§4). *Recommandé.* Alternative : aucun préfixe, plafond seul.
- **D7. Pas de raccourci nouveau**, comme en Phases 3 et 4 : ⌘K reste l'unique entrée.

## 7. Sécurité et garanties

- Aucun nouveau canal, aucune nouvelle capacité du preload.
- Aucune écriture dans un terminal, aucune commande exécutée, aucune URL ouverte (la source se copie dans la fiche, comme en Phase 3).
- Test statique : le code de la palette n'appelle aucune API du terminal ni `sessions.create/restart/stop`, ni `terminal.*`, pour les nouveaux types d'entrée.
- La copie passe par le presse-papiers du Renderer, comme en Phase 3, avec un événement `copy` observé en e2e.
- Aucun texte venu de l'aide locale n'est rendu comme HTML ; les chaînes sont du texte brut.
- Rien n'est journalisé (pas de requête de recherche dans les logs).

## 8. Découpage

Phase entièrement Renderer : peu de fichiers, beaucoup de couplage avec `CommandPalette.tsx`. Je propose **un seul agent** de développement plutôt que deux (éviter deux agents sur les mêmes fichiers) :
- **Moi** : contrat des entrées (`palette-search.ts`, types), décisions de classement, intégration, e2e, captures, rapport.
- **T1 (Renderer)** : sources d'entrées (`lib/palette-sources.ts`), chargement à l'ouverture, lignes et pied de page, messages en/fr, tests unitaires.

## 9. Tests prévus

- **Unitaires** : classement (plafonds, préfixes, ordre stable), unicité des entrées par objet, marquage « non vérifié » pour chaque raison, catégories et sources traduites en en/fr, recherche vide, absence de doublon avec les actions TermHub, doublon skill local / skill intégré.
- **Sécurité** : le module ne référence aucune API d'écriture ; les entrées n'embarquent que des ids et du texte.
- **E2E** (vraie app, faux agents) : catégories multiples, source et marqueur « non vérifié » visibles, Entrée ouvre la fiche sans rien lancer (`fakes.calls()` inchangé, aucune frappe dans tmux), ⌥Entrée copie (écouteur `copy`), Échap annule sans effet, agent absent, skills non chargés puis chargés, préfixes, recherche vide, français, aucune nouvelle donnée envoyée au terminal.
- **Suites complètes** : typecheck, `npm test`, build, Playwright complet.

## 10. Risques

- **Bruit** : 355+ entrées. Mitigation : plafonds, préfixes, aucune entrée d'agent sans requête.
- **Lenteur à l'ouverture** : chargement asynchrone, jamais bloquant ; la palette reste utilisable avec ce qui est déjà là.
- **Confusion d'exécution** : l'utilisateur pourrait croire qu'Entrée lance la commande. Mitigation : pied de page explicite, catégorie « Commande Claude Code », test e2e de non-exécution.
