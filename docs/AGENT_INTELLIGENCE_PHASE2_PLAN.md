# Agent Intelligence — Phase 2 : Skills Explorer — plan technique

**Statut :** validé (B1–B10, 2026-12-12) et implémenté ; voir `docs/AGENT_INTELLIGENCE_PHASE2_REPORT.md`.
**Branche :** `agent-intel-phase2-skills`, créée depuis `main` @ `d4c19b7`.
**Références :** `TERMHUB_AGENT_INTELLIGENCE.md` §5, §9–§13 ; `AGENT_INTELLIGENCE_AUDIT.md` §6 ; décisions D3, D4, D5, D7, D8 et D9.

**Critère majeur :** l'exploration n'exécute, ne modifie, ne déplace et ne supprime aucun skill.

## 0. Décisions applicables et faits vérifiés

| Décision | Conséquence pour la Phase 2 |
|---|---|
| D3 | `~/.codex/skills` est indexé, marqué « détecté localement, non documenté (expérimental) » |
| D4 | Les skills de plugins Claude (`~/.claude/plugins/...`) ne sont pas indexés : leur emplacement d'installation n'est pas une interface documentée |
| D5 | Markdown rendu par une bibliothèque dédiée, sans HTML brut, sans ressource distante |
| D7 | Nouvelle entrée de navigation `Agents`. La Phase 2 n'y livre que la sous-vue Skills ; Activity et Commands viendront plus tard, sans onglets vides d'ici là |
| D8 | Aucune ouverture de fichier : copier le chemin, révéler dans le Finder |
| D9 | Métadonnées de l'index persistées, rafraîchies sur changement, sans le contenu intégral |

**Documentation relue le 2026-12-12.**

Claude Code (`code.claude.com/docs/en/skills`, texte cité mot pour mot) :

- **Emplacements** : Personnel `~/.claude/skills/<nom>/SKILL.md` ; Projet `.claude/skills/<nom>/SKILL.md` ; Entreprise `.claude/skills/` dans le répertoire des managed settings ; Imbriqué ; `--add-dir` ; Plugin ; compte claude.ai (`~/.claude/skills/synced/`).
- **Remontée** : les skills de projet sont lus « in the directory where you start it and in every parent directory up to the repository root ». Dans un worktree lié, la remontée s'arrête à la racine du worktree.
- **Ancien format** : `.claude/commands/*.md` fonctionne toujours. Un skill du même nom l'emporte. Un sous-dossier donne `/dir:nom`.
- **Frontmatter** : tous les champs sont optionnels. Il n'est lu que si `---` est la première ligne. En cas de YAML invalide, le skill se charge quand même, sans aucun champ.
- **Priorité** : Entreprise > Personnel > Projet. Les skills de plugins ont un namespace.
- **Liens symboliques** : un dossier de skill peut être un lien vers un dossier ailleurs sur le disque. Claude le charge une seule fois, même si plusieurs liens pointent vers la même cible.
- **Divers** : le nom `synced` est réservé ; les skills supprimés vont dans `~/.claude/skills/.trash/`.

Le chemin Entreprise sur macOS **n'est pas documenté**. Il se déduit de `/Library/Application Support/ClaudeCode/` (managed settings) : `/Library/Application Support/ClaudeCode/.claude/skills`. Il sera indexé avec le marquage « chemin déduit ».

Codex (`learn.chatgpt.com/docs/build-skills`). La partie sur la découverte n'a été lue que sous forme de **paraphrase**, donc elle est non vérifiée mot pour mot :

- Emplacements : `.agents/skills` du dossier courant jusqu'à la racine du dépôt ; `$HOME/.agents/skills` ; `/etc/codex/skills` ; skills système intégrés.
- Doublons : non fusionnés, les deux apparaissent.
- Liens symboliques : les dossiers liés sont suivis.

Standard Agent Skills (`agentskills.io/specification`) :

- `name` et `description` sont obligatoires.
- `name` : 1 à 64 caractères, `a-z`, `0-9` et `-` uniquement, sans tiret au début, à la fin ni doublé, et égal au nom du dossier.
- `description` : 1 à 1024 caractères.

