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
object-src 'none'; base-uri 'none'; frame-ancestors 'none'
```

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
  2. **Zod `safeParse`** of the payload. Failure → `VALIDATION_ERROR` with a
     summary of the issues (paths + messages, never the input values).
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
`agents.openDocs(req)` (no URL parameter). Channel names are redeclared locally and
type-checked against the shared contract (`satisfies`).

## 7. Permission and navigation lockdown (`security/hardening.ts`)

- All permission requests and checks are denied (camera, notifications,
  clipboard-read, …). Copy uses `execCommand('copy')`; paste uses the
  application Edit menu.
- `will-navigate` and `will-redirect` are blocked. `http(s)` links are opened
  in the user's browser via `shell.openExternal`; other schemes are dropped.
- `window.open` is denied (same external-link rule); `<webview>` is blocked.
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
- `projects:delete` (`services/project-service.ts`) removes **metadata only**:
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
  `rev-parse --show-toplevel`, `status --porcelain=v2 --branch -z
  --untracked-files=normal`, `symbolic-ref --quiet --short
  refs/remotes/origin/HEAD` and `rev-parse --verify --quiet refs/heads/main|master`.
  Never commit, push, pull, fetch, checkout, switch, reset, stash or gc; no
  network access (ahead/behind come from local refs, "as of the last fetch").
- **No interference with the user's Git**: every call is prefixed with
  `--no-optional-locks -c core.fsmonitor=false -C <dir>` (no index refresh /
  `index.lock`; a repository's `core.fsmonitor` hook is never run). The
  environment drops every inherited `GIT_*` variable (`GIT_DIR`,
  `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_CONFIG_PARAMETERS`...), `EDITOR` and
  `VISUAL`, and sets `GIT_TERMINAL_PROMPT=0`, `GIT_OPTIONAL_LOCKS=0`,
  `LC_ALL=C`, `GIT_PAGER=cat`, `PAGER=cat`, `GIT_EDITOR=:`; PATH/HOME are
  inherited (login-shell PATH) so the user's own config applies. Integration
  tests prove `.git` is byte-for-byte unchanged (mtime/size of every file,
  with a deliberately stale index), no `index.lock`, no `FETCH_HEAD`, and that a
  configured fsmonitor hook never runs. Residual: other repository-configured
  programs Git itself may run during `status` (e.g. clean/smudge filter
  drivers such as git-lfs) are not disabled: they are the user's own trusted
  configuration, run identically by `git status` in their shell.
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
