# TermHub — Security rules

Status: Phase 4. This document describes what **is implemented** today.
Items marked **(future)** are rules that later phases must follow; they are
not implemented yet.

Code references are relative to `apps/desktop/src/main/` unless stated otherwise.

## 1. Process model

| Process | Trust | Capabilities |
|---|---|---|
| Main | trusted | Electron lifecycle, SQLite, tmux, file system |
| Preload | trusted, sandboxed | `contextBridge` + `ipcRenderer` only |
| Renderer | **untrusted** | React UI and xterm.js; no Node.js, no file system, no processes |

Every renderer input is treated as untrusted and validated in Main.

## 2. BrowserWindow settings (`window.ts`)

- `nodeIntegration: false`
- `contextIsolation: true`
- `sandbox: true`
- `webSecurity: true`, `allowRunningInsecureContent: false`
- `webviewTag: false`
- Preload: `out/preload/index.js` (single CommonJS bundle, no runtime dependencies).

## 3. Content Security Policy (`security/csp.ts`)

Production (`PRODUCTION_CSP`), set both by the `app://` protocol handler and
by a `session.webRequest.onHeadersReceived` hook (any upstream CSP is replaced):

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
font-src 'self' data:; img-src 'self' data:; connect-src 'self';
object-src 'none'; base-uri 'none'; frame-ancestors 'none';
form-action 'none'; frame-src 'none'; worker-src 'self'
```

(Phase 9 added the last three directives. The production bundle uses no
worker and no form submission: every `<form>` calls `preventDefault()`.)

Development only (unpackaged app with a loopback `ELECTRON_RENDERER_URL`):
adds `'unsafe-inline'` to `script-src` (Vite react-refresh preamble) and the
Vite HMR websocket origins to `connect-src`. The dev server URL is rejected
unless it is a loopback `http(s)` URL, and it is ignored in packaged builds.

## 4. `app://` protocol (`security/app-protocol.ts`)

The production renderer is served from `app://termhub/` instead of `file://`
(Electron security checklist #18).

- Scheme registered as privileged (`standard`, `secure`) **before** `app.ready`.
- Only `GET` (other methods: 405); only host `termhub` (else 404).
- Path traversal guard: the resolved path must stay inside `out/renderer`.
- Responses carry the production CSP and `X-Content-Type-Options: nosniff`.

## 5. IPC (`ipc/`)

- Channels are a closed list defined in `packages/shared/src/ipc.ts`
  (`InvokeChannel`, `SendChannel`, `EventChannel`). No generic channel.
- All handlers are registered through `ipc/ipc-helper.ts`
  (`handleInvoke` / `onSend`), which enforces for every message:
  1. **Sender check** (`security/sender.ts`): the sending `webContents` was
     created by us, the frame is the top-level frame (no iframes), and its URL
     has the renderer origin (`app://termhub` in production, the dev server
     origin in development). Failure → `FORBIDDEN_SENDER` (invoke) or the
     message is dropped (send). A throwing check counts as untrusted.
  2. **Structural bounds, then Zod `safeParse`** of the payload. Phase 9: an
     iterative (non-recursive) walk rejects payloads nested deeper than
     `MAX_IPC_PAYLOAD_DEPTH` (64) or holding more than `MAX_IPC_PAYLOAD_NODES`
     (20,000) values **before** Zod runs (Zod's recursion could overflow the
     stack on a hostile layout); validation runs inside a `try`, so even a
     throwing schema yields a `VALIDATION_ERROR` IpcResult (logged with the
     channel and error name only). Failure → `VALIDATION_ERROR` with a
     summary of the issues (paths + messages, never the input values). Every
     request object schema is `.strict()` (Phase 9): unknown keys are
     refused, not stripped.
  3. **Error mapping** (`ipc/error-mapping.ts`, single source of truth):
     known domain errors map to their `IpcErrorCode` with their message;
     anything else becomes `INTERNAL_ERROR` / `"Internal error"`. Stack traces
     and internal details never reach the renderer; unknown errors are logged
     in Main.
- Invoke results always use the `IpcResult` shape (`{ok, data} | {ok, error}`).
- A renderer can only drive the terminal clients it attached itself
  (ownership check by `webContents.id`): `write`, `resize`, `detach`, `ack`.
  Acks for unknown or foreign clients are silently ignored.
- `terminal:get-session-info` is an owner-agnostic **read** of a managed
  session (name validated by `TmuxSessionNameSchema`); errors map to
  `SESSION_NOT_FOUND` / `SESSION_NOT_MANAGED` / `TMUX_NOT_FOUND`.

## 6. Preload surface (`preload/index.ts`)

`window.termhub` exposes only typed functions: `system.getInfo`, the
`projects.*` and `workspace.*` request functions, and the `terminal.*`
methods/subscriptions of the shared `TermHubApi` (including `ack`,
`getSessionInfo` and `killSession` since Phase 3), and since Phase 4 the
`sessions.*` functions, `sessions.onChanged` (returns an unsubscribe
function), `workspace.selectSession` and `projects.pickDirectory(req?)`.
`terminal.createSession` / `terminal.listSessions` were removed. `ipcRenderer`,
`IpcRendererEvent`, Node or Electron objects are never exposed; subscriptions
return an unsubscribe function. Phase 5 adds `agents.list(req?)` and
`agents.openDocs(req)` (no URL parameter). Settings lot 2 adds the
`appearance.*` functions and `appearance.onChanged` (§14e); Settings lot 3
the `general.*` functions and `general.onChanged` (§14f;
`openLoginItemsSettings()` takes no argument); Settings lot 4 the
`uiAppearance.*` functions and `uiAppearance.onChanged` (§14g); Settings lot 5
the `workspacePreferences.*` functions and `workspacePreferences.onChanged`
(§14h). Channel names are redeclared locally and
type-checked against the shared contract (`satisfies`).

## 7. Permission and navigation lockdown (`security/hardening.ts`)

- All permission requests and checks are denied (camera, notifications,
  clipboard-read, …). Copy uses `execCommand('copy')`; paste uses the
  application Edit menu.
- `will-navigate` and `will-redirect` are blocked. `window.open` is denied;
  `<webview>` is blocked. Phase 9: a blocked navigation / `window.open` is
  only denied and logged **with its URL scheme only**; nothing is ever
  forwarded to `shell.openExternal` (the only external opening paths are the
  explicit `agents:open-docs` IPC, fixed https URLs chosen by Main, and
  `general:open-login-items-settings`, one fixed System Settings URL).
- Phase 9: the same hardening is applied to **every** webContents through a
  global `app.on('web-contents-created')` guard (idempotent), not only to
  the main window.
- Single-instance lock: a second launch focuses the existing window.

## 8. Process execution

- Processes are spawned with an **argv array and no shell**
  (`execFile`/`spawn` with explicit argument arrays). No command line is ever
  built by string concatenation from renderer input.
- A single-argument tmux command would be run by tmux through `sh -c`: the
  engine wraps it as `/usr/bin/env -- <cmd>` to prevent shell interpretation.
- `cwd` for new sessions must be an absolute, existing directory (checked in Main).
- Phase 4 startup commands are typed into the login shell with
  `send-keys -l` (§14b), never wrapped in a TermHub-built shell string, and
  never re-run automatically.
- Agent commands (Claude Code, Codex; Phase 5) are built by adapters as an
  absolute executable + argv (`CommandSpec`), rendered with
  `quoteCommandLine` (every token quoted) and typed once into the login shell
  (§14c).

## 9. tmux namespace

- TermHub uses a dedicated socket (`tmux -L termhub`) and the session prefix
  `termhub_` (`TmuxSessionNameSchema`: `^termhub_[A-Za-z0-9_-]{1,64}$`).
  The user's own tmux server and sessions are never listed or touched.
- `TERMHUB_TMUX_SOCKET` (tests) must match `^[A-Za-z0-9_-]{1,64}$`; an invalid
  value is a hard error (no silent fallback to the real socket).
- Detaching a client, closing the window or quitting the app **never** kills a
  tmux session or the tmux server. `kill-server` does not exist in the app
  code path; `kill-session` is only reachable through the explicit, confirmed
  `terminal:kill-session` command (§13).
- Sessions without the TermHub prefix are rejected (`SESSION_NOT_MANAGED`),
  by the IPC schema and again by the engine.
- **TermHub-owned tmux config**: at startup (after `ready`, before the engine
  is used) Main writes `buildTmuxConfig()` (`packages/terminal-engine`) to
  `<userData>/tmux.conf` (`services/tmux-config-file.ts`): mode **0600**,
  atomic (exclusive temp file in the same directory, fsync, `rename`), and
  only rewritten when the content changed. Every tmux invocation on the
  TermHub socket uses `-f <that file>`, and `ensureServer()` re-applies it to
  an already running server: the user's `~/.tmux.conf` (plugins, `run-shell`,
  hooks, key bindings) is **never** loaded on the TermHub socket. The tmux
  **prefix key is disabled**, so keystrokes typed in a TermHub terminal
  cannot trigger tmux commands (detach, kill-pane, command prompt, …); all
  session control goes through validated IPC. If the config cannot be
  written, the engine is not created (no fallback to the user's config);
  a missing tmux keeps the `TMUX_NOT_FOUND` behaviour.
- The user's own tmux server (default socket) is unaffected by this config.
- Startup reconciliation (Phase 4) never deletes nor kills any tmux session
  (see §14b).

## 10. Data at rest

- SQLite metadata store: `<userData>/termhub.db` (Electron `userData`
  directory). Created with mode **0600** (parent directory 0700); the mode is
  re-enforced on the file and its `-wal`/`-shm` side files at every startup.
- If the database cannot be opened or migrated, the file is **never** deleted,
  recreated or overwritten: the app starts in a degraded mode
  (`database.status = 'error'` with a user-safe message), terminal features
  keep working, and details are logged in Main only.
- Never stored in SQLite: terminal output, secrets, tokens, environment
  variables. **(future)** Secrets go to the macOS Keychain, never in clear text.
- Logs (Main stdout/stderr): never terminal data, keystrokes, environment
  variables or secrets. Validation failures are logged without input values.

## 11. Error handling (`lifecycle/process-errors.ts`)

- `uncaughtException` / `unhandledRejection` are logged (message + stack, Main
  only) and the app keeps running; every service guards its own resources.
- `render-process-gone`: the renderer's PTY clients are released (tmux
  sessions survive). `child-process-gone`: logged.

