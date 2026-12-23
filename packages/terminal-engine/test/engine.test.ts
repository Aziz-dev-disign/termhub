import { mkdtempSync, readFileSync, rmSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  SessionNotFoundError,
  SessionNotManagedError,
  buildTmuxConfig,
  createTerminalEngine,
  resolveTmuxPath,
  type TerminalClient,
  type TerminalEngine,
} from '../src/index';
import { collectOutput, isPidAlive, rawTmux, uniqueSocketName, waitFor, waitForOutput } from './helpers';

// Deterministic, config-free shell for interactive tests.
const TEST_SHELL = ['/bin/sh'];
const SIZE = { cols: 100, rows: 30 };

let tmuxPath: string;
let socket: string;
let engine: TerminalEngine;
let workDir: string;
const openClients: TerminalClient[] = [];
const pidsToKill: number[] = [];

beforeAll(async () => {
  tmuxPath = await resolveTmuxPath();
  socket = uniqueSocketName();
  workDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'termhub-engine-test-')));
  const configFile = path.join(workDir, 'tmux.conf');
  writeFileSync(configFile, buildTmuxConfig());
  engine = createTerminalEngine({ tmuxPath, socketName: socket, configFile });
});

afterEach(async () => {
  await Promise.all(openClients.splice(0).map((c) => c.detach()));
});

