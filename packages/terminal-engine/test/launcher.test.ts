/**
 * Founding scenario of the product, through a TmuxLauncher:
 * two independent sessions, commands in each, TermHub "quits" (every client
 * detached, engine dropped), tmux and the processes are still there, a NEW
 * engine re-attaches and finds the state.
 *
 * Launcher: by default the wsl.exe test double (scripts/windows/fake-wsl.sh,
 * macOS/Linux). With TERMHUB_TEST_WSL=<distro> (Windows CI) the REAL wsl.exe
 * is used. In that mode paths are WSL paths and the engine is told to trust
 * them (trustPaths), exactly as Main does on Windows.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTerminalEngine, type TerminalClient, type TerminalEngine, type TmuxLauncher } from '../src/index';
import { collectOutput, waitFor, waitForOutput } from './helpers';

const REAL_DISTRO = process.env.TERMHUB_TEST_WSL;
const FAKE = path.resolve(__dirname, '../../../scripts/windows/fake-wsl.sh');
const launcher: TmuxLauncher = REAL_DISTRO
  ? { file: 'wsl.exe', prefixArgs: ['-d', REAL_DISTRO, '--exec'], innerEnv: { TERM: 'xterm-256color', LANG: 'C.UTF-8' } }
  : { file: FAKE, prefixArgs: ['-d', 'Ubuntu', '--exec'], innerEnv: { TERM: 'xterm-256color', LANG: 'en_US.UTF-8' } };
const runnable = REAL_DISTRO !== undefined || process.platform !== 'win32';

const SOCKET = `termhub_launch_${process.pid}_${randomBytes(3).toString('hex')}`;
const CWD = REAL_DISTRO ? '/tmp' : process.env.TMPDIR ?? '/tmp';
const SIZE = { cols: 100, rows: 30 };
const engines: TerminalEngine[] = [];
const clients: TerminalClient[] = [];

function newEngine(): TerminalEngine {
  const engine = createTerminalEngine({ socketName: SOCKET, launcher, trustPaths: REAL_DISTRO !== undefined });
  engines.push(engine);
  return engine;
}

/** Runs a program on the "other side" of the launcher (not through the engine). */
function viaLauncher(...argv: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(launcher.file, [...launcher.prefixArgs, ...argv], { encoding: 'utf8' }, (error, stdout) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout }),
    );
  });
}
const rawTmux = (...args: string[]) => viaLauncher('tmux', '-L', SOCKET, '-u', ...args);

afterAll(async () => {
  await Promise.all(clients.map((c) => c.detach().catch(() => undefined)));
  await rawTmux('kill-server').catch(() => undefined); // our own unique socket only
});

describe.skipIf(!runnable)('terminal engine through a launcher (founding scenario)', () => {
  it('two sessions survive a full quit and are re-attached with their state', async () => {
    const first = newEngine();
    const names: string[] = [];
    const pids: number[] = [];
    for (const label of ['a', 'b']) {
      const name = await first.createSession({ id: `launch${label}${randomBytes(2).toString('hex')}`, cwd: CWD, ...SIZE, command: ['/bin/sh'] });
      names.push(name);
      const client = await first.attach(name, SIZE);
      clients.push(client);
      const out = collectOutput(client);
      client.write(`echo MARK_${label.toUpperCase()}_$((6*7))\r`);
      await waitForOutput(out, `MARK_${label.toUpperCase()}_42`, 15_000);
      client.write('set +H\r'); // bash 3.2 expands history on the whole line before running it: switch it off first
      await new Promise((r) => setTimeout(r, 300));
      client.write('sleep 600 & echo BGPID_$!_END\r');
      await waitFor(() => /BGPID_(\d+)_END/.exec(out.text())?.[1], { timeoutMs: 15_000, label: `background pid (output: ${JSON.stringify(out.text().slice(-300))})` }).catch((e: Error) => { throw new Error(`${e.message} ${JSON.stringify(out.text().slice(-300))}`); });
      pids.push(Number(/BGPID_(\d+)_END/.exec(out.text())![1]));
    }

    // TermHub quits: every client is detached and the engine is dropped.
    await first.detachAll();
    await waitFor(async () => (await rawTmux('list-clients', '-F', '#{client_name}')).stdout.trim() === '', { timeoutMs: 10_000, label: 'no client left' });

    // tmux and the processes are still there.
    for (const name of names) expect((await rawTmux('has-session', '-t', `=${name}`)).code).toBe(0);
    for (const pid of pids) expect((await viaLauncher('kill', '-0', String(pid))).code).toBe(0);

    // A new engine (TermHub restarted) re-attaches both sessions.
    const second = newEngine();
    const listed = (await second.listSessions()).map((s) => s.name);
    expect(listed).toEqual(expect.arrayContaining(names));
    for (const [i, name] of names.entries()) {
      const label = i === 0 ? 'A' : 'B';
      const client = await second.attach(name, SIZE);
      clients.push(client);
      const out = collectOutput(client);
      await waitForOutput(out, `MARK_${label}_42`, 15_000); // restored screen
      client.write(`echo AFTER_${label}_$((1+1))\r`);
      await waitForOutput(out, `AFTER_${label}_2`, 15_000);
    }
    for (const pid of pids) expect((await viaLauncher('kill', '-0', String(pid))).code).toBe(0);
  }, 120_000);

  it('a launcher that cannot run reports a command error instead of hanging', async () => {
    const broken = createTerminalEngine({ socketName: SOCKET, launcher: { file: launcher.file, prefixArgs: ['-d', 'Ubuntu', '--exec', 'definitely-not-a-program'] } });
    await expect(broken.listSessions()).rejects.toThrow();
  });
});