## 12. Lifecycle

- Startup order: error handlers → single-instance lock → config → privileged
  scheme → quit handlers → *ready* → CSP / permissions / `app://` handler →
  database → services → IPC → window.
- Shutdown (idempotent, each step time-bounded): detach PTY clients (3 s) →
  close the database → quit. SIGINT/SIGTERM go through the same
  `before-quit` path (see `lifecycle/shutdown.ts`).
- Settings lot 3: the "Quit TermHub" menu item (⌘Q) is a custom item (id
  `quit`), not the `quit` role. When `confirmBeforeQuit` is on it shows a
  native Quit / Cancel dialog (Cancel default; "Don't ask again") before
  calling `app.quit()`; nothing else asks (closing the window, Dock menu,
  system shutdown / logout, signals, `app.quit()` from code). The
  `before-quit` sequence is unchanged and never stops a tmux session.
- Native menu commands (Settings lot 5 follow-up): Main only sends
  `menu:command` with a value of the closed `MENU_COMMANDS` list, to the
  target window's webContents when `senderValidator.isTrustedContents`
  accepts it; the renderer ignores any other value (`isMenuCommand`). No
  command starts, stops or kills a session; Close Pane only detaches.

## 12b. Terminal output flow control (`services/flow-controller.ts`)

- Main counts the characters (`string.length`) of every `terminal:data`
  payload sent to a renderer, including the history prefill sent on attach.
  The renderer acknowledges processed output with `terminal:ack`
  (`AckRequestSchema`: client id + integer 1..64 Mi).
- ≥ **1,000,000** unacknowledged chars → the tmux control client is paused (Main
  stops reading its pipe; tmux buffers the backlog in server memory, nothing
  is dropped). A paused client resumes once below
  **250,000** (hysteresis). Acks are clamped at 0 (over-acking grants no
  credit) and ignored for unknown/foreign clients.
- Output is still coalesced by the data batcher (flush every 8 ms or at
  256 KiB) before crossing IPC.
- State is released on detach, exit and renderer loss; a paused client is
  resumed before detach so the tmux client can process it.
- A renderer that never acks only stalls its own clients; other sessions and
  the tmux sessions themselves are unaffected.

## 13. Destructive actions

- Any destructive action (stop a process, delete metadata, remove a project)
  requires an explicit user confirmation. No project files are ever deleted
  automatically. No process is stopped implicitly.
- `projects:delete` (`services/project-service.ts`) requires `confirm: true`
  (literal, Phase 9) like every other destructive channel, and removes **metadata only**:
  it never deletes, moves or writes anything on disk and never kills a tmux
  session or process. Rules, checked inside one SQLite transaction:
  1. unknown project → `PROJECT_NOT_FOUND`;
  2. live sessions (`running` / `detached`) → `PROJECT_HAS_LIVE_SESSIONS`,
     **always** refused (even with confirmation): the user must stop them first;
  3. other session metadata and `confirmDeleteSessionMetadata !== true` →
     `PROJECT_HAS_SESSIONS` (message includes the count);
  4. otherwise `sessions.deleteByProject` then `projects.delete` in the same
     transaction (rolled back together on failure). The workspace selection
     is cleared by the FK (`ON DELETE SET NULL`).
  A unit test asserts that the folder and its files still exist afterwards.
