# TermHub tests

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Vitest unit/integration tests (`packages/**/test`, `apps/desktop/src/**/*.test.ts`, `tests/unit`). |
| `npm run test:e2e` | `npm run build` (typecheck + electron-vite build) then `playwright test`. |
| `npx playwright test` | E2E only, against the existing `apps/desktop/out` build (rebuild first if sources changed). |
| `npx playwright show-trace test-results/<test>/trace.zip` | Inspect a failure trace. |

Requirements: macOS, tmux >= 3 (looked up in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, then `PATH`).

## E2E: what is covered (`tests/e2e/phase0-terminal.spec.ts`)

Phase 0 acceptance criteria (IMPLEMENTATION_PLAN.md §3), all real: built Electron app, real tmux control-mode clients, real tmux.

1. Window opens, React renders, status pill shows the tmux version.
2. Renderer security: no `require` / `module` / `Buffer` / `process.versions.node`; `window.termhub` exposes exactly the contract namespaces (`projects`, `sessions`, `system`, `terminal`, `workspace`) with the contract methods (`ack`, `getSessionInfo`, `killSession` added in Phase 3; `terminal.createSession` / `terminal.listSessions` removed and `sessions.*` + `workspace.selectSession` added in Phase 4); invalid IPC input is rejected.
3. Interactive terminal: `echo TERMHUB_$((40+2))` -> `TERMHUB_42` in xterm and in `tmux capture-pane`.
4. Detach without destruction: a background loop (pid file + growing tick file, child of the pane shell) survives detach; client count drops to 0; session stays listed; re-attach reuses the same shell and runs a new command.
5. Founding test: two sessions with running loops, full app quit, sessions + processes alive and no stale clients, relaunch, sessions listed at startup, re-attach shows old output and runs a new command.

## E2E: what is covered (`tests/e2e/phase1-foundations.spec.ts`)

Phase 1 acceptance criteria (IMPLEMENTATION_PLAN.md §4). Each test uses its own Electron user-data dir (`launchApp(socket, { userDataDir })`), hence its own `<userData>/termhub.db`.

