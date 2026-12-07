# Phase 8 — Restauration automatique

**Date :** 2026-12-06 · **Statut :** En validation (en attente de l'utilisateur)

## Décisions de l'utilisateur
1. **Panneau de reprise** après un redémarrage du Mac, ou plus généralement après la perte du serveur tmux.
2. **Une seule action groupée**, confirmée : « Relancer toutes en shell seul ». Elle ne relance jamais la commande personnalisée ni l'agent.
3. **Base illisible** : mise de côté explicite et confirmée, puis création d'une base neuve. Le fichier n'est jamais supprimé.

## Décisions du Tech Lead
- **Une violation de contrainte sur une ligne n'est pas une corruption du fichier.** `PRAGMA quick_check` signale aussi les lignes dont les valeurs violent le schéma (« CHECK constraint failed in … », « NULL value in … »). Ces rapports sont acceptés à l'ouverture : la ligne est masquée par la lecture ligne par ligne. Tout autre rapport (pages, index, b-tree) reste une corruption du fichier. Ce bug a été trouvé par le QA.
- **« Locate… » met à jour les dossiers de travail des sessions** du projet qui se trouvaient sous l'ancien dossier, dans la même transaction. Sinon ces sessions ne pouvaient jamais être relancées. Seules les métadonnées changent : aucune session tmux n'est touchée et rien n'est lancé. Les sessions qui travaillent hors du dossier du projet ne changent pas.
- **Au démarrage, la vue Workspace reste affichée quand un espace de travail est restauré** (onglets enregistrés ou dernière session active). Avant, l'application rouvrait la vue projet et cachait les terminaux restaurés jusqu'à un clic.

## Déjà en place (phases précédentes, réutilisé)
- Réconciliation idempotente au démarrage : `running`, `detached`, `process_exited`, `recovery_required`.
- Sessions tmux gérées sans enregistrement : listées comme « non liées », jamais supprimées, adoptables.
- Dialogue de relance explicite.
- Projet dont le dossier est introuvable, avec « Locate… ».
- Restauration des onglets et des dispositions, qui ne rattache que les sessions vivantes.
- Mode dégradé sans base de données.

## Livré

### Contrats figés avant le travail parallèle
- Variante d'erreur `DatabaseStatus` : champ `recoverable`.
- Canal `system:recover-database`, avec `RecoverDatabaseRequestSchema` (`{ confirm: true }` strict) et `RecoverDatabaseResult`.
- Code d'erreur `DATABASE_NOT_RECOVERABLE`.
- `SessionsListing.unreadableRecords` et `TermHubSession.startupUnreadable`.
- Test de contrat : `tests/unit/restore-contract.test.ts`.

### Base de données : corruption partielle
- **Chaque colonne est lue brute et validée champ par champ**, dans toutes les tables. Une ligne illisible est **masquée et comptée, jamais supprimée ni réécrite**. Aucune lecture ne lève d'exception, et les journaux ne contiennent que des identifiants et des nombres.
- **`sessions`** :
  - Une ligne invalide est masquée. Elle reste comptée dans les compteurs du projet, si bien que la suppression du projet demande toujours confirmation pour ces lignes.
  - Un `startup_config` illisible laisse la session visible avec `startupUnreadable`. Une relance lance alors un **shell simple**, même si elle demande la commande, et la valeur corrompue est conservée telle quelle.
- **`agent_sessions`** : un identifiant de conversation invalide est rapporté `null`. Il n'est jamais transmis à l'interface ni à une CLI, et une reprise est refusée par `AGENT_RESUME_UNSUPPORTED` sans rien créer. Main exige maintenant l'identifiant exact au format IPC, sans le nettoyer.
- `preferences`, `projects`, `session_events` : même traitement.
- **Une session tmux vivante dont la ligne est illisible** apparaît comme « non liée ». Elle n'est jamais tuée.

### Base illisible : récupération
- Une erreur est `recoverable` seulement quand le **contenu** est en cause (fichier non SQLite, intégrité, migration qui échoue sur les données) et que le chemin est un fichier ordinaire. Les permissions, un disque plein, un dossier à la place du fichier ou une migration absente ou défectueuse ne sont pas récupérables : rien n'est alors proposé.
- **Correction d'un comportement hérité de la Phase 2** : quand SQLite échouait à ouvrir en écriture une base corrompue, il supprimait son fichier `-wal` (son journal d'écritures, donc des données). La vérification d'intégrité se fait maintenant d'abord sur une connexion en lecture seule, et le `-wal` reste identique octet pour octet.
- **`system:recover-database`** :
  - vérification de l'émetteur et validation Zod, puis refus si la base n'est pas en erreur récupérable ;
  - `termhub.db`, et ses fichiers `-wal`, `-shm` et `-journal` s'ils existent, sont renommés en `termhub.db.corrupt-<horodatage>`, avec un suffixe `-1`, `-2`… si le nom est pris. Rien n'est jamais écrasé ni supprimé ;
  - si un renommage échoue, tout est remis en place ;
  - une base neuve est ensuite créée (migrations, mode 0600), puis la réconciliation est relancée ;
  - deux appels simultanés (double clic) reçoivent le même résultat. tmux n'est jamais touché.

