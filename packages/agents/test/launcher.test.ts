/**
 * Agents behind a launcher (Windows: wsl.exe). Locally the launcher is the
 * wsl.exe test double (scripts/windows/fake-wsl.sh): it validates that nothing
 * is stat-ed or spawned on the host side, that detection and the resolved
 * command line work through it. With TERMHUB_TEST_WSL=<distro> (Windows CI)
 * the same checks run against a real wsl.exe.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createClaudeCodeAdapter, createCodexAdapter, detectShell, findExecutable, resolveAgentEnvironment, type ExecLauncher } from '../src/index';

const REAL = process.env.TERMHUB_TEST_WSL;
const FAKE = path.resolve(__dirname, '../../../scripts/windows/fake-wsl.sh');
const launcher: ExecLauncher = { file: REAL ? 'wsl.exe' : FAKE, prefixArgs: ['-d', REAL ?? 'Ubuntu', '--exec'] };
const runnable = REAL !== undefined || process.platform !== 'win32';

const dir = mkdtempSync(path.join(tmpdir(), 'th-agents-l-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function fakeAgent(name: string, body: string): void {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

describe.skipIf(!runnable || REAL !== undefined)('agents through a launcher (test double)', () => {
  it('finds an executable by running the lookup behind the launcher, never on the host', async () => {
    fakeAgent('claude', 'echo ok');
    expect(await findExecutable('claude', ['/nonexistent', dir], launcher)).toBe(path.join(dir, 'claude'));
    expect(await findExecutable('nothing-here', [dir], launcher)).toBeNull();
    expect(await findExecutable('claude', ['relative/dir'], launcher)).toBeNull();
  });

  it('detects Claude Code and Codex, with capabilities from their own --help, through the launcher', async () => {
    fakeAgent(
      'claude',
      'case "$1" in --version) echo "2.1.337 (Claude Code)";; --help) printf "Usage: claude\\n  --session-id <uuid>   id\\n  -r, --resume [value]   resume\\n  -c, --continue   continue\\n";; esac',
    );
    fakeAgent(
      'codex',
      'case "$1" in --version) echo "codex-cli 0.46.0";; --help) printf "Usage: codex\\n\\nCommands:\\n  resume  Resume\\n";; resume) printf "  --last   most recent\\n";; esac',
    );
    const environment = { launcher, pathDirs: [dir], env: { PATH: dir } };
    const claude = await createClaudeCodeAdapter().detect(environment);
    expect(claude).toMatchObject({ status: 'available', path: path.join(dir, 'claude'), version: '2.1.337' });
    expect(claude.capabilities).toMatchObject({ assignSessionId: true, resumeById: true, continueLast: true });
    const codex = await createCodexAdapter({ fallbackDirs: ['/Applications/ChatGPT.app/should/not/be/used'] }).detect(environment);
    expect(codex).toMatchObject({ status: 'available', path: path.join(dir, 'codex') });
  });

  it('a missing agent says it was not found in the distribution, not in a macOS bundle', async () => {
    const info = await createCodexAdapter().detect({ launcher, pathDirs: ['/nonexistent'], env: { PATH: '/nonexistent' } });
    expect(info.status).toBe('missing');
    expect(info.reason).toContain('WSL distribution');
  });

  it('resolves the login-shell PATH behind the launcher as POSIX absolute entries', async () => {
    const environment = await resolveAgentEnvironment({ launcher });
    expect(environment.launcher).toBe(launcher);
    expect(environment.pathDirs.length).toBeGreaterThan(0);
    expect(environment.pathDirs.every((d) => d.startsWith('/'))).toBe(true);
    expect(environment.env.PATH).toBe(environment.pathDirs.join(':'));
  });

  it('detects the distribution shell (bash fallback)', async () => {
    const shell = await detectShell({ launcher });
    expect(shell.path.startsWith('/')).toBe(true);
    expect(['bash', 'zsh', 'other']).toContain(shell.kind);
  });
});

describe.skipIf(REAL === undefined)('agents inside a real WSL distribution', () => {
  const remoteDir = `/tmp/termhub-agents-${process.pid}`;
  const sh = (script: string) => execFileSync('wsl.exe', ['-d', REAL!, '--exec', 'sh', '-c', script], { encoding: 'utf8' });
  afterAll(() => {
    try {
      sh(`rm -rf ${remoteDir}`);
    } catch {
      // best effort
    }
  });

  it('finds, probes and reads the capabilities of agents installed in the distribution', async () => {
    sh(
      `mkdir -p ${remoteDir} && ` +
        `printf '#!/bin/sh\\ncase "$1" in --version) echo "2.1.337 (Claude Code)";; --help) printf "Usage: claude\\\\n  --session-id <uuid>   id\\\\n  -r, --resume [value]   resume\\\\n  -c, --continue   continue\\\\n";; esac\\n' > ${remoteDir}/claude && chmod +x ${remoteDir}/claude`,
    );
    const environment = await resolveAgentEnvironment({ launcher });
    expect(environment.pathDirs.every((d) => d.startsWith('/'))).toBe(true);
    const claude = await createClaudeCodeAdapter().detect({ ...environment, pathDirs: [remoteDir, ...environment.pathDirs] });
    expect(claude).toMatchObject({ status: 'available', path: `${remoteDir}/claude`, version: '2.1.337' });
    expect(claude.capabilities).toMatchObject({ assignSessionId: true, resumeById: true });
    const missing = await createCodexAdapter().detect({ ...environment, pathDirs: [remoteDir] });
    expect(missing.status).toBe('missing');
    expect(['bash', 'zsh', 'other']).toContain((await detectShell({ launcher })).kind);
  }, 120_000);
});