1. App starts: `sidebar`, `status-bar`, `view-workspace` visible. Design sanity: body background `rgb(23, 23, 25)` (#171719), sidebar `rgb(32, 32, 36)` (#202024), UI font Inter, xterm rows in JetBrains Mono; `status-sessions-count` matches the tmux session count.
2. Navigation: `nav-settings` / `nav-workspace` toggle `view-settings` / `view-workspace`; Cmd+, (`Meta+Comma`) opens Settings while the terminal is focused and sends nothing to the pane (half-typed `echo START`, Cmd+, back, `END` -> output `STARTEND`, never `START,END`); the terminal client survives (same `data-client-id`, tmux client count stays 1, still interactive).
3. Database initialized: `status-db` `data-status="ready"`, `system.getInfo().database` ready with ≥ 1 migration; Settings show the db path (`<userData>/termhub.db`), migration count and app version; file (and live `-wal`/`-shm`) mode 0600; after quit, the file opened read-only with better-sqlite3 has the 7 tables + `__drizzle_migrations` (row count = reported count).
4. Migrations idempotent: relaunch with the same user-data dir keeps the same migration count/tag and schema; a `preferences` row inserted by the test between runs (app closed) is preserved.
5. Corrupted DB: garbage pre-seeded as `termhub.db` -> app starts, `status-db` = `error` with a user-safe message, terminal works (`echo CORRUPT_OK_42`), file bytes unchanged (SHA-256) after quit.
6. Renderer isolation re-asserted on both views: no `require` / `process` / `Buffer`; `window.termhub` keys are `projects`, `sessions`, `system`, `terminal`, `workspace` (Phase 4 contract).

Phase 4 adaptation of test 5: with the database unavailable, `new-session-btn` is disabled and `sessions.create` returns `DATABASE_UNAVAILABLE`; a `termhub_*` session created with the tmux CLI is listed as unlinked (`databaseAvailable: false`) and is attached from `unlinked-session-item` to prove the terminal still works.

better-sqlite3 is loaded from the root `node_modules` in the Playwright (Node) process; DB files are only opened after the app has fully exited (or created by the test before launch).

## E2E: what is covered (`tests/e2e/phase2-projects.spec.ts`)

Phase 2 (Project Manager) acceptance criteria (IMPLEMENTATION_PLAN.md §5). Each test has its own user-data dir; project folders live under a per-run temp root (`makeTmpRoot`, both the raw `/var/...` and the realpath'd `/private/var/...` spellings are used so canonicalization is observable). Helpers: `tests/helpers/projects.ts`.

The **only stub** is the native folder picker: `dialog.showOpenDialog` is replaced in the Main process per test (`stubPicker(app, folder)` / `stubPickerCanceled(app)`), because Playwright cannot drive macOS native dialogs. Everything else (IPC, Main validation, SQLite, file system, tmux) is real.

1. Create via UI: picker -> dialog prefilled with the folder name -> color + icon -> submit; item data attributes; `projects.list()` returns the canonical path; three projects in creation order. Cmd+Shift+N opens the flow with the terminal focused and nothing reaches the pane (half-typed `echo NP_A`, shortcut, `B` + Enter sent via tmux -> `NP_AB`, never `NP_AN...`).
2. Canceled picker: no dialog, no project (button and shortcut).
3. Invalid paths via `window.termhub.projects.create`: relative/empty -> `VALIDATION_ERROR`, nonexistent / file / `/` -> `PROJECT_PATH_INVALID`, color/icon outside the allowlists -> `VALIDATION_ERROR`; duplicates (same path, `/var` spelling, trailing slash, symlink, other letter case when the FS is case-insensitive) -> `PROJECT_PATH_EXISTS`; the UI shows `project-dialog-error`.
4. Edit (name, color, icon) through the item menu, blank name refused; favorite toggle -> `project-favorites-section`, `data-favorite`, favorites first; persisted across renderer reload and relaunch.
5. Search by name and by path, case-insensitive; Esc clears.
6/10. Project without sessions: `project-sessions-empty`; delete -> confirmation, no sessions checkbox, item gone, folder and files byte-identical, selection cleared, `PROJECT_NOT_FOUND` on second delete.
7. Folder renamed -> `missing` + `project-unavailable-banner`; relocate onto another project / nonexistent refused; **Locate folder…** (banner and item menu) -> available, path updated and persisted. `chmod 000` folder and folder replaced by a file -> `inaccessible`; creation on a `chmod 000` folder refused (permissions restored in `afterEach`/`afterAll`).
8. Several sessions (rows seeded with better-sqlite3 while the app is closed: `process_exited`/`error` = non-live, `running` = live): counts in `list()` and `project-sessions[data-count]`; metadata-only project needs the sessions checkbox (`PROJECT_HAS_SESSIONS` otherwise) and keeps its folder; a live session always blocks (`PROJECT_HAS_LIVE_SESSIONS`, even with `confirmDeleteSessionMetadata`); after quit the DB still has the live project's session rows.
9. Acceptance: four projects (names, colors, icons, two favorites) + a selected project; quit, relaunch with the same user-data dir -> identical `list()` (ids, names, paths, colors, icons, favorites, sort order, order), identical sidebar order, same selection and project view.
- Renderer surface: `projects` / `workspace` expose exactly the contract methods; bad ids rejected.

## E2E: what is covered (`tests/e2e/phase3-terminal-engine.spec.ts`)

Phase 3 (Terminal Engine) acceptance criteria (IMPLEMENTATION_PLAN.md §6, critical scenarios §6.5). Each test has its own user-data dir and starts from an empty tmux server on the test socket (`afterEach` kills that server and the background loops). Liveness of work inside tmux is proven by an identifiable background loop (pid file + growing tick file, child of the pane shell).

1. **Scenario A (detach)**: loop running, detach in the UI -> client count 0, session/shell/loop alive, ticks keep growing; re-attach (`reattach-btn`) -> same pane pid, previous output visible, loop alive, new command works.
2. **Scenario B (full quit)**: quit -> session, shell and loop alive, no clients and no `attach-session` process left; relaunch -> listed, re-attach, same shell, old output, new command works. **SIGTERM** to the main process -> app exits, session + loop survive, PTY clients gone, relaunch + re-attach works.
3. **Scenario C (multiple sessions)**: 3 sessions, a different command each (unique markers) + a loop each; 3 rounds of sidebar navigation (a command typed in each target, checked in its pane only), then 3 bursts of 10 rapid clicks. After every switch the xterm shows only its own markers, `list-clients` has exactly one client on the shown session; a concurrent sampler asserts never more than one client; no client/attach process after the final detach; all loops alive.
4. **tmux config**: `show-options -gv status` = `off`, `<userData>/tmux.conf` exists with mode 0600, client height = pane height = xterm rows, last pane line is not a status line. With `HOME=<tmp>` holding `~/.tmux.conf` and `~/.config/tmux/tmux.conf` (`status on`, `status-left USERCONF`) on a fresh socket: status still off, no `USERCONF`, terminal works.
5. **Prefix disabled**: `cat -v`, Ctrl+B then `X` -> `^BX` in the pane, client still attached.
6. **Native scrollback**: `seq 1 3000`, mouse-wheel to the top -> lines `1` and `10` in `.xterm-rows`, `terminal-scroll-bottom` brings back `3000` and hides; after detach + re-attach the early lines are still reachable (history prefill).
6b. **Lossless output** (requires the control-mode engine): `seq 1 3000` at once, then the search overlay in regex mode checks `^N$` = `1 of 1` for ~34 lines (fixed set incl. 1, 1509, 1917, 2500, 3000 + random), live and again after detach + re-attach.
7. **Search / clear**: Cmd+F with a half-typed command -> overlay focused, `2500` -> count ≥ 1, next/prev change and restore the count, Esc closes and focus returns (`SRCH_AB`, never `SRCH_Af`); close button; Cmd+K clears the local viewport and scrollback while the tmux pane keeps its content. A separate test asserts Esc also closes the overlay after a next/prev button click (focus on the button).
8. **Large output**: `yes TERMHUB_FLOOD | head -n 300000` -> `FLOOD_DONE_42` within 60 s; Settings/Workspace navigation during the flood < 5 s; main RSS sampled every 250 ms, growth < 500 MB (numbers recorded as test annotations / console).
9. **Explicit stop**: `killSession` without `confirm` / with `confirm:false` -> `VALIDATION_ERROR`; `stop-session-btn` -> dialog -> confirm -> session gone, loop dead, `terminal-ended[data-session-alive=false]`, the other session and its loop unaffected. A foreign `foreign_x` session on the test socket -> `VALIDATION_ERROR`, still alive, never listed.
10. **Shell exit**: `exit` -> `terminal-ended[data-session-alive=false]`, session gone after refresh, other session untouched.
11. **Session info**: during `sleep 30` in a temp dir: `session-info-command` shows `sleep`, `session-info-cwd` the dir, `session-info-pid` the tmux `pane_pid`; `getSessionInfo` returns the same; non-managed name -> `VALIDATION_ERROR`.
12. **No leaks**: 15 detach/attach cycles (button and sidebar alternately), one xterm instance and one client each time; after the final detach no client, no `tmux -L <socket> ... attach-session` process, no tmux child of the main process.

`launchApp(socket, { env })` (tests/helpers/app.ts) passes extra environment variables to the main process (used for the HOME override).

## Phase 4 adaptations of the earlier suites

Sessions always belong to a project (no unlinked "+" any more). `createSessionViaUi(launched, tmux, opts)` (`tests/helpers/sessions.ts`) makes sure a project is selected (given id, else the selected/first one, else one created through the UI with the stubbed picker in `<userData>/e2e-projects/e2e-project`), opens `new-session-dialog`, checks the project is preselected, optionally sets name / startup command / working directory (picker stub + `new-session-cwd-browse`), submits, and returns the TermHub id and tmux name (from `session-item[data-session-id][data-tmux-name]`, cross-checked with `sessions.list` and the tmux CLI). By default it waits until the new item is `aria-current="true"` with exactly one tmux client. Phase 0/1/3 wrap it to keep using tmux names.

- Sidebar locators use `data-tmux-name` / `aria-current="true"` (Phase 3 used `data-session-name` / `data-active`).
- Phase 3 stop and shell-exit: the record is kept and marked `process_exited` (was: item removed); a transient `terminal-ended[data-session-alive=false]` is accepted, but `session-ended-panel[data-status=process_exited]` must eventually appear. The foreign-session check uses `sessions.list` (`sessions` and `unlinked`).
- Phase 2 test 1 creates a host project for the terminal used by the Cmd+Shift+N check (expected list: host + the three projects). Test 8 uses a REAL live session (created through the UI, survives the quit, reconciled `detached`) instead of a seeded `running` row, which reconciliation would rightly mark non-live.

## E2E: what is covered (`tests/e2e/phase4-session-manager.spec.ts`)

Phase 4 (Session Manager) acceptance criteria (IMPLEMENTATION_PLAN.md §7). Each test: own user-data dir, empty tmux server on the test socket at start, `afterEach` kills only that server and the test's background loops. DB checks open `<userData>/termhub.db` read-only after the app has exited.

1. **Several sessions, shell + command mode**: agent picker (shell enabled, Claude Code / Codex disabled), default name = placeholder, default cwd = project folder; command `echo P4_CMD_$((6*7))` prints `P4_CMD_42` exactly once (re-checked after 1.5 s), the shell stays usable; command `sleep 300` + Ctrl+C returns to the same login shell. Distinct ids / tmux names / pane pids, tmux name not derived from the id, no cross-talk, only the shown session `running`, sidebar in creation order. DB: `startup_config` = `{version:1,mode:"command",command}` / `{version:1,mode:"shell"}`, one `created` event each, no command text in any event payload.
2. **Working directory**: subfolder via the picker -> `pane_current_path` and `pwd -P` match; reset button; a folder removed after picking -> `new-session-error[data-error-code=WORKING_DIRECTORY_INVALID]`; API: nonexistent / file -> `WORKING_DIRECTORY_INVALID`, relative -> `VALIDATION_ERROR`; nothing created.
3. **Rename** through the "⋯" menu and the context menu, blank refused, identities unchanged, persisted after quit + relaunch; events `created, renamed, renamed`.
4. **Cmd+N** with a half-typed command in the terminal: dialog with the selected project preselected, Esc, the line finishes as `CN_AB` (nothing typed), no session created; Cmd+N from another project creates the session there.
5. **Cmd+1..9 and clicks**: 3 sessions, 6 keyboard switches + 5 clicks + a rapid key sequence; after each switch only that session's markers are on screen, exactly one tmux client (on it), typed commands land only in its pane; Cmd+4 / Cmd+9 beyond the list change nothing.
6. **Detach / re-attach**: `session-status` and `sessions.list` go `running` -> `detached` -> `running`; switching detaches the previous one; `workspace.activeSessionId` follows and is persisted (nothing auto-attached on relaunch).
7. **Stop / exit / external kill**: stop via menu (cancel first, then confirm) -> tmux session, shell and loop dead, `process_exited`, `session-ended-panel` "The process exited." + `session-restart-btn`, menu shows restart not stop; shell `exit` -> `process_exited`; SIGKILL of a non-shown pane's shell -> `process_exited` via reconciliation, broadcast to the sidebar without reload; the other session and its loop untouched; events `stopped` / `exited`.
8. **Delete**: live -> `SESSION_IS_LIVE` + dialog confirm disabled with "Stop it first"; project delete -> `PROJECT_HAS_LIVE_SESSIONS`; after stop the UI delete works, second delete `SESSION_RECORD_NOT_FOUND`; still gone after relaunch; DB row and events gone (cascade).
9. **Full quit with live sessions**: tmux sessions + loop survive, no client; relaunch -> both `detached`, same tmux names and pane pids, startup command (marker file) not re-run, no unlinked; relaunch again -> identical statuses/names, no new event (idempotent); re-attach shows old output and runs a new command.
10. **Lost with the tmux server**: quit, kill the TEST socket's server, relaunch -> `recovery_required`, panel with the honest message, no tmux session created and the command not re-run; restart with the checkbox unchecked (default) -> new tmux name, same id, shell only; stop, restart with the checkbox -> command runs exactly once, another new name; restart of a live session -> `SESSION_IS_LIVE`; events `created, lost, restarted{ranStartupCommand:false}, stopped, restarted{true}`, no command text in payloads.
11. **Unlinked**: `termhub_<rand>` sessions created with the tmux CLI appear in `unlinked-sessions` (and `sessions.list().unlinked`); attach by click; adopt (project + name) -> `session-item` with the same pane pid, `workingDirectory` = pane path, `startup {mode:'shell'}`, event `adopted`, second adopt `SESSION_ALREADY_LINKED`; stop an unlinked one (confirm) -> gone, section hidden. A non-prefixed session on the test socket is never listed and still alive after quit.
12. **IPC validation**: stop/delete without `confirm:true`, commands with `\n` / `\r` / ESC / blank / > 4096 chars, `agentType: 'claude-code'`, bad uuids, non-managed adopt name -> `VALIDATION_ERROR`; unknown ids (rename/stop/delete/restart/`workspace.selectSession`) -> `SESSION_RECORD_NOT_FOUND` (`PROJECT_NOT_FOUND` for create); adopt of a linked name -> `SESSION_ALREADY_LINKED`; restart live -> `SESSION_IS_LIVE`; the refused calls create/kill/rename nothing.

## E2E: what is covered (`tests/e2e/phase5-agent-manager.spec.ts`)

Phase 5 (Agent Manager) acceptance criteria (IMPLEMENTATION_PLAN.md §8): a session can be created with Claude Code, Codex or a classic shell from the same dialog. Each test: own user-data dir, own **Claude config dir** (`CLAUDE_CONFIG_DIR=<tmp>` passed to every launch, plus `DISABLE_AUTOUPDATER`, `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`), empty tmux server on the test socket; `afterEach` kills only that server. Helpers: `tests/helpers/agents.ts`; `createSessionViaUi` accepts `agent`, `launch`, `externalId`; `dbAgentSessions()` reads `agent_sessions` read-only.

**Real vs fake.** Real Claude Code (the installed CLI) is only *launched*: its argv and cwd are read with `ps` / `lsof`, then it is quit with Ctrl+C. No prompt or message is ever sent (no network on the user's behalf, no tokens), and the test first proves that the session shells see the isolated `CLAUDE_CONFIG_DIR` before launching it. **Codex is not installed and is never installed**: a FAKE `codex` (and, for deterministic argv checks, a FAKE `claude`) is a POSIX sh script written to a per-test temp dir and injected with the test-only env `TERMHUB_AGENT_EXTRA_PATH=<dir>` (prepended by Main to the login-shell PATH). The fakes answer the detection probes (`--version`, `--help`, `resume --help`) with help texts listing the required options, and on a real launch append `ARGC/ARG/CWD` records to `<dir>/<name>.calls`, then `exec sleep 600` (or exit with a code set in `<dir>/<name>.behavior`). Tests using them say "FAKE" in their name. **A real Codex launch is not verified by this suite.**

1. **Detection**: `agents.list({refresh:true})`: real Claude `available` (path realpath = installed CLI, version = `claude --version`, all capabilities), real Codex `missing` (path null, https docs URL), shell `available`. Dialog: `new-session-agent-claude-code[data-agent-status=available]` enabled with the version, `new-session-agent-codex` `missing` + disabled + `agent-docs-codex`; Settings `agents-panel` rows (`agent-row[data-agent-type][data-agent-status]`, path, version, `agent-row-docs`). `agents.openDocs` with an invalid agent type / missing field / wrong type -> `VALIDATION_ERROR` (a valid call would open the browser and is not made); `agents.list({refresh:'yes'})` -> `VALIDATION_ERROR`. Relaunch with the FAKE codex -> `available`, path = the fake, capabilities from its help (`assignSessionId` false), `agents-refresh` keeps it; detection probes the fake but never launches it and creates no tmux session.
2. **Real Claude, new session**: env probe in a shell session (`$CLAUDE_CONFIG_DIR` = the test dir) first; then Claude through the UI: name `Claude N`, `externalSessionId` is a uuid distinct from the TermHub id and the tmux name, shown in `session-info-external-id`, `session-agent[data-agent-type=claude-code]`; the pane shell's child argv is exactly `<absolute claude path> --session-id <uuid>`, typed once, cwd (lsof) = working dir; status `running`. Ctrl+C twice -> same login shell, `echo P5_BACK_$((6*7))` -> `P5_BACK_42`, session still live. DB: one `agent_sessions` row (`claude-code`, the uuid); no uuid / command line in events.
3. **FAKE codex modes**: new -> argv `[]`; continue-last -> `resume --last`; resume by id (session-name style id, custom cwd) -> `resume <id>`; picker -> `resume`; each exactly once (re-checked after 1.5 s) with the right cwd; `externalSessionId` null except resume by id; DB rows `provider=codex`, `metadata.launch` = mode.
4. **FAKE claude modes** (the fake wins over the real CLI via the extra PATH): new -> `--session-id <uuid>` (= recorded id), continue-last -> `--continue`, resume -> `--resume <id>`, picker -> `--resume`.
5. **Validation**: ids `a b`, `$(x)`, `-x` never submit in the UI (submit disabled or dialog stays, nothing created); API: those + empty / 129 chars / `;` / quote -> `VALIDATION_ERROR` for both agents; missing `agentLaunch`, resume without id, bogus mode, agent + startup command, shell + `agentLaunch`, unknown agent type, bogus `agentAction` -> `VALIDATION_ERROR`; no tmux session, record or fake launch. Without the fake, Codex `missing` -> `AGENT_UNAVAILABLE` for every mode, button disabled, nothing created (DB empty after quit).
6. **Interrupted agents** (FAKE claude + codex; quit, kill the TEST tmux server, relaunch): both `recovery_required`, nothing auto-started (no tmux session, fake call counts unchanged), recorded id kept. Claude restart: default `restart-agent-none` -> shell only (no launch); `resume` -> `--resume <recorded uuid>`; `continue-last` -> `--continue`; `new` -> `--session-id <new uuid>` (recorded, shown). Codex without id: `restart-agent-resume` disabled, API `AGENT_RESUME_UNSUPPORTED` (nothing created, still `recovery_required`); `continue-last` -> `resume --last`; restart of a live agent session -> `SESSION_IS_LIVE`. Events `created, lost, restarted, stopped, ...` with payload `agentAction` = `none, resume, continue-last, new`, no ids.
7. **Shell smoke**: shell + startup command with the fakes on the PATH: `Shell N`, `externalSessionId` null, output exactly once, shell usable, no fake launched, no `agent_sessions` row.
8. **Error isolation**: FAKE codex exiting with code 3 -> its error is shown, the user is back in the shell (`echo P5_RC_$?` -> `P5_RC_3`), session `running`; a bystander shell session (same pane pid, background job alive) is still interactive; the next codex session launches normally.
9. **Database** (mixed shell / claude / codex, read-only after quit): `sessions.agent_type`, `agent_sessions` rows (own ids, provider, external id = `sessions.list().externalSessionId`, metadata free of output / argv), events only `created` and free of output, argv, ids and fake paths.

Phase 5 adaptations of earlier suites: `window.termhub` now also exposes `agents` (Phase 0/1/2 surface checks); Phase 4 test 1 accepts the machine's detection status for the Claude Code / Codex entries (enabled iff `available`); Phase 4 test 12 keeps `agentType:'claude-code'` without `agentLaunch` -> `VALIDATION_ERROR`.

## Isolation strategy

- Each spec run picks a unique tmux socket (`termhub_e2e_<pid>_<time>_<rand>`) and passes it to the app via `TERMHUB_TMUX_SOCKET`. The real `termhub` socket and the user's default tmux server are never touched (the helper refuses `termhub`/`default`).
- Test-side tmux checks go through `tests/helpers/tmux.ts`: `execFile` with argv (never a shell), always `-L <socket> -u`.
- `afterAll` kills background loops started by the tests, runs `kill-server` on the test socket only, and removes the test temp dir.
- Phase 2 removes its temp root (folders and user-data dirs) in `afterAll`; chmod'ed folders are restored first.
- Each run also uses a dedicated Electron `--user-data-dir` (temp dir), so the single-instance lock never conflicts with a running `npm run dev` or a real TermHub. Phase 0 shares one per-run dir across relaunches (`DEFAULT_USER_DATA_DIR`); Phase 1 passes a fresh dir per test under its temp root (removed in `afterAll`).
- Phase 5 passes a per-test `CLAUDE_CONFIG_DIR` to every launch (the user's `~/.claude` is never used) and keeps fake agents in per-test temp dirs injected with `TERMHUB_AGENT_EXTRA_PATH`.
- `workers: 1`, `retries: 0` (flakiness must be visible, not retried away). On failure, main/renderer logs and tmux pane captures are attached to the report; traces are kept in `test-results/` (gitignored).