### Interface
- **Panneau de reprise** (`recovery-panel`) :
  - Il s'ouvre automatiquement une fois par lancement si la réconciliation laisse des sessions interrompues, et seulement si tmux et la base sont disponibles. Il affiche le message : « These sessions were stopped when the tmux server ended (for example after a Mac restart). Their processes and in-memory state are gone; nothing has been restarted. »
  - Chaque session y apparaît avec son nom, son projet, son agent, sa commande, son dossier et sa dernière activité.
  - Actions par session :
    - **Restart…** ouvre le dialogue existant ;
    - **Resume conversation…** n'apparaît que si un identifiant valide est enregistré et que l'agent peut reprendre. Le dialogue s'ouvre avec la reprise présélectionnée et demande toujours une confirmation ;
    - **Delete metadata…** reste confirmé.
  - On peut le fermer, puis le rouvrir par le badge « N interrupted » de la barre d'état.
- **Relance groupée** :
  - Le plan est affiché avant confirmation : « New login shell » ou « Skipped: raison » pour chaque session.
  - Les relances se font une par une, avec `runStartupCommand: false` et `agentAction: 'none'`. Un dossier absent compte comme ignoré et une autre erreur comme échec ; aucune n'arrête les suivantes.
  - Un résultat détaillé s'affiche à la fin.
- **Base illisible** : un avis flottant, et la section Base de données des réglages, donnent le chemin et le message, et expliquent le mode dégradé. Le bouton de mise de côté n'apparaît que si la base est récupérable ; il passe par une confirmation, puis le chemin de la sauvegarde est affiché.
- **Avertissements** : « N session records could not be read and are hidden; they were not deleted ». Pour une commande de démarrage illisible, un avis apparaît dans le panneau de fin de session, dans le dialogue de relance et dans le panneau de reprise.

## Tests

| Suite | Résultat |
|---|---|
| `npm run typecheck` | 0 erreur |
| `npm test` | **758/758** (58 fichiers) |
| `npm run build` | OK |
| `npx playwright test tests/e2e/phase8-restore.spec.ts` | 10/10 |
| `npx playwright test` (suite complète) | **94/94**, 3 passes valides (10,5 min, 10,8 min, 10,8 min) ; aucun socket tmux restant |

**Tests unitaires et d'intégration** :
- corruption brute de chaque table : JSON invalide, valeur d'énumération invalide écrite avec `ignore_check_constraints`, types erronés ;
- **réouverture d'un fichier contenant une violation CHECK** : la base s'ouvre, la ligne est masquée et comptée, et la valeur n'est pas modifiée ;
- classification de `recoverable` ;
- récupération sur un vrai fichier illisible et sur une vraie base SQLite corrompue : octets conservés, `-wal` préservé, collision de noms, remise en place si un renommage échoue, double appel ;
- agent désinstallé ; identifiants enregistrés invalides (`../x`, 300 caractères, espaces autour, injection shell) ;
- `Locate…` : mise à jour des dossiers sous l'ancien chemin, sans toucher un dossier voisin (`proj-other`) ni un dossier extérieur.