**État local.**

- `~/.claude/skills` : 1 skill, plus `synced/` et `.trash/`.
- `~/.codex/skills/.system` : 6 skills.
- `~/.agents/skills`, `/etc/codex/skills` et `~/.claude/commands` : absents.
- `~/.codex/` contient aussi `auth.json` et des bases SQLite. Elles ne doivent **jamais** être lues.

## 1. Architecture et responsabilités

```
Renderer                                Preload                    Main                                packages/agents (Node pur)
AgentsView › SkillsView ─ skills-store ─► window.termhub.skills ─► ipc/skills.ts ─► SkillsService ──► skills/locations (par agent)
  liste + filtres + fiche + Markdown        list / read / reveal      (sender + Zod)    ├ registre des scans    skills/scan (énumération bornée)
  (react-markdown, rendu restreint)         + événement invalidated                    ├ index persisté (D9)   skills/frontmatter (YAML borné)
                                                                                        ├ surveillance fs       skills/read (lecture bornée)
                                                                                        └ showItemInFolder      skills/analyze (doublons, avertissements)
```

| Couche | Responsabilités | Interdits |
|---|---|---|
| `packages/agents/src/skills/` | Définir les emplacements par agent (un détecteur par agent et par format). Énumérer de façon bornée. Lire de façon bornée, avec détection d'un fichier remplacé. Parser le frontmatter. Calculer les empreintes, doublons, priorités et avertissements. Annulation par `AbortSignal`. Racines injectables (`home`, `etcRoot`, `managedRoot`) pour les tests. | Electron, journaux, écriture disque, exécution de processus, lecture hors des emplacements de skills |
| Main `SkillsService` | Scans globaux et par projet ; registre des scans (id opaques) ; cache ; partage d'un scan en cours ; annulation ; persistance de l'index dans `preferences` ; surveillance des emplacements ; Reveal | Accepter un chemin du Renderer ; `shell.openPath` ou `openExternal` ; journaliser contenus ou chemins |
| Preload | Namespace `skills: { list, read, reveal, onInvalidated }` | Aucune logique |
| Renderer | Vue Skills, store, filtres et recherche (purs), rendu Markdown restreint | Accès au système de fichiers, HTML brut, ressource distante |

Le module `skills/` dépend uniquement de `node:fs`, `node:path`, `node:crypto` et de l'analyseur YAML. Il ne réutilise pas les adaptateurs d'agent : un skill ne dépend pas de la présence du CLI. La présence du CLI est affichée en information (agent détecté ou non) grâce au `AgentRegistry` existant.

## 2. Emplacements indexés

| Agent | Format | Portée | Emplacement | Statut de la source |
|---|---|---|---|---|
| Claude Code | skill | entreprise | `/Library/Application Support/ClaudeCode/.claude/skills/*/SKILL.md` | déduit |
| Claude Code | skill | personnel | `~/.claude/skills/*/SKILL.md` (hors `synced`, `.trash`, dossiers cachés) | documenté |
| Claude Code | skill | claude.ai | `~/.claude/skills/synced/*/SKILL.md` | documenté |
| Claude Code | commande (ancien format) | personnel | `~/.claude/commands/**/*.md` (profondeur ≤ 3) | documenté |
| Claude Code | skill | projet | `<dossier>/.claude/skills/*/SKILL.md`, du dossier du projet jusqu'à la racine du dépôt | documenté |
| Claude Code | commande (ancien format) | projet | `<dossier>/.claude/commands/**/*.md`, même remontée | documenté |
| Codex | agent-skill | utilisateur | `~/.agents/skills/*/SKILL.md` | documenté (paraphrase) |
| Codex | agent-skill | admin | `/etc/codex/skills/*/SKILL.md` | documenté (paraphrase) |
| Codex | agent-skill | dépôt | `<dossier>/.agents/skills/*/SKILL.md`, même remontée | documenté (paraphrase) |
| Codex | agent-skill | système / utilisateur | `$CODEX_HOME/skills` ou `~/.codex/skills`, y compris `.system/` (portée système) | **détecté localement, expérimental** (D3) |

