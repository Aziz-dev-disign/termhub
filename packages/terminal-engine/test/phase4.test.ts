import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SessionNotFoundError,
  SessionNotManagedError,
  buildTmuxConfig,
  createTerminalEngine,
  resolveTmuxPath,
  type TerminalEngine,
} from '../src/index';
import { rawTmux, uniqueSocketName, waitFor } from './helpers';

const SIZE = { cols: 100, rows: 30 };
let tmuxPath: string;
let socket: string;
let engine: TerminalEngine;
let workDir: string;

beforeAll(async () => {
  tmuxPath = await resolveTmuxPath();
  socket = uniqueSocketName();
  workDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'termhub-engine-p4-')));
  const configFile = path.join(workDir, 'tmux.conf');
  writeFileSync(configFile, buildTmuxConfig());
  engine = createTerminalEngine({ tmuxPath, socketName: socket, configFile });
});

afterAll(async () => {
  if (tmuxPath && socket) {
    const socketPath = (await rawTmux(tmuxPath, socket, ['display-message', '-p', '#{socket_path}']).catch(() => '')).trim();
    await rawTmux(tmuxPath, socket, ['kill-server']).catch(() => undefined);
    if (socketPath.includes('termhub-test-')) rmSync(socketPath, { force: true });
  }
  if (workDir) rmSync(workDir, { recursive: true, force: true });
});

describe('getServerStartedAt', () => {
  it('returns null when no server runs, then the server start time (ms)', async () => {
    expect(await engine.getServerStartedAt()).toBeNull();
    const before = Date.now();
    await engine.createSession({ id: 'p4-start', cwd: workDir, ...SIZE, command: ['/bin/sh'] });
    const startedAt = await engine.getServerStartedAt();
    expect(startedAt).not.toBeNull();
    // tmux reports whole seconds.
    expect(startedAt!).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000 - 1000);
    expect(startedAt!).toBeLessThanOrEqual(Date.now());
    expect(startedAt! % 1000).toBe(0);
  });
});

describe('exit-empty off (TermHub config)', () => {
  it('keeps the server (same start time) when its last session ends', async () => {
    const before = await engine.listSessions();
    for (const s of before) await engine.killSession(s.name);
    const name = await engine.createSession({ id: 'p4-last', cwd: workDir, ...SIZE, command: ['/bin/sh'] });
    const startedAt = await engine.getServerStartedAt();
    expect(startedAt).not.toBeNull();
    await engine.typeText(name, 'exit', { enter: true });
    await waitFor(async () => !(await engine.hasSession(name)), { label: 'last session gone' });
    expect(await engine.isServerRunning()).toBe(true);
    expect(await engine.getServerStartedAt()).toBe(startedAt);
  });
});

describe('typeText', () => {
  it('types a command literally into the shell and runs it with Enter', async () => {
    const name = await engine.createSession({ id: 'p4-type', cwd: workDir, ...SIZE, command: ['/bin/sh'] });
    const out = path.join(workDir, 'typed.txt');
    // Shell metacharacters are typed as-is: the user's own shell interprets them.
    await engine.typeText(name, `printf '%s' "-n; \\$HOME" > ${out}`, { enter: true });
    await waitFor(() => {
      try {
        return readFileSync(out, 'utf8') || undefined;
      } catch {
        return undefined;
      }
    });
    expect(readFileSync(out, 'utf8')).toBe('-n; $HOME');
  });

  it('without enter, leaves the text on the command line', async () => {
    const name = await engine.createSession({ id: 'p4-noenter', cwd: workDir, ...SIZE, command: ['/bin/sh'] });
    await engine.typeText(name, 'echo PENDING_LINE');
    const screen = await waitFor(async () => {
      const text = await rawTmux(tmuxPath, socket, ['capture-pane', '-p', '-t', `=${name}:`]);
      return text.includes('echo PENDING_LINE') ? text : undefined;
    });
    expect(screen).not.toMatch(/^PENDING_LINE$/m);
  });

  it('rejects control characters, empty and oversized text, unknown and unmanaged sessions', async () => {
    const name = await engine.createSession({ id: 'p4-reject', cwd: workDir, ...SIZE, command: ['/bin/sh'] });
    await expect(engine.typeText(name, 'a\nrm -rf x')).rejects.toBeInstanceOf(TypeError);
    await expect(engine.typeText(name, 'a\x1b[A')).rejects.toBeInstanceOf(TypeError);
    await expect(engine.typeText(name, '')).rejects.toBeInstanceOf(TypeError);
    await expect(engine.typeText(name, 'x'.repeat(4097))).rejects.toBeInstanceOf(TypeError);
    await expect(engine.typeText('termhub_missing', 'ls')).rejects.toBeInstanceOf(SessionNotFoundError);
    await expect(engine.typeText('foreign', 'ls')).rejects.toBeInstanceOf(SessionNotManagedError);
  });
});
