/**
 * Phase 5 (Agent Manager) E2E helpers.
 *
 * - FAKE agent executables (`codex`, optionally `claude`): small POSIX sh
 *   scripts written into a per-test temp dir and injected into the app with
 *   the test-only env `TERMHUB_AGENT_EXTRA_PATH=<dir>` (prepended to the
 *   resolved login-shell PATH by Main). They answer the detection probes
 *   (`--version`, `--help`, `resume --help`) with help texts that list the
 *   options TermHub requires, and on a real launch append their argv + cwd to
 *   `<dir>/<name>.calls`, then either `exec sleep 600` (default) or exit with
 *   an error code (behavior file). They never contact any service.
 * - Real-Claude helpers: locate the installed CLI, isolated env
 *   (`CLAUDE_CONFIG_DIR=<tmp>` + no auto-update / telemetry) so the user's
 *   ~/.claude is never touched, and process inspection via `ps` / `lsof`
 *   (argv, never a shell).
 */
import { execFile } from 'node:child_process';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import type { AgentInfo } from '../../packages/shared/src/ipc';
import { callApi } from './sessions';

const execFileAsync = promisify(execFile);

export type { AgentInfo };

export type FakeAgentName = 'codex' | 'claude';

/** Version string printed by the fake claude (distinct from any real release). */
export const FAKE_CLAUDE_VERSION = '2.1.999';
export const FAKE_CODEX_VERSION = '0.0.0-termhub-fake';

const CODEX_HELP = `Codex CLI (TermHub e2e FAKE)

Usage: codex [OPTIONS] [PROMPT]
       codex [OPTIONS] <COMMAND> [ARGS]

Commands:
  exec        Run Codex non-interactively
  resume      Resume a previous interactive session (picker by default; use --last to continue the most recent)
  help        Print this message or the help of the given subcommand(s)

Options:
  -C, --cd <DIR>  Tell the agent to use the specified directory as its working root
  -h, --help      Print help
  -V, --version   Print version
`;

const CODEX_RESUME_HELP = `Resume a previous interactive session (TermHub e2e FAKE)

Usage: codex resume [OPTIONS] [SESSION_ID] [PROMPT]

Arguments:
  [SESSION_ID]  Conversation/session id (UUID) or session name

Options:
      --last  Continue the most recent session without showing the picker
      --all   Show all sessions (disables cwd filtering)
  -h, --help  Print help
`;

const CLAUDE_HELP = `Usage: claude [options] [command] [prompt]

Claude Code (TermHub e2e FAKE)

Options:
  -c, --continue                 Continue the most recent conversation in the current directory
  -r, --resume [value]           Resume a conversation by session ID, or open interactive picker
  --session-id <uuid>            Use a specific session ID for the conversation (must be a valid UUID)
  -v, --version                  Output the version number
  -h, --help                     Display help for command
`;

function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function heredoc(tag: string, body: string): string {
  return `cat <<'${tag}'\n${body}${tag}\n`;
}

function fakeScript(name: FakeAgentName, dir: string): string {
  const d = shQuote(dir);
  const upper = name.toUpperCase();
  const probes =
    name === 'codex'
      ? `if [ "$1" = resume ]; then
${heredoc('TERMHUB_EOF', CODEX_RESUME_HELP)}  exit 0
fi
case " $* " in
  *" --version "*|*" -V "*) echo "codex-cli ${FAKE_CODEX_VERSION}"; exit 0;;
esac
${heredoc('TERMHUB_EOF', CODEX_HELP)}exit 0`
      : `case " $* " in
  *" --version "*|*" -v "*|*" -V "*) echo "${FAKE_CLAUDE_VERSION} (Claude Code)"; exit 0;;
esac
${heredoc('TERMHUB_EOF', CLAUDE_HELP)}exit 0`;
  return `#!/bin/sh
# FAKE ${name} executable for TermHub e2e tests. NOT the real CLI.
# Detection probes print a help/version text; a real launch records argv + cwd
# into ${name}.calls and then sleeps (or exits with an error, see ${name}.behavior).
D=${d}
is_probe=0
for a in "$@"; do
  case "$a" in --help|-h|--version|-V|-v) is_probe=1;; esac
done
if [ "$is_probe" = 1 ]; then
  printf '%s\\n' "$*" >> "$D/${name}.probes"
${probes}
fi
{
  printf 'BEGIN\\n'
  printf 'ARGC=%s\\n' "$#"
  for a in "$@"; do printf 'ARG=%s\\n' "$a"; done
  printf 'CWD=%s\\n' "$(pwd -P)"
  printf 'END\\n'
} >> "$D/${name}.calls"
B=$(cat "$D/${name}.behavior" 2>/dev/null || echo sleep)
case "$B" in
  exit:*)
    echo "FAKE_${upper}_ERROR rc=\${B#exit:}" >&2
    exit "\${B#exit:}"
    ;;
  *)
    echo "FAKE_${upper}_RUNNING"
    exec sleep 600
    ;;
esac
`;
}

export interface FakeInvocation {
  argv: string[];
  cwd: string;
}