**Remontée par projet.**

- La racine du dépôt est donnée par `git rev-parse --show-toplevel`, avec le même client Git sécurisé qu'en Phase 1.
- Sans dépôt, seul le dossier du projet est lu.
- La remontée ne dépasse jamais la racine du dépôt, ni `$HOME`.

**Non indexés en V1**, avec mention explicite dans l'interface :

- skills de plugins (Claude, D4 ; Codex, emplacement non documenté) ;
- skills imbriqués dans les sous-dossiers d'un projet (chargés à l'usage par Claude ; balayer tout l'arbre est coûteux) ;
- dossiers `--add-dir` (dépendent du lancement) ;
- skills système intégrés au binaire Codex ;
- `.trash`.

**Liens symboliques.** Les deux agents documentent les dossiers de skill liés.

- Une entrée `<nom>` peut être un lien vers un dossier. La cible est résolue et affichée.
- Plusieurs liens vers une même cible sont fusionnés pour Claude (chargé une seule fois).
- `SKILL.md` lui-même doit être un fichier régulier (pas de lien, de FIFO ni de périphérique).
- Les boucles de liens sont détectées (`realpath` et ensemble des dossiers visités).
- Tout ce qui est lu reste confiné à la cible résolue du dossier de skill.

## 3. Contrats IPC et schémas Zod (à figer en T0)

```ts
// packages/shared/src/skills.ts
SkillsListRequestSchema   = z.object({ projectId: UuidSchema.nullable(), force: z.boolean().optional() }).strict();
SkillsEntryRequestSchema  = z.object({ scanId: z.uuid(), entryId: z.string().regex(/^k\d{1,5}$/) }).strict();
// skills:read et skills:reveal prennent SkillsEntryRequest. Aucun chemin ne vient du Renderer.

type SkillAgent  = 'claude-code' | 'codex';
type SkillFormat = 'claude-skill' | 'claude-command' | 'agent-skill';
type SkillScope  = 'enterprise' | 'user' | 'synced' | 'project' | 'admin' | 'system';
type SourceStatus = 'documented' | 'documented-paraphrase' | 'inferred' | 'detected-locally';
type Compatibility = 'confirmed' | 'unknown';   // 'confirmed' seulement pour l'agent de l'emplacement documenté
type SkillChange = 'new' | 'modified' | 'unchanged' | 'removed';   // par rapport à l'index persisté

interface SkillWarning { code: SkillWarningCode; detail?: string }   // codes fixes, textes côté i18n
interface SkillEntry {
  id: string; agent: SkillAgent; format: SkillFormat; scope: SkillScope; source: SourceStatus;
  compatibility: Compatibility;
  name: string | null;              // frontmatter, sinon nom du dossier ou du fichier (indiqué par nameOrigin)
  nameOrigin: 'frontmatter' | 'directory' | 'file';
  invocation: string | null;        // ex. "/deploy", "/frontend:component", "$deploy" (Codex), si déterminable
  description: string | null;       // ≤ 1024 caractères affichés
  path: string;                     // chemin affiché (lecture seule) ; jamais renvoyé par le Renderer
  symlinkTarget: string | null;
  modifiedAt: number; size: number;
  fields: string[];                 // clés de frontmatter présentes (aucune valeur exécutée)
  supportingFiles: { scripts: number; references: number; assets: number; other: number };
  duplicateOf: string[];            // ids des autres entrées de même nom effectif pour le même agent
  shadowedBy: string | null;        // id de l'entrée prioritaire (priorité Claude documentée)
  change: SkillChange;
  warnings: SkillWarning[];
  state: 'ok' | 'malformed' | 'unreadable' | 'too-large';
}
interface SkillLocation {
  agent: SkillAgent; format: SkillFormat; scope: SkillScope; source: SourceStatus; path: string;
  state: 'found' | 'absent' | 'denied' | 'error' | 'truncated'; count: number;
}
type SkillsListing =
  | { state: 'ready'; scanId: string; checkedAt: number; indexedBefore: number | null;
      entries: SkillEntry[]; removed: RemovedSkill[]; locations: SkillLocation[];
      notIndexed: NotIndexedNote[]; truncated: boolean; agents: { agent: SkillAgent; installed: boolean | null }[] }
  | { state: 'error'; message: string; checkedAt: number };

type SkillContent =
  | { kind: 'markdown'; body: string; frontmatter: string | null; truncated: boolean; checkedAt: number }
  | { kind: 'too-large'; size: number } | { kind: 'binary' } | { kind: 'stale' } | { kind: 'error'; message: string };
```