- `terminal:kill-session` (Phase 3) is the explicit, destructive stop of a
  managed tmux session (its processes are killed):
  1. `KillSessionRequestSchema` requires `confirm: true` (literal); a missing
     or non-`true` value → `VALIDATION_ERROR`, nothing is killed. The renderer
     must only send it after a visible user confirmation.
  2. Only names matching `TmuxSessionNameSchema` are accepted, and the engine
     refuses any non-managed name (`SESSION_NOT_MANAGED`); unknown session →
     `SESSION_NOT_FOUND`.
  3. This app's clients attached to the session are **not** detached first:
     they exit naturally when tmux destroys the session and each owning
     renderer receives `terminal:exited { sessionAlive: false }` (their flow
     control is released before the kill so that a paused PTY observes its
     exit). `terminal:detached` is reserved for "session still alive".
  4. The action is logged in Main with the session name only.
  Covered by `ipc/terminal.test.ts` and `services/terminal-service.test.ts`.
- **(future)** Each new destructive channel must document its confirmation
  flow and be covered by tests.

## 14. File system access (projects)

- **Folder picker**: `projects:pick-directory` opens the native macOS
  `dialog.showOpenDialog` (`openDirectory`, `createDirectory`) as a sheet of
  the sender's own `BrowserWindow`. The renderer never gets file system
  access; it only receives the path the user picked, which is untrusted and
  re-validated by `projects:create` / `projects:relocate`.
- **Path validation** (`services/project-paths.ts`), for every create and
  relocate: the path must be absolute (also enforced by Zod), is canonicalized
  with `fs.promises.realpath` (symlinks resolved, on-disk letter case on
  case-insensitive APFS), must exist, be a directory, and be readable and
  traversable (`R_OK | X_OK`). The root folder `/` is refused (also through a
  symlink). Failures → `PROJECT_PATH_INVALID` with a fixed, user-safe reason
  (the path is not echoed). The canonical path is stored, so one physical
  folder maps to at most one project (`PROJECT_PATH_EXISTS`, including the
  `UNIQUE(path)` race).
- **Availability** (`projects:list`): each folder is checked with `stat` +
  `access` (read-only), in parallel, each bounded by 1.5 s so that a slow or
  unmounted network volume cannot block the list → `available` | `missing` |
  `inaccessible`. Checks never modify or remove anything; an unavailable
  project stays registered until the user relocates or removes it.
- Main only reads file system metadata for projects: it never lists, reads or
  writes the contents of project folders.
- **Database unavailable**: every `projects:*` / `workspace:*` channel returns
  `DATABASE_UNAVAILABLE` (user-safe message) when the store is not open;
  terminal channels are unaffected.

## 14b. Session manager (Phase 4)

Code: `services/session-service.ts`, `ipc/sessions.ts`, `ipc/terminal.ts`,
`lifecycle/startup.ts`.

- **Channels**: `sessions:list|create|rename|stop|restart|delete|adopt`,
  `workspace:select-session`, event `sessions:changed` (payload: session ids
  only). `terminal:create-session` and `terminal:list-sessions` were
  **removed** (handlers and preload): a session always belongs to a project.
  Every request is Zod-validated behind the sender check; errors map to
  `SESSION_RECORD_NOT_FOUND`, `SESSION_IS_LIVE`, `SESSION_ALREADY_LINKED`,
  `WORKING_DIRECTORY_INVALID` (fixed, user-safe messages; the raw repository
  errors `SessionTmuxNameConflictError` / `SessionProjectNotFoundError` map
  to `SESSION_ALREADY_LINKED` / `PROJECT_NOT_FOUND` with fixed messages, never
  their SQL details).
- **Identities**: TermHub id (uuid) and tmux name (`termhub_` + another
  `randomUUID()`, never derived from the id, new on every restart) are
  independent.
- **Startup command**: one command line (`StartupCommandSchema`: trimmed,
  1..4096 chars, **no control characters**: no newline, no escape) typed
  **once** into the user's login shell with `send-keys -l` (literal) followed
  by Enter, as if the user typed it. TermHub never builds a shell string
  around it and never interprets it; the user's own shell does, exactly as
  for typed input. Ctrl+C / end of command leaves the user in the shell.
- **Storage**: the command is stored **in plain text** in SQLite
  (`sessions.startup_config` = `{"version":1,"mode":"command","command":…}`,
  file mode 0600). The UI warns that it must not contain secrets. An
  unreadable value is treated as `{mode:'shell'}` (never runs anything) and
  logged with the session id only.
- **No automatic relaunch**: nothing is ever started at startup, after a Mac
  restart or on restore. `restart` is an explicit user action; it types the
  startup command again **only** when `runStartupCommand: true` (UI default:
  unchecked).
- **Destructive operations** require a confirmation (`confirm: true` literal
  in the schema): `sessions:stop` (kills the tmux session, keeps metadata),
  `sessions:delete` (metadata only, **refused while live** with
  `SESSION_IS_LIVE` after reconciling that record; never kills anything),
  `terminal:kill-session` (unlinked sessions; if the name is linked, the
  record is marked `process_exited`, event `stopped`).
- **Unlinked sessions** (managed prefix, no record) are listed for attach /
  adopt / confirmed stop and are **never deleted automatically**. Adopt never
  restarts the process. Non-prefixed tmux sessions are never listed or
  touched.
- **Reconciliation** (startup, after the DB and the tmux engine are ready,
  non-blocking and never fatal; and on every list): records vs tmux,
  idempotent (no write and no broadcast when nothing changed). Never kills,
  never relaunches. tmux unavailable → no status change (`reconciled:false`).
  All session operations and reconciliations run in one serialized queue.
- **Events and logs**: `session_events` payloads and Main logs contain ids,
  tmux names, statuses and booleans only: **never** commands, terminal output,
  environment values or secrets.
- **Working directory**: canonicalized like project folders (`realpath`,
  existing, readable + traversable directory) → otherwise
  `WORKING_DIRECTORY_INVALID`. Folder picker: `projects:pick-directory`
  accepts an optional `defaultPath`, used only if it is an existing directory.
- **Database unavailable**: `sessions:list` still answers
  (`databaseAvailable:false`, every managed tmux session unlinked); every
  other `sessions:*` → `DATABASE_UNAVAILABLE`; terminal attach and
  `terminal:kill-session` keep working.

## 14c. Agent manager (Phase 5)