**Tests e2e** (`tests/e2e/phase8-restore.spec.ts`, 10 tests, vrai tmux, socket et userData isolés). Des fichiers marqueurs et des agents factices prouvent qu'aucune commande ni aucun agent n'est relancé.
1. **Redémarrage simulé** (TermHub fermé, serveur tmux isolé tué, relance) :
   - le panneau liste exactement les 3 sessions interrompues ;
   - aucune session tmux n'est créée, la commande n'est pas relancée et l'agent n'est pas démarré ;
   - fermeture puis réouverture du panneau ;
   - relance, reprise (exécutée seulement après confirmation) et suppression, session par session.
2. **Relance groupée** sur 6 sessions : 4 shells simples dans leur dossier, et 2 ignorées (sous-dossier supprimé, projet déplacé). Après « Locate… », la session du projet déplacé est relancée explicitement, en shell simple dans le nouveau dossier.
3. **Cas mixte** : seules les sessions perdues sont listées. Les sessions vivantes, non liées et étrangères gardent leurs PID et ne sont jamais supprimées.
4. **Agent désinstallé** : la relance avec l'agent est refusée et rien n'est créé ; le shell seul fonctionne.
5. **Identifiant de conversation invalide** : il n'atteint jamais l'interface, la reprise est refusée et les lignes ne sont pas réécrites.
6. **Base partiellement corrompue** : l'avertissement indique 2, les lignes masquées restent intactes octet pour octet, et la commande illisible donne un shell simple.
7. **Statut invalide dans une ligne** : la base reste utilisable et la ligne est masquée. Ce test échouait avant la correction.
8. **Base illisible** :
   - mode dégradé, et le terminal reste utilisable ;
   - annuler ne change rien ;
   - confirmer produit une sauvegarde identique à l'original (et au `-wal`), puis refuse une seconde récupération ;
   - la base neuve fonctionne : la session est adoptée avec le même PID et l'état persiste après une relance.
9. **Test fondateur** : après avoir quitté puis relancé TermHub, les processus tournent toujours et sont rattachés avec leur sortie, sans panneau de reprise.
10. **Idempotence** sur 3 relances : mêmes sessions, aucun nouvel événement, rien n'est lancé.

Suites précédentes :
- La liste des API exposées inclut maintenant `system.recoverDatabase`.
- Un assistant de la Phase 7 ouvre maintenant explicitement la vue projet après une relance, puisque la vue Workspace y reste affichée.

**Passes écartées** : quatre passes lancées pendant la nuit ont duré de 56 minutes à 2,7 heures, avec des échecs par délai dépassé dans toutes les suites. Le journal d'alimentation (`pmset -g log`) montre des dizaines de mises en veille du Mac, fermé et sur batterie, ce que `caffeinate` n'empêche pas. Ces passes ne sont pas comptées. Les trois passes retenues ont été faites Mac éveillé.

## Critère d'acceptation

| Critère | Statut |
|---|---|
| L'utilisateur retrouve son espace de travail après fermeture de l'application | ✅ Test fondateur : processus vivants, rattachés avec leur sortie, onglets et dispositions restaurés, vue Workspace affichée. |
| … et dispose d'une procédure claire après redémarrage du Mac | ✅ Panneau de reprise au message honnête, actions par session et relance groupée confirmée, sans aucune relance automatique (vérifié par fichiers marqueurs et agents factices). |

