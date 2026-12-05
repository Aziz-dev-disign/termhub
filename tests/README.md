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
2. Renderer security: no `require` / `module` / `Buffer` / `process.versions.node`; `window.termhub` exposes only `system` and `terminal` with the contract methods; invalid IPC input is rejected.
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
6. Renderer isolation re-asserted on both views: no `require` / `process` / `Buffer`; `window.termhub` keys are `system`, `terminal`.

better-sqlite3 is loaded from the root `node_modules` in the Playwright (Node) process; DB files are only opened after the app has fully exited (or created by the test before launch).

## Isolation strategy

- Each spec run picks a unique tmux socket (`termhub_e2e_<pid>_<time>_<rand>`) and passes it to the app via `TERMHUB_TMUX_SOCKET`. The real `termhub` socket and the user's default tmux server are never touched (the helper refuses `termhub`/`default`).
- Test-side tmux checks go through `tests/helpers/tmux.ts`: `execFile` with argv (never a shell), always `-L <socket> -u`.
- `afterAll` kills background loops started by the tests, runs `kill-server` on the test socket only, and removes the test temp dir.
- Each run also uses a dedicated Electron `--user-data-dir` (temp dir), so the single-instance lock never conflicts with a running `npm run dev` or a real TermHub. Phase 0 shares one per-run dir across relaunches (`DEFAULT_USER_DATA_DIR`); Phase 1 passes a fresh dir per test under its temp root (removed in `afterAll`).
- `workers: 1`, `retries: 0` (flakiness must be visible, not retried away). On failure, main/renderer logs and tmux pane captures are attached to the report; traces are kept in `test-results/` (gitignored).