**Canaux.**

- `skills:list`, `skills:read` et `skills:reveal` (invoke) ; `skills:invalidated` (événement Main → Renderer, sans contenu).
- Nouveaux codes d'erreur : `STALE_SCAN`, `NOT_ON_DISK` et `OUTSIDE_REPOSITORY` (déjà ajoutés en Phase 1), plus `OUTSIDE_SKILL_ROOT`.
- Nouvelle commande de menu : `open-skills`.

## 4. Lecture sécurisée

**Énumération.**

- `opendir` et `lstat` par entrée, sans jamais lire autre chose que des `SKILL.md` ou des `*.md` de commandes.
- `scripts/`, `references/` et `assets/` sont **comptés, jamais lus**. Rien n'est exécuté, aucun bit `x` n'est utilisé.
- Plafonds : 2000 entrées au total, 500 par emplacement, profondeur 3 pour les commandes, 200 entrées listées par dossier de skill.
- Délai global de 10 s, et annulation.

**Lecture d'un fichier.**

- `realpath` du dossier de skill, puis vérification que le fichier reste confiné à la cible résolue.
- `lstat` : fichier régulier exigé.
- `open(O_RDONLY | O_NOFOLLOW | O_NONBLOCK)`, puis `fstat`, qui doit correspondre au `lstat` (dev, ino, size, mtime). Sinon le résultat est `stale`.
- Pour l'index, seuls les 64 Kio du début sont lus (frontmatter et empreinte du début). La lecture complète sur demande est plafonnée à 512 Kio, au-delà : `too-large`.
- Un octet NUL donne `binary`. L'UTF-8 invalide donne un avertissement.
- Gérés explicitement : BOM, fins de ligne CRLF, `EACCES` (`unreadable`), FIFO, socket, périphérique.

**Frontmatter.**

- Analyseur YAML `yaml` (eemeli, ISC, maintenu). `maxAliasCount: 100` le protège contre la « billion laughs ». Pas de types personnalisés, `uniqueKeys` activé.
- Le bloc entre les `---` est plafonné à 16 Kio.
- Seules des valeurs scalaires ou des listes de chaînes sont extraites pour l'affichage. Aucune n'est interprétée (`hooks`, `shell` et `allowed-tools` sont affichés comme données brutes).
- YAML invalide : `malformed`. Pour Claude, le skill se charge quand même, sans aucun champ (comportement documenté), et l'interface le dit.

**Empreinte.** `size:mtimeMs:sha256(64 premiers Kio)`, calculée sur le contenu réellement lu.

**Révéler.** `shell.showItemInFolder` sur le `SKILL.md` résolu par Main, revérifié au moment de l'action. Jamais `openPath`.

**Données sensibles.**

- Aucun fichier hors des motifs ci-dessus n'est ouvert, en particulier `~/.codex/auth.json`, `*.sqlite` et `config.toml`.
- Les journaux ne contiennent que des états, des compteurs et des durées.
- Le contenu d'un skill n'est jamais persisté (D9).

## 5. Index persisté, changements et surveillance (D9)

**Persistance, sans migration.**

- Clé `preferences` `skills.index.v1` : `{ version: 1, indexedAt, entries: [{ key, fingerprint, name, description(≤300) }] }`, plafonnée à 2000 entrées.
- `key` = `agent|format|realpath(SKILL.md)`.
- La table clé-valeur existante suffit et la donnée est reconstructible : pas de nouvelle table.

**Changements depuis la dernière indexation.**

