# TermHub — Security rules

Status: Phase 1. This document describes what **is implemented** today.
Items marked **(future)** are rules that later phases must follow; they are
not implemented yet.

Code references are relative to `apps/desktop/src/main/` unless stated otherwise.

## 1. Process model

| Process | Trust | Capabilities |
|---|---|---|
| Main | trusted | Electron lifecycle, SQLite, tmux, node-pty, file system |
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
  (ownership check by `webContents.id`).

## 6. Preload surface (`preload/index.ts`)

`window.termhub` exposes only typed functions: `system.getInfo` and the
`terminal.*` methods/subscriptions of the shared `TermHubApi`. `ipcRenderer`,
`IpcRendererEvent`, Node or Electron objects are never exposed; subscriptions
return an unsubscribe function. Channel names are redeclared locally and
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
  (`execFile`/`node-pty` with explicit arguments). No command line is ever
  built by string concatenation from renderer input.
- A single-argument tmux command would be run by tmux through `sh -c`: the
  engine wraps it as `/usr/bin/env -- <cmd>` to prevent shell interpretation.
- `cwd` for new sessions must be an absolute, existing directory (checked in Main).
- **(future)** Agent commands (Claude Code, Codex) and custom commands are
  resolved by adapters with argv arrays; user-supplied commands are never
  re-run automatically after a restart.

## 9. tmux namespace

- TermHub uses a dedicated socket (`tmux -L termhub`) and the session prefix
  `termhub_` (`TmuxSessionNameSchema`: `^termhub_[A-Za-z0-9_-]{1,64}$`).
  The user's own tmux server and sessions are never listed or touched.
- `TERMHUB_TMUX_SOCKET` (tests) must match `^[A-Za-z0-9_-]{1,64}$`; an invalid
  value is a hard error (no silent fallback to the real socket).
- Detaching a client, closing the window or quitting the app **never** kills a
  tmux session or the tmux server. No `kill-session` / `kill-server` exists in
  the app code path.
- Sessions without the TermHub prefix are rejected (`SESSION_NOT_MANAGED`).
- **(future)** Startup reconciliation must never delete unknown tmux sessions.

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
  close the database → quit. Electron routes SIGINT/SIGTERM through the same
  `before-quit` path.

## 13. Destructive actions

- Any destructive action (stop a process, delete metadata, remove a project)
  requires an explicit user confirmation. No project files are ever deleted
  automatically. No process is stopped implicitly.
- Phase 1 exposes no destructive IPC channel. **(future)** Each destructive
  channel must document its confirmation flow and be covered by tests.

## 14. Future hardening (not implemented)

- **(future)** Electron fuses (`runAsNode` off, `EnableNodeCliInspectArguments`
  off, ASAR integrity) and code signing / notarization (packaging phase).
- **(future)** Dedicated tmux config (`-f`) instead of the user's `~/.tmux.conf`.
- **(future)** Structured log file with rotation and redaction.
