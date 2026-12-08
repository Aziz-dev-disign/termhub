#!/usr/bin/env node
// Launch smoke test of a packaged TermHub.app, fully isolated from the real
// installation: temporary userData (--user-data-dir) and a dedicated tmux
// socket (TERMHUB_TMUX_SOCKET=termhub-smoke-<pid>). Never touches the real
// `termhub` socket, the real userData or /Applications. No remote debugging
// (the packaged app refuses it): checks rely on the app's own Main logs.
//
// Usage: node scripts/packaging/smoke-app.mjs [--arch arm64|x64] [path/to/TermHub.app]
//   x64 on an Apple Silicon Mac runs under Rosetta 2 (`arch -x86_64`), and
//   the translation is checked on the running process.
//
// Steps:
//   1. first launch: database created, startup reconciliation done, quit;
//   2. a managed tmux session is created on the smoke socket, and the
//      workspace layout (in the smoke database) shows it in a pane;
//   3. second launch: the app attaches a control-mode client to it, quit;
//   4. the tmux session survived the quit; then the smoke socket server and
//      the temporary userData are removed.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBuildArch } from './stage-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const archIndex = args.indexOf('--arch');
const arch = parseBuildArch(archIndex === -1 ? 'arm64' : (args[archIndex + 1] ?? ''));
const explicitPath = args.filter((_, i) => archIndex === -1 || (i !== archIndex && i !== archIndex + 1))[0];
const app = resolve(explicitPath ?? join(ROOT, 'release', arch === 'arm64' ? 'mac-arm64' : 'mac', 'TermHub.app'));
const executable = join(app, 'Contents', 'MacOS', 'TermHub');
if (!existsSync(executable)) {
  console.error(`[smoke] not found: ${executable}`);
  process.exit(1);
}

const SOCKET = `termhub-smoke-${process.pid}`;
const SESSION = 'termhub_smoke_session';
const TMUX = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux'].find((p) => existsSync(p));
if (TMUX === undefined) {
  console.error('[smoke] tmux not found');
  process.exit(1);
}
const rosetta = arch === 'x64' && process.arch === 'arm64';
const userData = mkdtempSync(join(tmpdir(), 'termhub-smoke-'));
const dbFile = join(userData, 'termhub.db');

let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
function tmux(...tmuxArgs) {
  // -f /dev/null: never load the user's ~/.tmux.conf on the smoke socket.
  return execFileSync(TMUX, ['-L', SOCKET, '-f', '/dev/null', ...tmuxArgs], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
function tmuxHasSession() {
  try {
    tmux('has-session', '-t', `=${SESSION}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Launches the app, waits for `pattern` in its output, runs `whileRunning`,
 * then quits it with SIGTERM (Electron maps it to app.quit(): before-quit,
 * clients detached, tmux sessions kept).
 */
async function launch(label, pattern, whileRunning = async () => {}) {
  const cmd = rosetta ? '/usr/bin/arch' : executable;
  const cmdArgs = rosetta ? ['-x86_64', executable, `--user-data-dir=${userData}`] : [`--user-data-dir=${userData}`];
  const child = spawn(cmd, cmdArgs, { env: { ...process.env, TERMHUB_TMUX_SOCKET: SOCKET }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const exited = new Promise((resolveExit) => child.on('exit', (code, signal) => resolveExit({ code, signal })));
  const seen = await new Promise((resolveSeen) => {
    // The first launch of a new x64 build under Rosetta 2 includes the
    // ahead-of-time translation of Electron (observed: more than 90 s).
    const timer = setTimeout(() => resolveSeen(false), rosetta ? 300_000 : 90_000);
    const onData = (chunk) => {
      output += chunk.toString();
      if (pattern.test(output)) {
        clearTimeout(timer);
        resolveSeen(true);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', () => {
      clearTimeout(timer);
      resolveSeen(pattern.test(output));
    });
  });
  check(`${label}: ${pattern}`, seen);
  if (!seen) console.log(`--- ${label} output ---\n${output.trim()}\n---`);
  if (seen) await whileRunning(child.pid);
  child.kill('SIGTERM');
  const result = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 30_000))]);
  if (result === null) child.kill('SIGKILL');
  check(`${label}: clean exit after SIGTERM`, result !== null && result.code === 0, JSON.stringify(result));
  return output;
}

try {
  console.log(`[smoke] ${app} (${arch}${rosetta ? ', Rosetta 2' : ''}), socket ${SOCKET}, userData ${userData}`);

  // 1. First launch.
  const first = await launch('first launch', /startup reconciliation done/, async (pid) => {
    if (rosetta) {
      // A translated process maps the Rosetta runtime.
      const maps = execFileSync('/usr/sbin/lsof', ['-p', String(pid)], { encoding: 'utf8' });
      const line = maps.split('\n').find((l) => /oah|Rosetta/i.test(l));
      check('process runs under Rosetta 2', line !== undefined, line?.trim().split(/\s+/).pop() ?? '');
    }
  });
  check('database created', existsSync(dbFile) && /database ready/.test(first));
  check('no database error logged', !/database (error|unavailable)|SQLITE_/i.test(first));

  // 2. Managed tmux session + layout showing it.
  tmux('new-session', '-d', '-s', SESSION, '-x', '80', '-y', '24', '/bin/sh', '-c', 'echo smoke; exec sleep 600');
  check('tmux session created on the smoke socket', tmuxHasSession());
  const layout = {
    version: 1,
    tabs: [{ id: 'smoke-tab', activePaneId: 'smoke-pane', root: { type: 'pane', paneId: 'smoke-pane', target: { kind: 'unlinked', tmuxName: SESSION } } }],
    activeTabId: 'smoke-tab',
  };
  // Constant SQL; the layout is a fixed literal built above (no user input).
  execFileSync('/usr/bin/sqlite3', [
    dbFile,
    `INSERT INTO workspace_state (id, layout_config, updated_at) VALUES (1, '${JSON.stringify(layout)}', ${Date.now()}) ` +
      'ON CONFLICT(id) DO UPDATE SET layout_config = excluded.layout_config, updated_at = excluded.updated_at;',
  ]);

  // 3. Second launch: restored pane attaches to the live session.
  // Main logs metadata objects over several lines.
  const attachPattern = new RegExp(`client attached \\{[^}]*sessionName: '${SESSION}'`);
  await launch('second launch', attachPattern);

  // 4. Quitting never kills managed tmux sessions.
  check('tmux session still alive after quit', tmuxHasSession());
} finally {
  try {
    tmux('kill-server'); // the smoke socket only
  } catch {
    // no server left
  }
  // tmux may leave its socket file behind after kill-server.
  const socketDir = join(process.env.TMUX_TMPDIR || '/tmp', `tmux-${process.getuid?.() ?? ''}`);
  rmSync(join(socketDir, SOCKET), { force: true });
  rmSync(userData, { recursive: true, force: true });
}
console.log(failures === 0 ? '[smoke] all checks passed' : `[smoke] ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
