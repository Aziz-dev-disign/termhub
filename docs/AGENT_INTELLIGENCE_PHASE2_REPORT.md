# Agent Intelligence — Phase 2 : Skills Explorer — rapport

**Statut :** livré, en attente de revue (PR).
**Branche :** `agent-intel-phase2-skills`.
**Références :** `docs/AGENT_INTELLIGENCE_PHASE2_PLAN.md` (arbitrages B1–B10 validés le 2026-12-12).

## Livré

**Navigation (D7).** Nouvelle entrée `Agents` dans la barre latérale, avec la sous-vue « Agents › Skills ». Elle s'ouvre aussi par le menu Affichage → Skills, par la palette et par ⇧⌘A.

**Portée (B8).**
- « Global + projet sélectionné » par défaut.
- « Global uniquement » au choix.
- Sans projet sélectionné, la portée est globale et l'interface l'indique.

**Emplacements indexés.** Chacun est marqué documenté, documenté (paraphrase), déduit ou détecté localement (expérimental).
- Claude Code :
  - skills personnels ;
  - skills claude.ai (`synced`, invocation `/anthropic-skills:<nom>`) ;
  - skills entreprise, au chemin macOS déduit (B4) ;
  - skills de projet, du dossier du projet jusqu'à la racine du dépôt ;
  - commandes de l'ancien format `.claude/commands` (B5), y compris les sous-dossiers (`/dir:nom`).
- Codex :
  - `~/.agents/skills` ;
  - `/etc/codex/skills` ;
  - `.agents/skills` du dépôt ;
  - `~/.codex/skills`, y compris `.system`, en expérimental (D3).

**Non indexé en V1, et signalé comme tel dans l'interface.**
- Plugins Claude (D4) et plugins Codex.
- Skills intégrés au binaire Codex.
- Skills imbriqués dans les sous-dossiers d'un projet, et `--add-dir` (B6).
- `.trash`.

**Liste.**
- Regroupée par agent puis par portée.
- Badges : malformé, nouveau, modifié, ancienne commande, expérimental, déduit, masqué, doublon, avertissements. Au plus deux par ligne, puis « +n » ; tous sont visibles dans la fiche.
- Filtres avec compteurs : agent, portée, état, doublons, et changement une fois qu'une indexation précédente existe.
- Recherche par nom, description et chemin.
- Clavier comme dans Changes.

**Fiche.**
- Métadonnées : agent, format, portée, invocation, chemin, cible de lien symbolique, date, taille, champs présents, fichiers annexes (comptés, jamais ouverts).
- Compatibilité : « confirmée » uniquement pour l'agent dont l'emplacement est documenté, jamais entre agents.
- Avertissements expliqués.
- Skills liés : même nom, masqué par, copie identique.
- Contenu en Markdown rendu ou en source.

**Priorités et doublons.**
- Claude : Entreprise > Personnel > Projet ; à portée égale, un skill l'emporte sur une commande. L'entrée perdante est barrée et marquée « Masqué ».
- Codex : doublons sans masquage (les deux apparaissent).

**Index persisté (D9, B10).**
- Clé `preferences` `skills.index.v1` : métadonnées et empreintes uniquement, jamais le contenu.
- « Nouveau / modifié / supprimé depuis la dernière indexation » survit au redémarrage.
- Au premier scan, aucun badge « nouveau », car il n'y a rien à comparer.

**Surveillance (B7).**
- `fs.watch` récursif sur les emplacements existants, uniquement pendant que la vue est visible.
- Événements regroupés sur 500 ms, puis `skills:invalidated` est envoyé à la seule fenêtre concernée.
- Arrêt à la fermeture de la vue et à l'arrêt de l'application (étape `stop-skills-watchers`).

**Actions (D8).** Copier le chemin, copier l'invocation, révéler dans le Finder (`showItemInFolder` uniquement). Aucune ouverture, édition, suppression, installation ni copie entre agents.

**Autres.** États explicites (chargement, vide, erreur, tronqué, trop gros, binaire, périmé, illisible) ; en/fr ; thèmes sombre et clair.

## Sécurité : lecture seule stricte

**Fichiers ouverts.**
- Seuls `SKILL.md` et les `*.md` de commandes sont ouverts.
- Tout accès au système de fichiers passe par un seul module (`skills/fsread.ts`), que les tests espionnent.
- `scripts/`, `references/` et `assets/` sont comptés par simple listage de dossier.

**Lecture.**
- Fichier régulier exigé, ouverture `O_NOFOLLOW`.
- `fstat` comparé au `lstat` (dev, ino, taille, mtime), sinon `stale`.
- 64 Kio lus pour l'index ; 512 Kio au plus à la demande ; au-delà de 5 Mio, `too-large` sans lecture.
- Confinement revérifié avant chaque lecture et chaque Reveal.

**Liens symboliques.**
- Un dossier de skill lié (documenté) est suivi, et sa cible est affichée.
- Un `SKILL.md` qui est un lien n'est **jamais** ouvert.
- Boucles détectées ; avertissement quand la cible sort du dossier personnel.

