import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import type { AgentEnvironment } from '../src';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

/** Fresh temp directory (realpath'd: /var -> /private/var on macOS), removed after the test. */
export function makeTmpDir(prefix = 'termhub-agents-test-'): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes an executable /bin/sh script `<dir>/<name>` and returns its path. */
export function writeScript(dir: string, name: string, body: string, mode = 0o755): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode });
  fs.chmodSync(file, mode);
  return file;
}

/** Shell-safe heredoc printing of a fixed text (test fixtures only). */
export function printText(text: string): string {
  return `cat <<'__TERMHUB_FIXTURE__'\n${text}\n__TERMHUB_FIXTURE__`;
}

/** Agent environment limited to the given dirs (+ /usr/bin:/bin for the scripts' tools). */
export function fakeEnvironment(...dirs: string[]): AgentEnvironment {
  const pathDirs = [...dirs, '/usr/bin', '/bin'];
  return { pathDirs, env: { PATH: pathDirs.join(':'), HOME: os.homedir() } };
}

/** process.env as plain strings, without the test hook and Terminal's session id. */
export function cleanProcessEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value;
  }
  delete env.TERMHUB_AGENT_EXTRA_PATH;
  delete env.TERM_SESSION_ID;
  return env;
}

/**
 * `command -v <name>` in the user's real login shell (fixed command, test
 * only). Returns the absolute path or null.
 */
export function loginShellCommandV(name: 'claude' | 'codex'): string | null {
  const shell = process.env.SHELL && path.isAbsolute(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
  try {
    const out = execFileSync(shell, ['-ilc', `command -v ${name} && printf '__END__'`], {
      env: cleanProcessEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
      encoding: 'utf8',
    });
    const lines = out.split('__END__')[0]?.split('\n').map((l) => l.trim()) ?? [];
    return lines.reverse().find((line) => line.startsWith('/')) ?? null;
  } catch {
    return null;
  }
}

export const CLAUDE_HELP = `Usage: claude [options] [command] [prompt]

Options:
  -c, --continue                        Continue the most recent conversation in
                                        the current directory
  -r, --resume [value]                  Resume a conversation by session ID or
                                        name, or open the picker
  --session-id <uuid>                   Use a specific session ID for the
                                        conversation (must be a valid UUID)
  -h, --help                            Display help for command`;

export const CODEX_HELP = `Codex CLI

Usage: codex [OPTIONS] [PROMPT]
       codex [OPTIONS] <COMMAND> [ARGS]

Commands:
  exec        Run Codex non-interactively
  login       Manage login
  resume      Resume a previous interactive session (picker by default; use --last to continue the most recent)
  help        Print this message or the help of the given subcommand(s)

Options:
  -C, --cd <DIR>  Tell the agent to use the specified directory as its working root
  -h, --help      Print help`;

export const CODEX_RESUME_HELP = `Resume a previous interactive session

Usage: codex resume [OPTIONS] [SESSION_ID] [PROMPT]

Arguments:
  [SESSION_ID]  Conversation/session id (UUID) or thread name

Options:
      --last  Continue the most recent session without showing the picker
      --all   Show all sessions (disables cwd filtering)
  -h, --help  Print help`;