afterAll(async () => {
  await engine?.detachAll();
  for (const pid of pidsToKill) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
  if (tmuxPath && socket) {
    const socketPath = (await rawTmux(tmuxPath, socket, ['display-message', '-p', '#{socket_path}']).catch(() => '')).trim();
    await rawTmux(tmuxPath, socket, ['kill-server']).catch(() => undefined);
    // tmux may leave the socket file behind after kill-server.
    if (socketPath.includes('termhub-test-')) rmSync(socketPath, { force: true });
  }
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

async function attach(name: string): Promise<TerminalClient> {
  const client = await engine.attach(name, SIZE);
  openClients.push(client);
  return client;
}

describe('tmux resolution', () => {
  it('resolves an executable tmux and parses its version', async () => {
    expect(path.isAbsolute(tmuxPath)).toBe(true);
    const info = await engine.getTmuxInfo();
    expect(info.path).toBe(tmuxPath);
    expect(info.version).toMatch(/^\d+\.\d+[a-z]?$/);
  });

  it('uses the dedicated socket and prefix', () => {
    expect(engine.socketName).toBe(socket);
    expect(engine.sessionPrefix).toBe('termhub_');
    expect(createTerminalEngine().socketName).toBe('termhub');
  });
});

describe('session lifecycle', () => {
  it('lists nothing (no error) when the server is not running', async () => {
    const idle = createTerminalEngine({ tmuxPath, socketName: uniqueSocketName() });
    expect(await idle.listSessions()).toEqual([]);
    expect(await idle.hasSession('termhub_nothing')).toBe(false);
  });

  it('creates and lists only prefixed sessions; ignores and refuses foreign ones', async () => {
    const name = await engine.createSession({ id: 'list-1', cwd: workDir, ...SIZE, command: TEST_SHELL });
    expect(name).toBe('termhub_list-1');
    await rawTmux(tmuxPath, socket, ['new-session', '-d', '-s', 'foreign', '--', '/bin/sh']);
    // Invalid by LENGTH (SESSION_ID_PATTERN caps a suffix at 64 chars), not by
    // character: some tmux versions silently replace characters like "." in a
    // session name (observed on Linux, not on macOS), which would otherwise
    // make this "foreign-looking" name version-dependent, or even accidentally
    // valid again after the substitution.
    const badName = `termhub_${'x'.repeat(70)}`;
    await rawTmux(tmuxPath, socket, ['new-session', '-d', '-s', badName, '--', '/bin/sh']);

    const sessions = await engine.listSessions();
    const names = sessions.map((s) => s.name);
    expect(names).toContain('termhub_list-1');
    expect(names).not.toContain('foreign');
    expect(names).not.toContain(badName);
    const listed = sessions.find((s) => s.name === name);
    expect(listed?.windows).toBe(1);
    expect(listed?.attachedClients).toBe(0);
    expect(Math.abs((listed?.createdAt ?? 0) - Date.now())).toBeLessThan(60_000);

    expect(await engine.hasSession(name)).toBe(true);
    // Exact-match target: a prefix of an existing name must not match.
    expect(await engine.hasSession('termhub_list')).toBe(false);

    await expect(engine.killSession('foreign')).rejects.toBeInstanceOf(SessionNotManagedError);
    await expect(engine.killSession(badName)).rejects.toBeInstanceOf(SessionNotManagedError);
    await expect(engine.attach('foreign', SIZE)).rejects.toBeInstanceOf(SessionNotManagedError);
    const raw = await rawTmux(tmuxPath, socket, ['list-sessions', '-F', '#{session_name}']);
    expect(raw.split('\n')).toEqual(expect.arrayContaining(['foreign', badName]));
  });

  it('starts the session in the requested cwd with the default login shell', async () => {
    const name = await engine.createSession({ id: 'default-shell', cwd: workDir, ...SIZE });
    expect(await engine.hasSession(name)).toBe(true);
    const cwd = await rawTmux(tmuxPath, socket, ['display-message', '-p', '-t', `=${name}:`, '#{pane_current_path}']);
    expect(realpathSync(cwd.trim())).toBe(workDir);
  });

  it('runs a single-element command without shell interpretation', async () => {
    const marker = path.join(workDir, 'single-arg-marker');
    // If this went through `sh -c`, the redirection would create the marker file.
    const name = await engine.createSession({
      id: 'single-arg',
      cwd: workDir,
      ...SIZE,
      command: [`/bin/sleep 30 > ${marker}`],
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(() => readFileSync(marker)).toThrow();
    await engine.killSession(name).catch(() => undefined);

    // A valid single-element command still runs (exec'd directly via env(1)).
    const cat = await engine.createSession({ id: 'single-cat', cwd: workDir, ...SIZE, command: ['/bin/cat'] });
    await new Promise((r) => setTimeout(r, 200));
    expect(await engine.hasSession(cat)).toBe(true);
    const cmd = await rawTmux(tmuxPath, socket, ['display-message', '-p', '-t', `=${cat}:`, '#{pane_current_command}']);
    expect(cmd.trim()).toBe('cat');
  });

  it('kills a managed session explicitly', async () => {
    const name = await engine.createSession({ id: 'to-kill', cwd: workDir, ...SIZE, command: TEST_SHELL });
    expect(await engine.hasSession(name)).toBe(true);
    await engine.killSession(name);
    expect(await engine.hasSession(name)).toBe(false);
    await expect(engine.killSession(name)).rejects.toBeInstanceOf(SessionNotFoundError);
  });

  it('rejects invalid ids, bad cwd, duplicates and missing sessions', async () => {
    for (const id of ['', 'a b', 'x.y', 'a:b', 'é', 'a'.repeat(65), '../x']) {
      await expect(engine.createSession({ id, cwd: workDir, ...SIZE })).rejects.toThrow(/Invalid session id/);
    }
    await expect(
      engine.createSession({ id: 'nocwd', cwd: path.join(workDir, 'does-not-exist'), ...SIZE }),
    ).rejects.toThrow(/not an existing directory/);
    await expect(engine.createSession({ id: 'relcwd', cwd: 'relative/dir', ...SIZE })).rejects.toThrow(/absolute/);
    await expect(engine.createSession({ id: 'badsize', cwd: workDir, cols: 0, rows: 10 })).rejects.toThrow(
      RangeError,
    );
    await expect(engine.createSession({ id: 'empty-cmd', cwd: workDir, ...SIZE, command: [] })).rejects.toThrow(
      /non-empty/,
    );
    expect(await engine.hasSession('termhub_nocwd')).toBe(false);

    await engine.createSession({ id: 'dup', cwd: workDir, ...SIZE, command: TEST_SHELL });
    await expect(engine.createSession({ id: 'dup', cwd: workDir, ...SIZE, command: TEST_SHELL })).rejects.toThrow(
      /already exists/,
    );

    await expect(engine.attach('termhub_missing', SIZE)).rejects.toBeInstanceOf(SessionNotFoundError);
    await expect(engine.killSession('termhub_missing')).rejects.toBeInstanceOf(SessionNotFoundError);
    expect(() => createTerminalEngine({ socketName: 'bad/socket' })).toThrow(TypeError);
    expect(() => createTerminalEngine({ sessionPrefix: 'bad:' })).toThrow(TypeError);
  });
});

describe('interactive PTY clients', () => {
  it('attaches, receives input and output', async () => {
    const name = await engine.createSession({ id: 'interactive', cwd: workDir, ...SIZE, command: TEST_SHELL });
    const client = await attach(name);
    expect(client.sessionName).toBe(name);
    expect(engine.getClient(client.id)).toBe(client);
    const out = collectOutput(client);
    await waitFor(() => out.text().length > 0, { label: 'initial redraw' });
    client.write('echo TERMHUB_$((40+2))\r');
    await waitForOutput(out, 'TERMHUB_42');
    client.resize({ cols: 120, rows: 40 });
    const size = await waitFor(async () => {
      // Control-mode client size is applied to the window (window-size latest).
      const s = (await rawTmux(tmuxPath, socket, ['display-message', '-p', '-t', `=${name}:`, '#{window_width}x#{window_height}'])).trim();
      return s === '120x40' ? s : undefined;
    }, { label: 'resize' });
    expect(size).toBe('120x40');
  });

  it('Scenario A: detaching keeps the session and its process alive', async () => {
    const name = await engine.createSession({ id: 'scenario-a', cwd: workDir, ...SIZE, command: TEST_SHELL });
    const counterFile = path.join(workDir, 'counter');
    const pidFile = path.join(workDir, 'loop.pid');

    const first = await attach(name);
    const out1 = collectOutput(first);
    await waitFor(() => out1.text().length > 0, { label: 'initial redraw' });
    first.write(
      `(i=0; while :; do i=$((i+1)); echo $i > ${counterFile}; sleep 0.1; done) & echo $! > ${pidFile}; echo STARTED_$((1+1))\r`,
    );
    await waitForOutput(out1, 'STARTED_2');
    const loopPid = await waitFor(() => {
      try {
        const n = Number(readFileSync(pidFile, 'utf8').trim());
        return n > 0 ? n : undefined;
      } catch {
        return undefined;
      }
    }, { label: 'loop pid' });
    pidsToKill.push(loopPid);
    const readCounter = (): number => {
      try {
        return Number(readFileSync(counterFile, 'utf8').trim()) || 0;
      } catch {
        return 0;
      }
    };
    await waitFor(() => readCounter() > 0, { label: 'counter start' });

    let exitSeen = false;
    first.onExit(() => {
      exitSeen = true;
    });
    const ptyPid = first.pid;
    await first.detach();
    await first.detach(); // idempotent

    expect(exitSeen).toBe(true);
    expect(isPidAlive(ptyPid)).toBe(false);
    expect(engine.getClient(first.id)).toBeUndefined();
    expect(await engine.hasSession(name)).toBe(true);
    expect(isPidAlive(loopPid)).toBe(true);
    const before = readCounter();
    await waitFor(() => readCounter() > before + 2, { label: 'counter keeps increasing' });
    const listed = (await engine.listSessions()).find((s) => s.name === name);
    expect(listed?.attachedClients).toBe(0);

    const second = await attach(name);
    expect(second.id).not.toBe(first.id);
    const out2 = collectOutput(second);
    await waitFor(() => out2.text().length > 0, { label: 'redraw after reattach' });
    second.write('echo AGAIN_$((20+3))\r');
    await waitForOutput(out2, 'AGAIN_23');
    expect(isPidAlive(loopPid)).toBe(true);

    await second.detach();
    expect(await engine.hasSession(name)).toBe(true);
    process.kill(loopPid, 'SIGKILL');
  });

  it('runs three independent sessions', async () => {
    const ids = ['multi-a', 'multi-b', 'multi-c'];
    const names = await Promise.all(
      ids.map((id) => engine.createSession({ id, cwd: workDir, ...SIZE, command: TEST_SHELL })),
    );
    const clients = await Promise.all(names.map((n) => attach(n)));
    const outputs = clients.map((c) => collectOutput(c));
    await Promise.all(outputs.map((o) => waitFor(() => o.text().length > 0, { label: 'redraw' })));
    clients.forEach((c, i) => c.write(`echo OUT_${i}_$((${i}*100+7))\r`));
    await Promise.all(outputs.map((o, i) => waitForOutput(o, `OUT_${i}_${i * 100 + 7}`)));
    outputs.forEach((o, i) => {
      for (let j = 0; j < 3; j++) {
        if (j !== i) expect(o.text()).not.toContain(`OUT_${j}_${j * 100 + 7}`);
      }
    });

    // Killing one session does not affect the others.
    await engine.killSession(names[1] as string);
    await waitFor(() => !engine.getClient((clients[1] as TerminalClient).id), { label: 'client of killed session gone' });
    expect(await engine.hasSession(names[0] as string)).toBe(true);
    expect(await engine.hasSession(names[2] as string)).toBe(true);
    (clients[0] as TerminalClient).write('echo STILL_$((5+5))\r');
    await waitForOutput(outputs[0] as { text: () => string }, 'STILL_10');
  });

  it('detachAll detaches every client but keeps sessions', async () => {
    const names = await Promise.all(
      ['all-1', 'all-2'].map((id) => engine.createSession({ id, cwd: workDir, ...SIZE, command: TEST_SHELL })),
    );
    const clients = await Promise.all(names.map((n) => engine.attach(n, SIZE)));
    await waitFor(async () => {
      const s = await engine.listSessions();
      return names.every((n) => s.find((x) => x.name === n)?.attachedClients === 1);
    }, { label: 'clients attached' });
    await engine.detachAll();
    for (const c of clients) {
      expect(isPidAlive(c.pid)).toBe(false);
      expect(engine.getClient(c.id)).toBeUndefined();
    }
    for (const n of names) expect(await engine.hasSession(n)).toBe(true);
  });

  it('detach right after attach (before tmux registers the client) is safe', async () => {
    const name = await engine.createSession({ id: 'fast-detach', cwd: workDir, ...SIZE, command: TEST_SHELL });
    const client = await engine.attach(name, SIZE);
    await client.detach();
    expect(isPidAlive(client.pid)).toBe(false);
    expect(await engine.hasSession(name)).toBe(true);
    let exitCount = 0;
    const sub = client.onExit(() => exitCount++);
    await waitFor(() => exitCount === 1, { label: 'late onExit listener' });
    sub.dispose();
    client.write('ignored after exit');
  });
});