Code: `packages/agents` (adapters, registry, quoting, login-shell
environment), `services/agent-service.ts`, `services/session-service.ts`,
`ipc/agents.ts`.

- **No install, no authentication**: TermHub only detects agents. It never
  installs, updates or logs in to Claude Code / Codex, and never touches
  their configuration or credentials. Missing/unsupported agents show an
  "Install guide" link only.
- **Login-shell PATH resolution**: Electron started from Finder has a minimal
  PATH. Main asks the user's login shell **once** (cached until an explicit
  refresh): `$SHELL` (validated against `/etc/shells`, fallback `/bin/zsh`)
  is spawned with argv `['-ilc', "<fixed printf of $PATH between markers>"]`.
  The command string is a constant: nothing is interpolated. stdin ignored,
  timeout 5 s; on failure: `process.env.PATH` + standard directories. Only
  absolute, existing directories are kept (deduplicated).
- **Detection**: the executable is the first `<dir>/<name>` that is a regular
  file (after `realpath`) and executable. Only `--version` / `--help` (and
  Codex `resume --help`) are run, with `execFile` (argv, no shell), timeout
  5 s, 1 MiB output cap. Their output is parsed for the version and
  capabilities and **never logged**. Detection never starts a conversation.
- **Agent command lines**: adapters return an absolute executable and
  TermHub-controlled arguments (flags, ids). The renderer never supplies an
  executable, a flag or a command string: it only picks an agent type and a
  launch mode (`AgentLaunchSchema`). A user-provided conversation id is
  validated by `ExternalSessionIdSchema` (`^[A-Za-z0-9][A-Za-z0-9._-]*$`,
  ≤ 128 chars: no leading dash, so it cannot be read as an option) and passed
  as a separate argument. `quoteCommandLine` single-quotes every token that
  is not plain `[A-Za-z0-9_@%+=:,./-]+` and rejects control characters/NUL,
  so the typed line is exactly one command and never contains a newline.
- **Typed once, never relaunched**: the line is typed with `send-keys -l`
  into the login shell once, by an explicit create / restart. When the agent
  exits the user is back in the shell. Startup reconciliation, Mac-restart
  recovery and workspace restore never start or resume an agent. A restart
  defaults to `agentAction: 'none'` (shell only).
- **Checked before anything is created**: availability (cached; one
  refresh if the cached status is not `available`) → `AGENT_UNAVAILABLE`;
  launch mode not in the installed CLI's capabilities, or "resume" without a
  recorded id → `AGENT_RESUME_UNSUPPORTED`. No tmux session or record is
  created; on restart the record is unchanged. Messages are fixed and
  user-safe (agent name + status; no path, CLI output or id). An agent
  failure never affects other sessions.
- **Conversation ids** (`agent_sessions.external_session_id`): Claude's is
  generated by Main with `randomUUID()` (distinct from the TermHub id and the
  tmux name) and passed as `--session-id`; otherwise only an id given by the
  user is recorded (never guessed). They are not secrets (shown in the UI,
  copyable) but are **never logged** and never put in session event payloads
  (`created` → `{agentType, startupMode, agentLaunch}`, `restarted` →
  `{agentAction}`). `agent_sessions.metadata` = `{version: 1, launch}` only:
  never prompts, output or tokens.
- **`agents:open-docs`**: the renderer sends an agent type only. Main opens
  the adapter's fixed documentation URL (shell: a fixed Apple URL) with
  `shell.openExternal`, and only if it parses as `https:` without
  credentials; otherwise `VALIDATION_ERROR` and nothing is opened.
- **Test-only hook `TERMHUB_AGENT_EXTRA_PATH`**: colon-separated absolute
  directories (validated: absolute, no control characters, existing) are
  **prepended** to the resolved PATH. Used by tests to inject fake `claude` /
  `codex` executables; it is not a user setting and must not be set in
  production. Tests that launch the real Claude set `CLAUDE_CONFIG_DIR` to a
  temp dir and never send a prompt.

## 14d. Git status (Phase 7, READ-ONLY)

- **Read-only by construction**: `@termhub/git` only ever runs
  `rev-parse --show-toplevel`, `config -z --get-regexp ^filter\.`, `status
  --porcelain=v2 --branch -z --untracked-files=normal --ignore-submodules=all`,
  `symbolic-ref --quiet --short refs/remotes/origin/HEAD` and `rev-parse
  --verify --quiet refs/heads/main|master`.
  Never commit, push, pull, fetch, checkout, switch, reset, stash or gc; no
  network access (ahead/behind come from local refs, "as of the last fetch").
