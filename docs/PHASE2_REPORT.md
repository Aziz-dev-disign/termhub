# Phase 2 — Project Manager

**Date :** 2026-12-05 · **Statut :** En validation (en attente de validation utilisateur)

## Livré

### Base de données
- Migration `0001_project_favorites` : `ALTER TABLE projects ADD is_favorite` — ajout de colonne simple, **sans reconstruction de table** (vérifié par test sur une base 0000 contenant des données : rien n'est perdu, aucune cascade déclenchée).
- `ProjectsRepository` : tri favoris → `sort_order` → nom ; conflit de chemin détecté par code SQLite (`ProjectPathConflictError`) ; mise à jour partielle.
- `SessionsReadRepository` (lecture seule jusqu'à la Phase 4) : sessions par projet, compteurs total / actives, suppression des métadonnées d'un projet.

### Main Process
- `ProjectService`, `WorkspaceService`, handlers `projects:*` et `workspace:*`, preload étendu.
- **Chemins** : absolus, canonicalisés (`realpath`, casse réelle sur disque — APFS insensible à la casse), dossier existant, lisible et traversable ; `/` refusé ; doublons détectés (même dossier via symlink, `/var` vs `/private/var`, casse différente, slash final).
- **Disponibilité** calculée à chaque listing (`available` / `missing` / `inaccessible`), en parallèle, chaque vérification bornée à 1,5 s (volumes réseau lents).
- **Suppression** (une transaction) : ne supprime jamais le dossier, ne tue jamais tmux ; refusée tant que des sessions actives existent (`PROJECT_HAS_LIVE_SESSIONS`, sans option de forçage) ; seconde confirmation explicite si des métadonnées de sessions arrêtées existent (`PROJECT_HAS_SESSIONS`).
- Sélecteur de dossier macOS natif attaché à la fenêtre émettrice.
- Base indisponible : toutes les opérations projets répondent `DATABASE_UNAVAILABLE`, le terminal continue de fonctionner.

### Interface
- Sidebar : recherche réelle (nom ou chemin, Échap pour effacer), section Favoris, liste des projets, menu contextuel (clic droit ou « ⋯ »).
- `ProjectDialog` (création / édition : nom, couleur, icône parmi des listes fermées), `DeleteProjectDialog`, vue projet (en-tête, état du dossier, sessions associées avec état vide honnête), bannière « dossier indisponible » avec **Locate folder…** et **Remove from TermHub**.
- Le dialogue de suppression **signale les sessions dès l'ouverture** (sessions actives : suppression bloquée ; sessions enregistrées : case à cocher obligatoire) — correctif d'intégration suite au rapport QA.
- Raccourci **Cmd+Shift+N** (nouveau projet), sans jamais injecter de caractère dans le terminal.
- Projet sélectionné persisté en base et restauré au démarrage.

## Corrections d'intégration (Tech Lead)

- **Zod embarqué dans le renderer** (existait depuis la Phase 1) : les constantes partagées sont désormais dans un module sans Zod, `@termhub/shared/constants`. Bundle renderer : 1 618 kB → 1 449 kB, 0 occurrence de Zod. Un test (`tests/unit/renderer-imports.test.ts`) empêche toute régression.
- Signalement anticipé des sessions dans le dialogue de suppression (règle du plan §5).

## Tests

| Suite | Résultat |
|---|---|
| Typecheck (tous workspaces + racine) | OK |
| `npm test` (unitaires + intégration) | **191/191** (16 fichiers : base 63, main 114, moteur terminal 13, garde imports 1) |
| `npm run build` | OK, sans avertissement |
| `npx playwright test` | **22/22** (Phase 0 : 5, Phase 1 : 6, Phase 2 : 11), répété 3 fois par le QA |

Scénarios e2e Phase 2 : création (UI, Cmd+Shift+N depuis le terminal), sélecteur annulé, chemins invalides et doublons, édition, favoris, recherche, suppression (dossier intact au fichier près), dossier devenu indisponible (déplacé, `chmod 000`, remplacé par un fichier) et relocalisation, projets avec sessions (actives / arrêtées), **persistance complète après fermeture et relance** (critère d'acceptation), surface d'API exacte.

Seul élément simulé dans les tests : le sélecteur de dossier natif macOS (non pilotable par Playwright), remplacé dans le Main par une fonction renvoyant le dossier de test. Toute la logique applicative reste réelle.

## Critère d'acceptation

| Critère | Statut |
|---|---|
| Un utilisateur peut organiser plusieurs projets et retrouver leurs informations après fermeture et réouverture de l'application | ✅ |

## Limites / points ouverts

- Une vérification de disponibilité qui dépasse 1,5 s n'annule pas l'appel système sous-jacent : plusieurs volumes réseau bloqués pourraient occuper temporairement le pool d'I/O de Node. Acceptable pour le MVP.
- La liste des sessions d'un projet est vide en pratique tant que la création de sessions liées aux projets n'existe pas (Phase 4).
- Pas encore de tests unitaires côté renderer (pas d'outillage de test composant) : la couverture UI repose sur les tests e2e.
- Nouvelle dépendance : `radix-ui` (dialogues et menus accessibles via shadcn/ui).
