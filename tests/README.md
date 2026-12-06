# TermHub tests

## Commands

| Command | What it does |
| --- | --- |
| `npm test` | Vitest unit/integration tests (`packages/**/test`, `apps/desktop/src/**/*.test.ts`, `tests/unit`). |
| `npm run test:e2e` | `npm run build` (typecheck + electron-vite build) then `playwright test`. |
| `npx playwright test` | E2E only, against the existing `apps/desktop/out` build (rebuild first if sources changed). |
| `npx playwright show-trace test-results/<test>/trace.zip` | Inspect a failure trace. |

Requirements: macOS, tmux >= 3 (looked up in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, then `PATH`). node-pty 1.1 ships N-API prebuilds that work under both Node and Electron, so no rebuild is needed (`npm run rebuild:native` exists as a fallback).

## E2E: what is covered (`tests/e2e/phase0-terminal.spec.ts`)

Phase 0 acceptance criteria (IMPLEMENTATION_PLAN.md §3), all real: built Electron app, real node-pty, real tmux.

1. Window opens, React renders, status pill shows the tmux version.
2. Renderer security: no `require` / `module` / `Buffer` / `process.versions.node`; `window.termhub` exposes exactly the contract namespaces (`projects`, `system`, `terminal`, `workspace` since Phase 2) with the contract methods (`ack`, `getSessionInfo`, `killSession` added in Phase 3); invalid IPC input is rejected.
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
6. Renderer isolation re-asserted on both views: no `require` / `process` / `Buffer`; `window.termhub` keys are `projects`, `system`, `terminal`, `workspace` (Phase 2 contract).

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

## Isolation strategy

- Each spec run picks a unique tmux socket (`termhub_e2e_<pid>_<time>_<rand>`) and passes it to the app via `TERMHUB_TMUX_SOCKET`. The real `termhub` socket and the user's default tmux server are never touched (the helper refuses `termhub`/`default`).
- Test-side tmux checks go through `tests/helpers/tmux.ts`: `execFile` with argv (never a shell), always `-L <socket> -u`.
- `afterAll` kills background loops started by the tests, runs `kill-server` on the test socket only, and removes the test temp dir.
- Phase 2 removes its temp root (folders and user-data dirs) in `afterAll`; chmod'ed folders are restored first.
- Each run also uses a dedicated Electron `--user-data-dir` (temp dir), so the single-instance lock never conflicts with a running `npm run dev` or a real TermHub. Phase 0 shares one per-run dir across relaunches (`DEFAULT_USER_DATA_DIR`); Phase 1 passes a fresh dir per test under its temp root (removed in `afterAll`).
- `workers: 1`, `retries: 0` (flakiness must be visible, not retried away). On failure, main/renderer logs and tmux pane captures are attached to the report; traces are kept in `test-results/` (gitignored).