- **No interference with the user's Git**: every call is prefixed with
  `--no-optional-locks -c core.fsmonitor=false -C <dir>` (no index refresh /
  `index.lock`; a repository's `core.fsmonitor` hook is never run). The
  environment drops every inherited `GIT_*` variable (`GIT_DIR`,
  `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_CONFIG_PARAMETERS`...), `EDITOR` and
  `VISUAL`, and sets `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`,
  `LC_ALL=C`, `GIT_PAGER=cat`, `PAGER=cat`, `GIT_EDITOR=:`,
  `GIT_ALLOW_PROTOCOL=` (empty) and `GIT_NO_LAZY_FETCH=1`; PATH/HOME are
  inherited (login-shell PATH) so the user's own config applies. Integration
  tests prove `.git` is byte-for-byte unchanged (mtime/size of every file,
  with a deliberately stale index), no `index.lock`, no `FETCH_HEAD`, and that a
  configured fsmonitor hook never runs.
- **No program from the repository's config (Phase 9, audit M1)**: a
  working copy received as a zip / tarball / shared folder carries its own
  `.git/config`, which TermHub must not trust. The status refresh is automatic
  (selecting a project, or `cd` in a TermHub shell, is enough) and periodic, so
  nothing Git would *execute* on the repository's behalf is allowed to run:
  - *Filter drivers* (`filter.<name>.clean|smudge|process`, selected by
    `.gitattributes`, `.git/info/attributes` or `core.attributesFile`; `status`
    re-hashes every stat-dirty tracked file through them, and since TermHub
    never refreshes the index it would do so on every refresh). Before
    `status`, `git config -z --get-regexp ^filter\.` lists every driver, all
    scopes and includes (reading config executes nothing — tested). `status`
    then gets, per driver name, `-c filter.<name>.clean= -c
    filter.<name>.smudge= -c filter.<name>.process= -c
    filter.<name>.required=false` (command-line config overrides every file;
    an empty command means "no filter"; `required=false` avoids a fatal
    "filter failed"). A name that `-c` cannot express exactly (contains `=` or
    a control character) or more than 64 drivers → fixed `error` state and
    `status` is not run (fail closed). Side effect: user-trusted global
    filters (e.g. git-lfs) are disabled too, so a stat-dirty LFS file may be
    reported as modified until the user's own git refreshes the index.
  - *Submodules*: `--ignore-submodules=all` (git does not descend into a
    submodule, whose own config could define filters). **Submodule changes
    are not reported** (the submodule entry itself is never shown as modified).
  - *Transports*: in a partial clone (promisor remote), `status` may lazily
    fetch a missing blob, i.e. run a repository-configured transport (`ext::`
    URL, `remote.<name>.uploadpack`, `core.sshCommand`). `GIT_ALLOW_PROTOCOL=`
    (empty allow-list, overrides every `protocol.*.allow`) refuses every
    transport, and `GIT_NO_LAZY_FETCH=1` (git 2.45+) disables lazy fetching;
    such a repository shows a fixed `error` state instead.
  - Not applicable to `status`: hooks (never run by `status`), `diff.*.textconv`
    / `diff.external` (diff only), pagers/editors (fixed env), credential
    helpers (no transport). `core.fsmonitor` is forced off (above).
  - Proof: `packages/git/test/status-untrusted-config.integration.test.ts`
    (isolated temp repos, `GIT_CONFIG_GLOBAL=/dev/null`,
    `GIT_CONFIG_NOSYSTEM=1`, empty HOME): clean filter (3 refreshes), required
    `process` filter, driver from an included file selected by
    `core.attributesFile` (dotted mixed-case name), unneutralizable `a=b` name,
    submodule filter, lazy fetch via `ext::` and via `uploadpack`. Each asserts
    a marker file is NOT created, then runs plain `git status` as a control
    that DOES create it. Each layer was removed in turn and the matching tests
    failed (marker created).
- **argv only, bounded**: `spawn` with an args array (`shell: false`), stdin
  ignored, own process group killed on timeout (10 s) or stdout overflow
  (8 MiB); at most `MAX_GIT_FILES` (500) files returned, counts complete.
- **No path from the renderer**: `git:status` accepts `{projectId} |
  {sessionId}` (+ `force`) only (strict Zod schema); Main resolves the project
  path or the session's recorded working directory from SQLite. Dedup per
  directory + 1.5 s cache unless `force`.
- **Logs / errors**: never a path, branch, file name or git output. Failures
  log `{state, durationMs}` only; user-facing reasons are fixed strings
  (stderr is used only to classify "not a repository" / "dubious ownership").
- **Locating git**: TERMHUB_GIT_PATH (tests) else the first `git` on the
  login-shell PATH, else `/usr/bin/git`. Apple's `/usr/bin/git` is a shim that
  shows the "install Command Line Tools" dialog when no developer tools are
  present: before ever running it, TermHub runs `/usr/bin/xcode-select -p` (a
  real binary, no dialog) and checks that `<developer dir>/usr/bin/git` is an
  executable file; otherwise the state is `unavailable` with an instruction to
  run `xcode-select --install` (TermHub never installs anything).
- **Test-only hook `TERMHUB_GIT_PATH`**: absolute path of the git executable
  (e.g. a slow wrapper). Not absolute / not an executable file → `unavailable`.
  Not a user setting; must not be set in production.

## 14e. Terminal appearance (Settings lot 2)

- **Channels** (all `handleInvoke`, sender check + strict Zod schema from
  `packages/shared/src/appearance.ts`): `appearance:get-state`,
  `appearance:set-global`, `appearance:set-behavior`, `appearance:set-project`,
  `appearance:set-session`, `appearance:save-theme`, `appearance:delete-theme`,
  `appearance:export-theme`. Event `appearance:changed` (full `AppearanceState`)
  is sent by Main to every window after each committed mutation. Preload:
  `window.termhub.appearance.*` (invoke wrappers + `onChanged`, which returns
  an unsubscribe function).
- **Preferences only**: `services/appearance-service.ts` never touches tmux, a
  process, a terminal buffer or an agent; the renderer applies the state to
  xterm options.
- **No executable content**: themes, appearance and behavior hold only hex
  colors, bounded numbers, enums and short names (theme id = lower-case slug,
  font = a name without quotes/commas/CSS). No path, command or environment
  variable can be stored. Imported theme files are parsed and validated in the
  renderer (`TerminalThemeSchema`, ≤ `MAX_THEME_FILE_BYTES`) and saved through
  `appearance:save-theme`, which validates again.
- **Storage**: global values in `preferences` (`terminal.appearance`,
  `terminal.behavior`, `terminal.customThemes`); project / session overrides
  in the nullable `appearance_overrides` column of the row itself (migration
  `0002_appearance_overrides`), so deleting the row deletes them. Reading is
  lenient: an invalid stored value falls back to the defaults (per field where
  possible) and an invalid custom theme / override is ignored; the warning
  names the key, field names or row id, never the stored value.
- **Integrity rules**: built-in themes are immutable (`THEME_BUILTIN`); a
  custom theme is replaced only with an explicit `replace: true`
  (`THEME_EXISTS`); at most `MAX_CUSTOM_THEMES` (`THEME_LIMIT`); deleting a
  custom theme requires an existing, different replacement and moves every
  reference (global, projects, sessions) in one SQLite transaction.
- **Export**: the renderer sends a theme id only; Main looks the theme up and
  writes it through the native save dialog (sheet on the calling window, JSON
  filter, default name `<id>.json`). The renderer never supplies a path and
  only gets the base file name back. A built-in theme can be exported while
  the database is unavailable; everything else returns `DATABASE_UNAVAILABLE`.

## 14f. General (Settings lot 3)

- **Channels** (all `handleInvoke`, sender check + strict Zod schema from
  `packages/shared/src/general.ts`): `general:get-state`,
  `general:set-preferences` (partial boolean patch, unknown keys refused),
  `general:set-launch-at-login` (`{ enabled }` only),
  `general:open-login-items-settings` (no payload). Event `general:changed`
  (full `GeneralState`) is sent by Main to every window after each successful
  mutation (including "Don't ask again" from the quit dialog).
- **Preferences** (`restoreWorkspace`, `confirmBeforeQuit`,
  `confirmSessionDeletion`) live in `preferences` under `general.preferences`.
  Reading is lenient (valid fields merged over the defaults, invalid ones
  logged by field name, never by value); without a database reads give the
  defaults and mutations return `DATABASE_UNAVAILABLE`.
  `confirmSessionDeletion=false` only skips the dialog for the metadata of an
  already stopped session: Main still refuses a live session
  (`SESSION_IS_LIVE`); stopping a process and deleting a project are always
  confirmed (§13).
- **Launch at login**: never stored; the macOS login item
  (`app.get/setLoginItemSettings({ type: 'mainAppService' })`, SMAppService)
  is read again on every `getState`. A development build (or another
  platform) reports `unsupported` and never registers anything (it would
  register the Electron binary): `LOGIN_ITEM_UNSUPPORTED`. A change refused by
  macOS — thrown, or not visible when the status is read back — is
  `LOGIN_ITEM_FAILED` with the system message only. `requires-approval` is
  reported so the UI can open System Settings > General > Login Items through
  the fixed URL `x-apple.systempreferences:com.apple.LoginItems-Settings.extension`
  (constant in `ipc/general.ts`; the renderer supplies no URL).
- **Test-only hook `TERMHUB_LOGIN_ITEM_FAKE`** (ignored when packaged, like
  every `TERMHUB_*` hook): replaces the login item with an in-memory fake
  (`not-registered` | `enabled` | `requires-approval` | `not-found` | `fail`)
  so tests never touch the real macOS login items.

## 14g. Application appearance (Settings lot 4)

- **Channels** (all `handleInvoke`, sender check + strict Zod schema from
  `packages/shared/src/ui-appearance.ts`): `ui-appearance:get-state` (no
  payload) and `ui-appearance:set` (`{ patch }`, partial, unknown keys
  refused; `accentColor` must match `^#[0-9a-fA-F]{6}$`, so no CSS text ever
  reaches the renderer's style variables). Event `ui-appearance:changed`
  (full `UiAppearanceState`) is sent by Main to every window after each
  change, and when macOS switches between light and dark while the theme is
  `system`.
- **Storage**: `preferences` under `ui.appearance`. Reading is lenient (valid
  fields merged over the defaults, invalid ones logged by field name, never
  by value); without a database reads give the defaults (dark, the historical
  look) and `set` returns `DATABASE_UNAVAILABLE`.
- **Native side**: Main sets the app's own `nativeTheme.themeSource`
  (native dialogs, menus, title bar) and every window's background
  (`#171719` dark, `#F7F7F8` light; also used when the window is created, so
  there is no flash before the first paint). TermHub never changes the macOS
  appearance. Nothing here touches tmux, a process, a terminal or the
  terminals' own theme (Settings lot 2).
- **Test-only hook `TERMHUB_SYSTEM_APPEARANCE_FAKE`** (`dark` | `light`,
  ignored when packaged): replaces the macOS appearance seen for `system`
  with an in-memory value; e2e tests simulate a macOS switch from the main
  process with `process.emit('termhub:test-system-appearance', 'light' | 'dark')`
  (the listener is installed only when the hook is honoured).

## 14h. Workspace & Sessions, Agents & CLI (Settings lot 5)

- **Channels** (all `handleInvoke`, sender check + strict Zod schema from
  `packages/shared/src/workspace-preferences.ts`): `workspace-preferences:get`
  (no payload) and `workspace-preferences:set` (`{ patch }`, partial, unknown
  keys refused; `openSessionIn` and `defaultAgent` are enums, `liveTabs` an
  integer 1–6 so the terminal client budget is never raised, `enabledAgents`
  accepts only `claude-code` / `codex` booleans — the shell can never be
  disabled). Event `workspace-preferences:changed` (full preferences) is sent
  by Main to every window after each successful `set`.
- **Storage**: `preferences` under `workspace.preferences`. Reading is lenient
  (valid fields merged over the defaults, `enabledAgents` per agent; invalid
  ones logged by field name, never by value); without a database reads give
  the defaults (today's behavior, every agent enabled) and `set` returns
  `DATABASE_UNAVAILABLE`.
- **Defense in depth**: `sessions:create` refuses an agent disabled in
  Settings with `AGENT_DISABLED` before any detection, tmux session or record
  is created, whatever the renderer shows. Only NEW sessions are gated:
  restart, resume, adopt, stop, delete and agent detection never consult the
  setting. TermHub never installs, uninstalls or authenticates an agent.
- No manual executable path nor free launch argument is accepted (postponed
  by decision); nothing here builds a command, touches tmux or a process.
  Lowering `liveTabs` only detaches terminal clients (renderer side); it
  never stops a tmux session.

## 14i. Interface language (Settings lot 6)

- **Channels** (all `handleInvoke`, sender check + strict Zod schema from
  `packages/shared/src/language.ts`): `language:get-state` (no payload) and
  `language:set` (`{ preference }` only, `system` | `en` | `fr`; region tags,
  other languages and extra keys refused). Event `language:changed` (full
  `LanguageState`) is sent by Main to every window after each successful
  `set`.
- **Storage**: `preferences` under `ui.language` (a bare string). An invalid
  stored value falls back to `system` and is logged by key, never by value;
  without a database reads give `system` and `set` returns
  `DATABASE_UNAVAILABLE`.
- **Resolution**: `system` follows `app.getPreferredSystemLanguages()`, read
  at each call (macOS emits no change event; a change is picked up at the
  next read). First supported language wins, English otherwise. TermHub never
  changes the macOS language nor the environment (`LANG`/`LC_*`) of tmux,
  shells or agents.
- **Scope**: TermHub's own texts only. Main localizes the native menu
  (rebuilt on each `set`; ids, roles, accelerators and handlers unchanged),
  the quit confirmation, the renderer-crash dialog, the folder picker, the
  theme export dialog and the startup error boxes (system language there: the
  database is not open yet). Terminal output, commands, CLI output, project /
  session / tmux names and paths are never translated. Error messages
  returned over IPC stay English in Main; the renderer localizes them by
  error code.
- **Test-only hook `TERMHUB_SYSTEM_LANGUAGES_FAKE`** (ignored when packaged):
  comma-separated BCP 47 tags replacing the macOS preferred languages;
  malformed tags are dropped (letters, digits, `-` / `_` only, at most 16).
  The e2e helper sets it to `en-US` (and Chromium's `--lang=en-US`) by
  default, so tests never depend on the machine's language.

## 15. Future hardening (not implemented)

- **(future)** Electron fuses (`runAsNode` off, `EnableNodeCliInspectArguments`
  off, ASAR integrity) and code signing / notarization (packaging phase).
- **(future)** Structured log file with rotation and redaction.

### Phase 5 addendum — Codex bundled with the ChatGPT app

The Codex CLI shipped inside `ChatGPT.app/Contents/Resources/codex-cli/bin/codex`
(entrypoint declared by the bundle's `codex-package.json`) is searched AFTER
the login-shell PATH, at two fixed locations (`/Applications` and
`~/Applications`). Nothing from the renderer influences this lookup. The test
hook `TERMHUB_AGENT_DISABLE_FALLBACK=1` disables it (tests only). End-to-end
tests launch the real Codex with an isolated `CODEX_HOME` and never send a
prompt.

## 16. Phase 9 hardening addendum (security audit follow-up)

Findings L1–L4, L6, L8, L9a and the Info items of the Phase 9 audit
(M1, Git filters, is documented in §14d by its own change).

- **Logs (L3)**: `describeError` (`logger.ts`) logs the error name, its
  `code` (e.g. `ENOENT`) and a **redacted** message: absolute / `~/` paths
  and `file:` URLs become `<path>`, a Node `execFile` "Command failed:
  <argv>" message becomes "Command failed", first line only, ≤ 200 chars.
  Uncaught errors log stack **frames** only (the first stack line repeats
  the raw message). `TmuxCommandError` never embeds Node's `error.message`
  (full argv): it uses tmux's first stderr line, else "exit code N" / "timed
  out or killed" / "could not be run". Engine errors no longer embed the cwd
  or the `display-message` output. Database logs name files by basename
  only (no userData path); the tmux config file too.
- **tmux / shell environment (L4)**: `buildTmuxEnv` (terminal-engine) drops
  variables internal to TermHub and to the tools that launched it:
  `TERMHUB_*`, `ELECTRON_*`, `npm_*` (incl. `npm_config_*`), `VITE_*`,
  `VSCODE_*`, `NODE_OPTIONS`, `NODE_ENV`, `INIT_CWD` (+ `TMUX`, `TMUX_PANE`
  as before). The user's own environment (`PATH`, `HOME`, `USER`, `SHELL`,
  `LANG`/`LC_*`, `TMPDIR`, `SSH_AUTH_SOCK`, own exports, …) is kept: the
  shells are the user's own. The tmux server keeps the environment of its
  first start until it dies.
- **Terminal clients per renderer (L8)**: at most
  `MAX_TERMINAL_CLIENTS_PER_RENDERER` (32) tmux control clients per
  webContents, attaches in flight included. The UI needs at most 4 (only the
  visible tab's panes are attached; hidden tabs are detached), plus transient
  ones while switching tabs. Beyond → `TOO_MANY_CLIENTS` (new `IpcErrorCode`),
  nothing is spawned; other windows and sessions are unaffected.
- **userData directory (L9a)**: after `ready`, the userData directory is
  `chmod 0700` when owned by the current user and group/other bits are set
  (only the old/new mode is logged).
- **Crash dumps (L9b, verified)**: no `crashReporter` is started. After a
  real renderer crash (`forcefullyCrashRenderer`), `app.getPath('crashDumps')`
  (`<userData>/Crashpad`) stays empty and no `.dmp` file exists anywhere under
  userData: terminal scrollback is never written to disk by a crash. Re-check
  on the packaged app (Phase 10).
- **tmux not found (Info)**: `TmuxNotFoundError` has a fixed message
  (`TMUX_NOT_FOUND_MESSAGE`); it no longer lists the PATH directories.
- **Test-only hook `TERMHUB_TMUX_PATH`** (ignored when `app.isPackaged`):
  absolute path of the tmux executable; not absolute / not an executable file
  → `TMUX_NOT_FOUND` (`resolveExplicitTmuxPath`, terminal-engine). Used by the
  "tmux unavailable" e2e test (the normal lookup always finds Homebrew's tmux
  first, so a PATH without tmux cannot simulate absence). Not a user setting.
  Listed with the other test hooks for the Phase 10 packaged-build review (L5).
- **Same-user tmux socket (Info, accepted)**: any process of the same macOS
  user can drive the TermHub tmux socket (`tmux -L termhub send-keys …`).
  This is inherent to tmux (per-user socket directory, mode 0700) and
  outside TermHub's threat model (same-user code already has full access).
- **Not changed in Phase 9 (Phase 10, packaging)**: L5 (test hooks other
  than `TERMHUB_TMUX_PATH` are still read in packaged builds), L7 (devtools
  in packaged builds), Electron fuses, signing. I3 (xterm OSC 8 link
  confirm dialog), I6 (`$SHELL` validation for tmux sessions) remain open.
- **Regression tests**: `security/{sender,app-protocol,hardening}.test.ts`,
  `ipc/ipc-helper.test.ts` (bounds, throwing schema), `logger.test.ts`,
  `services/terminal-service.test.ts` (client cap), `session-service.test.ts`
  (restart failure log), `terminal-engine/test/tmux-cli.test.ts` (env, error
  messages), `tests/unit/ipc-strict-contract.test.ts`, and the e2e
  `tests/e2e/phase9-security.spec.ts` (CSP header and inline-script refusal,
  app:// traversal, blocked navigation / window.open with `shell.openExternal`
  stubbed, foreign webContents → `FORBIDDEN_SENDER`, `projects:delete`
  without confirm, extra keys, deep payload, oversized write / out-of-bounds
  resize dropped, userData 0700, tmux unavailable).

## 17. Dependencies (Phase 9 review)

- `npm audit --omit=dev`: **0 vulnerabilities** in what ships with the app.
- Dev-only advisories, accepted with justification:
  - `tar` (high, via `@electron/rebuild` → `node-gyp`): only extracts the
    Electron headers tarball from the official mirror during
    `npm run rebuild:native`, never untrusted archives. `npm audit fix`
    proposes no non-breaking fix; revisit when `@electron/rebuild` updates.
  - `esbuild` 0.18 (moderate, via `drizzle-kit`): the advisory concerns
    esbuild's dev server, which `drizzle-kit` never starts. Track a
    `drizzle-kit` update.

## 18. Phase 10 packaging requirements (from the Phase 9 audit)

Electron fuses (`@electron/fuses`, flipped on the packaged app, then
re-signed):

| Fuse | Value |
|---|---|
| `RunAsNode` | false |
| `EnableNodeOptionsEnvironmentVariable` | false |
| `EnableNodeCliInspectArguments` | false |
| `EnableEmbeddedAsarIntegrityValidation` | true (requires ASAR) |
| `OnlyLoadAppFromAsar` | true |
| `EnableCookieEncryption` | true |
| `GrantFileProtocolExtraPrivileges` | false (the app uses `app://`) |
| `LoadBrowserProcessSpecificV8Snapshot` | false (default) |

Hardened runtime and signing: `hardenedRuntime: true`, Developer ID
signing and notarization; entitlements limited to
`com.apple.security.cs.allow-jit`. Never add
`allow-unsigned-executable-memory`, `disable-library-validation` or
`allow-dyld-environment-variables`. Also: `devTools: !app.isPackaged` (L7),
every `TERMHUB_*` test hook ignored when `app.isPackaged` (L5), and the
crash-dump check (L9b) on the packaged app. App icon:
`apps/desktop/build/icon.icns`.

### 18b. Phase 10 status (verified on the packaged app)

- **Fuses**: all eight values above, set by electron-builder's `electronFuses`
  before signing; verified with `npx @electron/fuses read` and in practice
  (`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS=--require`, `--inspect` all
  ineffective; a tampered `app.asar` aborts with an integrity failure).
  `npm run dist:verify` (`scripts/packaging/verify-app.mjs`) re-checks them.
- **Remote debugging**: no fuse covers `--remote-debugging-port` /
  `--remote-debugging-pipe`; the packaged app exits at startup when either
  switch is present (`lifecycle/startup.ts`).
- **L5 done**: `main/test-hooks.ts` reads every `TERMHUB_*` hook once at
  startup and returns none when packaged; agent detection drops `TERMHUB_*`
  from its env when packaged. `TERMHUB_TMUX_SOCKET` stays honoured (it only
  isolates; validated).
- **L7 done**: `webPreferences.devTools: !app.isPackaged`; the devtools and
  reload menu items exist only with a dev server URL.
- **L9b verified**: after a renderer crash of the packaged app, no
  `Crashpad` directory and no `.dmp` file under userData.
- **Signing — accepted exception (no Apple Developer account yet)**: the
  shared build is **ad-hoc** signed and therefore built **without hardened
  runtime**. Evidence: hardened runtime + ad-hoc signature fails at launch
  (`dyld: Library not loaded: @rpath/Electron Framework.framework … mapping
  process and mapped file (non-platform) have different Team IDs`); the only
  workaround, `disable-library-validation`, stays forbidden. Fuses, ASAR
  integrity, sandbox, CSP and IPC validation are unaffected. Setting
  `CSC_NAME`/`CSC_LINK` switches to Developer ID **with** hardened runtime
  (`allow-jit` only) and `forceCodeSigning`; `APPLE_KEYCHAIN_PROFILE` adds
  notarization (refused without an identity). No secret in the repo.
- **Open decision for Developer ID builds**: hardened runtime blocks Apple
  Events sent from TermHub shells (`osascript`) unless
  `com.apple.security.automation.apple-events` is added; decide when signing
  goes live.
- **Data separation**: the packaged app uses `~/Library/Application
  Support/TermHub` and tmux socket `termhub`; development builds use
  `@termhub/desktop` and socket `termhub-dev`. The one-time dev-data import
  only byte-copies the source (db, `-wal`, `-journal`; stable inode/size/mtime
  checked), never opens it in place, sets the previous own database aside
  (`.pre-import-<ts>`, never deleted) and rolls back on any failure. Work files
  of an interrupted import are removed at the next startup.
- **Dependencies**: `npm audit --omit=dev` → 0. electron-builder 26 adds
  build-time-only advisories (glob, minimatch, @electron/asar,
  electron-winstaller chain); none ships in the app (the staged app only
  contains `better-sqlite3`, `zod` and their production dependencies).

### 18c. Distribution: architectures, stable self-signed identity, Homebrew

- **Architectures**: one DMG per architecture (`arm64`, `x64`; not universal).
  `stage-app.mjs --arch` keeps only `better-sqlite3/prebuilds/darwin-<arch>.node`
  and the builder `files` filter excludes the others again; `verify-app.mjs`
  checks that it is the only native module (none inside `app.asar`) and that
  every Mach-O file of the bundle is of the target architecture only. Fuses
  and ASAR integrity are identical for both. The x64 build was run under
  Rosetta 2 with an isolated userData and tmux socket (database created,
  control-mode client attached, session kept after quit).
- **Stable self-signed signing** (`TERMHUB_SIGNING_IDENTITY`,
  `scripts/packaging/signing.mjs`): a self-signed certificate (EKU
  codeSigning only, not a CA, RSA 3072, 10 years) created once by
  `scripts/release/create-signing-identity.sh` in the maintainer's keychain;
  `codesign` may use the key (`-T /usr/bin/codesign`). **No trust setting** is
  added (codesign signs with an untrusted certificate; users' Macs never need
  it). Designated requirement of every build:
  `identifier "app.termhub.desktop" and certificate leaf = H"<sha1>"` (helpers:
  their own identifier, same certificate), instead of an ad-hoc `cdhash`.
  Verified: two builds with different contents have different CDHashes and
  the same requirement; one satisfies the other's requirement
  (`codesign --verify -R=…`), an ad-hoc build does not.
- **What it does not give**: no Team ID, so still **no hardened runtime**
  (same library-validation reason as §18b; `disable-library-validation`
  stays forbidden), no notarization, `spctl --assess` still rejects the app.
  The certificate proves continuity between TermHub releases, not identity:
  anyone can create a certificate with the same name, but not with the same
  key (the requirement pins the certificate hash). The private key must stay
  private and backed up offline; losing it means a new identity (one more
  round of macOS prompts for every user).
- **Explicit identity**: for ad-hoc and self-signed builds the identity is set
  explicitly through a custom `mac.sign` (electron-builder's own lookup only
  lists trusted identities and, for the ad-hoc qualifier `-`, would pick any
  trusted non-Apple identity whose name contains a hyphen). `--timestamp=none`
  (no Apple timestamp server for non-Developer-ID builds). Developer ID builds
  keep electron-builder's signing, hardened runtime and notarization.
- **Homebrew (7.0.19, verified with a local tap)**: casks from third-party
  taps require tap trust (Homebrew ≥ 6); installing the fully-qualified name
  trusts that cask only. Homebrew installs the unnotarized app **with**
  quarantine (`com.apple.quarantine` flags `0381`), so Gatekeeper blocks the
  first launch until the user approves it once. On `brew upgrade`, Homebrew
  carries the approval (flag `0x40`) to the new version only if the old app
  was approved/unquarantined **and** the new app satisfies the old designated
  requirement: verified with the stable identity (no warning, new app
  approved, launches); with ad-hoc builds it prints `termhub's signer changed
  so macOS may prompt at next launch` and the new app is unapproved.
- **No quarantine removal in the cask**: a `postflight` running
  `xattr -dr com.apple.quarantine` does execute on this Homebrew (verified) and
  removes every Gatekeeper check for TermHub. The cask deliberately does not
  do it: the one-time "Open Anyway" approval keeps Gatekeeper (and its
  malware scan) in the loop, and the stable identity makes it a one-time
  step. Users who want to skip it can run the documented `xattr` command
  themselves (INSTALL.md §3, method 2).
- **Zap** removes only TermHub's own files (userData, preferences, saved
  state) and only with `brew uninstall --zap`; Homebrew never stops tmux
  sessions. `uninstall quit:` quits TermHub before upgrade/uninstall, which
  detaches clients and keeps sessions (§12).
- **Releases**: `scripts/release/release.mjs` is a dry run by default; with
  `--publish` it refuses a dirty tree, an existing tag, an unpushed HEAD or a
  missing stable identity (unless `--allow-ad-hoc`), and creates the release
  with `gh` (arguments, no shell). No token or secret is stored in the
  repository.