## Limites / points ouverts
- **Préférences** : la table existe, mais aucune préférence n'est encore exposée. Le point 11.1 « Charger les préférences » se limite donc à une lecture robuste.
- **Précision de tmux à la seconde** : si le serveur tmux redémarre dans la même seconde que la dernière activité d'une session, celle-ci est classée « processus terminé » au lieu d'« interrompue ». Ce cas ne peut pas se produire lors d'un vrai redémarrage du Mac.
- **Session tmux non liée dont la ligne est illisible** : elle ne peut pas être adoptée (`SESSION_ALREADY_LINKED`), car sa ligne existe encore. Elle reste visible et vivante. Pour la libérer, il faudrait supprimer les métadonnées illisibles, ce qui demande une décision.
- **Auto-ouverture du panneau** : elle exige un listing réconcilié. Si tmux est indisponible au lancement, le panneau ne s'ouvre pas tout seul ; le badge apparaît dès qu'un listing réconcilié arrive.

## Correctifs après la revue cloud (branche `phase-8-review-fixes`)

La revue cloud a relevé 2 problèmes réels et 4 points mineurs ; tous sont corrigés.

1. **Lignes illisibles qui occupent encore une clé unique.** Une ligne illisible bloquait l'adoption de sa session tmux (`SESSION_ALREADY_LINKED`) ou l'ajout de son dossier (`PROJECT_PATH_EXISTS` pour un projet invisible). Décision de l'utilisateur : message clair et suppression confirmée.
   - Adopt, l'ajout de projet et « Locate… » renvoient maintenant `RECORD_UNREADABLE_CONFLICT`, avec un message explicite et un bouton « Review unreadable records… ». Quand la ligne est lisible, les codes habituels restent.
   - L'avertissement compte les sessions **et** les projets illisibles. Il ouvre une liste de ces lignes qui n'affiche que leurs identifiants (identifiant, nom tmux ou chemin), jamais le reste de leur contenu.
   - Chaque ligne peut être supprimée avec confirmation (`records:delete-unreadable`). La suppression n'a lieu que si la ligne est encore illisible à ce moment, dans une transaction. Elle ne tue jamais tmux et ne touche jamais au dossier. Un projet illisible encore référencé par des sessions est refusé.
2. **Rang d'affichage des projets.** Une ligne corrompue avec un rang de 1.5 bloquait toute création de projet et laissait une ligne fantôme. Le rang est maintenant calculé uniquement à partir des valeurs entières, et l'insertion et la relecture forment une seule transaction.
3. **« Locate… »** envoie `sessions:changed` quand des dossiers de session ont été mis à jour, ce qui rafraîchit l'interface.
4. **`quick_check`** ne tourne plus qu'une fois au démarrage : la vérification en lecture seule suffit.
5. La configuration de démarrage n'est plus validée qu'une fois par session.
6. `requireMapped` n'existe plus qu'en un exemplaire, dans `raw-rows.ts`.

Tests ajoutés :
- dépôts : détenteur de clé, liste, suppression conditionnelle avec cascade, rang de 1.5 suivi de deux créations, échec de relecture annulé ;
- services, avec du vrai tmux : adoption refusée puis acceptée après suppression, avec le même PID ;
- IPC : validation Zod et vérification de l'émetteur ; `quick_check` exécuté une seule fois ;
- e2e, scénario 6a : conflits clairs, annulation sans effet, suppression confirmée, session tmux intacte, dossier intact, puis ajout du dossier et adoption avec le même PID.

Résultats après les correctifs :
- `npm run typecheck` : 0 erreur ; `npm test` : **802/802** ; `npm run build` : OK ;
- e2e complète : 3 passes à 92/95, sans aucune mise en veille du Mac (10,9 min, 11,1 min, 10,9 min). Les 3 échecs, identiques à chaque passe, venaient des tests qui vérifient la liste exacte des API exposées : elle inclut maintenant `records`, et ces listes ont été mises à jour. Passe de confirmation : **95/95** (10,9 min). Aucun socket tmux restant.

**Limite :** une ligne dont l'identifiant lui-même n'est pas un texte ne peut pas être adressée par cet identifiant. Elle reste comptée, mais ne peut pas être supprimée depuis l'interface.