export interface FakeAgents {
  /** Directory to pass as TERMHUB_AGENT_EXTRA_PATH (canonical, absolute). */
  dir: string;
  /** Absolute path of a fake executable. */
  executable(name: FakeAgentName): string;
  /** Real launches recorded by the fake (probes excluded). */
  calls(name: FakeAgentName): FakeInvocation[];
  /** Detection probes received (one line of argv each). */
  probes(name: FakeAgentName): string[];
  /** 'sleep' (default) or `exit:<code>` for the NEXT launches. */
  setBehavior(name: FakeAgentName, behavior: 'sleep' | `exit:${number}`): void;
}

/** Write fake agent executables into `<root>/<label>` (created). */
export function makeFakeAgents(root: string, names: FakeAgentName[], label = 'fake-agents'): FakeAgents {
  const dir = path.join(root, label);
  mkdirSync(dir, { recursive: true });
  const canonical = realpathSync(dir);
  for (const name of names) {
    const file = path.join(canonical, name);
    writeFileSync(file, fakeScript(name, canonical));
    chmodSync(file, 0o755);
  }
  const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  return {
    dir: canonical,
    executable: (name) => path.join(canonical, name),
    calls: (name) => parseCalls(read(path.join(canonical, `${name}.calls`))),
    probes: (name) => read(path.join(canonical, `${name}.probes`)).split('\n').filter(Boolean),
    setBehavior: (name, behavior) => writeFileSync(path.join(canonical, `${name}.behavior`), `${behavior}\n`),
  };
}

function parseCalls(text: string): FakeInvocation[] {
  const out: FakeInvocation[] = [];
  let cur: FakeInvocation | null = null;
  for (const line of text.split('\n')) {
    if (line === 'BEGIN') cur = { argv: [], cwd: '' };
    else if (line === 'END') {
      if (cur) out.push(cur);
      cur = null;
    } else if (cur && line.startsWith('ARG=')) cur.argv.push(line.slice(4));
    else if (cur && line.startsWith('CWD=')) cur.cwd = line.slice(4);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Real Claude
// ---------------------------------------------------------------------------

/** First executable `claude` in the test PATH + the usual install dirs, or null. */
export function findRealClaude(): string | null {
  const dirs = [
    ...(process.env.PATH ?? '').split(':'),
    path.join(os.homedir(), '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ].filter((d) => path.isAbsolute(d));
  for (const d of dirs) {
    const candidate = path.join(d, 'claude');
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

export async function claudeVersion(executable: string): Promise<string> {
  const { stdout } = await execFileAsync(executable, ['--version'], { timeout: 10_000 });
  return stdout.trim();
}

/**
 * Environment for every app launch of the Phase 5 suite: an isolated Claude
 * config dir (never the user's ~/.claude) and no auto-update / telemetry /
 * non-essential traffic for any real Claude started inside the test tmux server.
 */
/** Real Codex shipped inside the ChatGPT app (not on the PATH), if present. */
export const BUNDLED_CODEX = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';

/**
 * App env for agent tests. By default the Codex fallback locations (ChatGPT
 * bundle) are DISABLED so "Codex missing" stays deterministic; the real-Codex
 * test passes `realCodexHome` (an isolated CODEX_HOME) to enable them.
 */
export function agentTestEnv(
  claudeConfigDir: string,
  extraPath?: string,
  options: { realCodexHome?: string } = {},
): Record<string, string> {
  return {
    ...(options.realCodexHome ? { CODEX_HOME: options.realCodexHome } : { TERMHUB_AGENT_DISABLE_FALLBACK: '1' }),
    CLAUDE_CONFIG_DIR: claudeConfigDir,
    DISABLE_AUTOUPDATER: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    ...(extraPath ? { TERMHUB_AGENT_EXTRA_PATH: extraPath } : {}),
  };
}

// ---------------------------------------------------------------------------
// Processes (ps / lsof, argv only)
// ---------------------------------------------------------------------------

export interface ProcInfo {
  pid: number;
  ppid: number;
  args: string;
}

export async function listProcesses(): Promise<ProcInfo[]> {
  const { stdout } = await execFileAsync('/bin/ps', ['-A', '-ww', '-o', 'pid=,ppid=,args='], {
    maxBuffer: 16 * 1024 * 1024,
  });
  const out: ProcInfo[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) out.push({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] ?? '' });
  }
  return out;
}

/** Direct children of `pid`. */
export async function childrenOf(pid: number): Promise<ProcInfo[]> {
  return (await listProcesses()).filter((p) => p.ppid === pid);
}

/** Current working directory of a process (lsof). */
export async function processCwd(pid: number): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('/usr/sbin/lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
      timeout: 10_000,
    });
    const line = stdout.split('\n').find((l) => l.startsWith('n'));
    return line ? line.slice(1) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Renderer API
// ---------------------------------------------------------------------------

export const agentsApi = {
  list: (page: Page, req?: unknown) => callApi<AgentInfo[]>(page, 'agents', 'list', req),
  openDocs: (page: Page, req: unknown) => callApi<void>(page, 'agents', 'openDocs', req),
};

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