**Frontmatter.** `yaml`, avec `maxAliasCount: 100`, `uniqueKeys` et le schéma core. Seuls `name` et `description` sont extraits ; `hooks`, `shell` et `allowed-tools` ne sont jamais interprétés.

**Markdown (D5, B2, B3).**
- `react-markdown` + `remark-gfm` ; `skipHtml` ; aucun plugin rehype ; liste blanche sans `img`, `script`, `style` ni `iframe`.
- Toutes les URL sont vidées : liens non cliquables avec « copier l'URL », images remplacées par `[image : …]`.
- Aucun `dangerouslySetInnerHTML`.

**IPC.**
- Requêtes strictes `{ projectId | null }`, `{ scanId, entryId: k<n> }` et `{ active, projectId }`. Aucun chemin ne vient du Renderer.
- Nouveau code d'erreur `OUTSIDE_SKILL_ROOT`.

**Journaux.** Uniquement des états, des compteurs et des durées. Un test vérifie qu'aucun chemin ni nom n'y apparaît.

## Tests

| Suite | Résultat |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test` (Vitest) | 142 fichiers, **1816/1816** |
| dont moteur (`packages/agents/test/skills-*`) | 63 : frontmatter 20, noms 10, analyse 10, intégration 23 |
| dont Main/IPC | `skills-service` 30, `ipc/skills` 26, plus error-mapping et test-hooks |
| dont Renderer | store 17, filtres 10, affichage 10, configuration Markdown 6 |
| dont contrat | `skills-contract` 7 |
| `npm run build` | exit 0 |
| `npx playwright test` (suite complète) | **166/166** |
| `skills-explorer.spec.ts` + `changes-explorer` + `phase6-workspace` après les dernières retouches | 24/24 |
| `skills-explorer.spec.ts --repeat-each=3` | 15/15 |

**Ce que prouvent les tests de bout en bout**, sur l'application réelle avec des arborescences réelles (hook `TERMHUB_SKILLS_ROOTS_FAKE`, réservé aux builds non empaquetés) :
- Tous les types d'emplacements, avec leur source et leur compatibilité ; la remontée jusqu'à la racine du dépôt ; les priorités et les doublons.
- Les skills malformés ou non conformes ; les états des emplacements ; la liste « non indexé ».
- Copie du chemin et de l'invocation ; Reveal via le hook factice.
- Index persisté entre deux lancements (nouveau, modifié, supprimé) ; un skill modifié pendant que la vue est ouverte est signalé sans actualisation manuelle.
- Markdown malveillant : aucun `script`, `img`, `iframe`, `style` ni `a[href]` ; aucune requête réseau ; aucune navigation ; `window.__pwned` non défini.
- Fichiers hostiles : `SKILL.md` lié vers un secret (le secret n'apparaît jamais), fichier verrouillé (chmod 000), 6 Mio, binaire, dossier lié hors du dossier personnel.
- **Non-modification** : l'arborescence complète des emplacements est identique octet pour octet après l'exploration. Aucun script ni hook n'est lancé (fichier marqueur absent).

## Écarts par rapport au plan, et décisions prises

1. **Remontée par projet** : elle s'arrête sous le dossier personnel. Sinon `~/.claude/skills` serait indexé deux fois, une fois en personnel et une fois en projet.
2. **`removed`** : une entrée n'est signalée « supprimée » que si son emplacement a été réellement lu (état trouvé ou absent). Un emplacement refusé ou tronqué ne produit pas de fausse suppression.
3. **`name-invalid-standard`** : émis seulement pour le format Codex / Agent Skills. Claude n'impose pas ce format.
4. **Scans en série** : un seul scan à la fois, toutes portées confondues, car l'index persisté est commun. Un rafraîchissement forcé ou une invalidation annule le scan en cours de la même portée.
5. **Moteur créé au premier usage** dans `startup.ts`. C'est sans effet pour l'utilisateur.
6. **Message `STALE_SCAN`** rendu générique (« La liste était périmée »), car il sert désormais à Changes et à Skills.
7. **Poids des dépendances** : l'écosystème unified (`react-markdown` + `remark-gfm`) ajoute environ 95 petits paquets, et non 40 comme estimé dans le plan. Tous sont sous licence MIT, sans script d'installation, et bundlés uniquement côté interface (bundle de 2,5 à 3,2 Mio, non minifié). `yaml` est déclaré dans `packages/agents` et dans `apps/desktop`, car le bundle Main garde ses dépendances externes.

## Limites connues

- Les emplacements et la remontée côté Codex reposent sur une lecture **paraphrasée** de la documentation ; `~/.codex/skills` reste expérimental.
- Le chemin entreprise de Claude sur macOS est déduit, pas documenté.
- Les skills de plugins, les skills imbriqués dans les sous-dossiers et `--add-dir` ne sont pas indexés.
- Les chemins affichés sont absolus et longs : ils sont tronqués avec une infobulle.

## Captures

`docs/assets/agent-intel-phase2/` :

1. rendu sombre ;
2. source ;
3. skill malformé ;
4. Codex expérimental ;
5. panneau Emplacements ;
6. thème clair, skill masqué ;
7. français.