- Comparaison de l'empreinte de chaque entrée avec l'index persisté : `new`, `modified` ou `unchanged`.
- Une entrée présente dans l'index mais introuvable est listée comme `removed`, à part.
- L'index est mis à jour après chaque scan réussi.

**Rafraîchissement sur changement.**

- Tant que la vue Skills est visible, Main surveille les racines d'emplacements existantes (`fs.watch` récursif, FSEvents sur macOS).
- Les événements sont regroupés sur 500 ms, puis l'événement `skills:invalidated` est émis et le Renderer relance la liste.
- La surveillance s'arrête quand la vue est masquée et à la fermeture (nettoyage des watchers).
- Un nouveau scan est aussi lancé au retour de focus sur la fenêtre, avec un cache de 3 s.
- Rien n'est surveillé hors de la vue.

**Jamais de donnée périmée présentée comme actuelle.**

- `checkedAt` est affiché.
- Une fiche dont l'empreinte a changé est marquée « Mise à jour… » et relue.
- Un échec garde les dernières données, avec un bandeau d'erreur et l'heure.

## 6. Doublons, priorités, avertissements

**Doublons.**

- Ils sont repérés par agent, sur le **nom effectif** (nom d'invocation).
- Claude :
  - la priorité documentée s'applique (Entreprise > Personnel > Projet ; skill > commande du même nom) ; l'entrée perdante est marquée « masquée par … » ;
  - un skill de projet à la racine et un skill de projet imbriqué se chargent tous les deux (documenté).
- Codex : « les deux apparaissent », donc un doublon sans masquage.
- Un contenu identique entre deux agents (même hash) est signalé comme « copie identique ». Ce n'est **pas** une compatibilité confirmée.

**Avertissements** (codes fixes) :

| Code | Signification |
|---|---|
| `frontmatter-missing` | Pas de frontmatter |
| `frontmatter-not-first-line` | Le frontmatter n'est pas en première ligne |
| `yaml-invalid` | YAML invalide |
| `name-missing`, `description-missing` | Champ obligatoire absent (Codex et standard) ; recommandé seulement chez Claude |
| `name-invalid-standard` | Nom non conforme au standard (format, longueur, différent du nom du dossier) : signalé pour Codex et le standard, informatif pour Claude |
| `name-forbidden-characters` | Caractères refusés par Claude (contrôle, bidi, `<` `>`, espaces doubles) |
| `reserved-folder-synced` | Dossier nommé `synced` hors de son emplacement réservé |
| `unknown-fields` | Champs inconnus (informatif) |
| `description-too-long` | Description trop longue |
| `skill-md-too-long` | `SKILL.md` de plus de 500 lignes (conseil documenté) |
| `invalid-utf8` | UTF-8 invalide |
| `symlink-outside-home` | Lien symbolique qui sort du dossier personnel |
| `experimental-location` | Emplacement expérimental (D3) |
| `inferred-location` | Emplacement déduit |

**Compatibilité.** Format reconnu, agent ciblé et compatibilité (`confirmed` ou `unknown`) sont affichés séparément. Un skill Claude n'est jamais présenté comme compatible Codex, ni l'inverse.

## 7. Rendu Markdown sécurisé (D5)

- `react-markdown` v10 (MIT, unified/micromark), plus `remark-gfm` pour les tableaux et listes de tâches. Le rendu produit des éléments React : **aucun `dangerouslySetInnerHTML`**.
- `skipHtml` : le HTML brut est retiré.
- `allowedElements` : liste blanche (titres, paragraphes, listes, code, `pre`, citations, tableaux, `em`, `strong`, `del`, `hr`, `br`, `a`).
- **Liens** : rendus en texte souligné, non cliquables, avec un bouton « copier l'URL ». Aucune navigation. La navigation est de toute façon bloquée par `hardening.ts`.
- **Images** : remplacées par `[image : texte alternatif]`, jamais chargées. La CSP `img-src 'self' data:` s'ajoute en défense.
- Blocs de code : texte pur, sans coloration qui exécuterait quoi que ce soit.
- Le texte du skill est une donnée : il n'est jamais interprété comme une instruction pour TermHub.
- Bascule « Rendu / Source » (source brute en `pre`, frontmatter compris).
- Le rendu se fait dans le Renderer (contenu ≤ 512 Kio), mémoïsé par empreinte.

## 8. Interface

- **Navigation** : entrée `Agents` dans la barre latérale, sous `Changes`. Sous-vue Skills, menu Affichage → Skills, palette, raccourci **⇧⌘A** (libre).
- **Portée** : sélecteur « Global + projet sélectionné » ou « Global uniquement ».
- **Liste** groupée par agent puis par portée. Chaque ligne montre : nom, invocation, badges (ancien format, expérimental, déduit, doublon, masqué, nouveau, modifié), avertissements.
- **Filtres** : agent, portée, état (ok, avertissement, erreur), changement (nouveau, modifié, supprimé), doublons. Recherche par jetons sur le nom, la description et le chemin.
- **Fiche** :
  - métadonnées (agent, format, portée, compatibilité, statut de la source, chemin et cible de lien, date, taille, champs présents, fichiers annexes comptés) ;
  - avertissements expliqués ;
  - Markdown rendu ou source ;
  - actions : copier le chemin, copier l'invocation, révéler dans le Finder.
- **Panneau « Emplacements »** : chaque emplacement avec son état (trouvé, absent, refusé, erreur, tronqué), son nombre de skills, son statut documenté, déduit ou expérimental, et la liste « non indexés en V1 ».
- **États explicites** : chargement, aucun skill, agent non installé (information seulement), permission refusée, liste tronquée, erreur.
- **Clavier** : comme dans Changes (↑/↓, j/k, Entrée, Échap, ⌘F).
- Langues en/fr, thèmes sombre et clair.

## 9. Tests

**Unitaires**

- Frontmatter : valide, absent, pas en première ligne, BOM, CRLF, YAML invalide, alias en masse (billion laughs), 16 Kio + 1, clés dupliquées, types inattendus.
- Règles de nom (Claude, standard) et nom d'invocation (sous-dossiers de commandes `dir:nom`).
- Doublons, priorités et masquage ; comparaison avec l'index persisté (nouveau, modifié, supprimé).
- Filtres, recherche, store (sélection conservée, fiche périmée).

**Intégration** (vraies arborescences temporaires, racines injectées)

- Agent présent ou absent, plusieurs emplacements, remontée jusqu'à la racine du dépôt (et pas au-delà), projet hors dépôt.
- Lien symbolique de dossier vers l'extérieur, liens multiples vers une même cible, boucle de liens, `SKILL.md` en lien, FIFO, socket.
- Fichier remplacé pendant la lecture (`stale`), permission refusée, 600 skills dans un emplacement (troncature), `SKILL.md` de 5 Mio, binaire.
- Persistance de l'index après redémarrage du service.

**Sécurité**

- **Non-exécution** : `scripts/` contient des exécutables qui écrivent un fichier marqueur ; un frontmatter `hooks` et `shell` pointe vers ce marqueur. Après scan et lecture : aucun marqueur.
- **Non-modification** : empreinte de chaque fichier et dossier des emplacements avant et après, identique. Aucun fichier créé dans les emplacements.
- **Confinement** : un lien qui pointe vers `~/.codex/auth.json` et un `SKILL.md` qui en est un lien ne sont jamais lus. Contrôle par instrumentation de `open` dans le test.
- **IPC** : clé `path`, chemin à la place d'un id, id de traversée → `VALIDATION_ERROR`. Un id d'un ancien scan → `STALE_SCAN`.

**E2E** (Playwright, `HOME` des skills injecté via un hook de test `TERMHUB_SKILLS_ROOTS_FAKE`, réservé aux builds non empaquetés)

- Liste, filtres, recherche, fiche, Markdown, source, copie, Reveal (enregistré par le hook factice existant).
- **Markdown malveillant** :
  - `<script>`, `<img onerror>`, `<iframe>` ;
  - lien `javascript:` ;
  - image distante : 0 requête réseau, contrôlé par interception des requêtes ;
  - texte « instructions » ;
  - balise `<style>` ;
  - 100 000 lignes.
- Skill modifié pendant que la vue est ouverte : badge « modifié » sans relance manuelle, grâce à la surveillance.
- Skill supprimé : section « supprimés depuis la dernière indexation ».
- Interface en français ; non-régression de la palette, de la navigation et du raccourci ⇧⌘C.

## 10. Découpage entre agents

| Étape | Responsable | Fichiers |
|---|---|---|
| T0 contrats | Tech Lead | `packages/shared/src/skills.ts`, `ipc.ts`, `result.ts`, `constants.ts`, menu et i18n du menu, `tests/unit/skills-contract.test.ts` |
| T1 moteur | Agent « Skills Engine » | `packages/agents/src/skills/**`, `packages/agents/test/skills*` (dépendance `yaml`) |
| T2 Main/IPC | Agent « Main/IPC » | `main/services/skills-service.ts`, `main/ipc/skills.ts`, `app-context`, `startup`, `test-hooks`, `preload` |
| T3 interface | Agent « Frontend » | `components/agents/**`, `stores/skills-store.ts`, `lib/skills-*.ts`, i18n, navigation, palette, raccourcis (dépendances `react-markdown`, `remark-gfm`) |
| T4 intégration | Tech Lead | e2e `skills-explorer.spec.ts`, vérification visuelle, rapport |

T1, T2 et T3 travaillent en parallèle sur des fichiers disjoints, une fois T0 figé. T2 s'appuie sur l'interface `SkillsEngine` définie en T0.

## 11. Arbitrages à valider

| # | Question | Proposition |
|---|---|---|
| B1 | Analyseur YAML | Ajouter `yaml` (protection contre les alias, maintenu) plutôt que `js-yaml` (seulement transitif aujourd'hui, sans limite d'alias) |
| B2 | Markdown | `react-markdown` + `remark-gfm`, avec la configuration restreinte du §7. Environ 40 paquets transitifs (écosystème unified), uniquement dans le Renderer |
| B3 | Liens dans le Markdown | Non cliquables, avec « copier l'URL » |
| B4 | Chemin Entreprise macOS déduit | L'indexer avec le marquage « chemin déduit » (lecture seule, absent sur cette machine) |
| B5 | Ancien format `.claude/commands` | L'inclure comme format « commande (ancien format) », car Claude le traite comme un skill |
| B6 | Skills imbriqués dans les sous-dossiers et `--add-dir` | Non indexés en V1, signalés dans « Emplacements » |
| B7 | Surveillance | `fs.watch` récursif uniquement pendant que la vue est visible, plus un nouveau scan au retour de focus |
| B8 | Portée | « Global + projet sélectionné » par défaut ; pas de vue multi-projets en V1 |
| B9 | Raccourci | ⇧⌘A pour Agents › Skills |
| B10 | Index persisté | Clé `preferences` `skills.index.v1`, sans migration ni nouvelle table |

## 12. Critères de validation de la Phase 2

1. Aucun fichier des emplacements n'est créé, modifié ou supprimé. Les empreintes sont identiques avant et après, et un test le prouve.
2. Aucun programme n'est lancé (`scripts/`, `hooks`, `shell`), et aucune requête réseau n'est faite (images, liens). Un test le prouve.
3. Aucun fichier hors des motifs de skills n'est ouvert, en particulier `auth.json` et les bases SQLite.
4. Aucun chemin ne vient du Renderer : les schémas stricts et les tests IPC le garantissent.
5. Le Markdown malveillant est neutralisé : pas de HTML, pas de script, pas de navigation, pas de ressource distante.
6. Chaque emplacement a un état explicite. La compatibilité est confirmée uniquement pour l'agent de l'emplacement documenté. Les emplacements expérimentaux ou déduits sont marqués.
7. Les changements depuis la dernière indexation sont visibles après un redémarrage, et le contenu intégral n'est jamais persisté.
8. Cas couverts : formats malformés, permissions refusées, fichiers remplacés pendant la lecture, liens symboliques, boucles, gros fichiers et troncature.
9. `typecheck`, `npm test`, `build` et la suite Playwright complète passent. Pas de régression de Changes, de la palette ni de la navigation.
