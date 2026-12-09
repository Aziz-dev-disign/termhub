/**
 * Phase 5 — agent sessions. Real SQLite (temp file, real migrations) and real
 * tmux on a UNIQUE test socket per test (never the `termhub` socket).
 *
 * Agents are FAKE executables written to a temp dir: they answer
 * `--version` / `--help` like the documented CLIs and, when launched, append
 * their cwd and argv to a marker file. Nothing ever starts the real Claude
 * Code or Codex. Two registries are exercised:
 * - a fake registry (agent-fakes.test-helper) pointing at the fake scripts;
 * - the REAL `@termhub/agents` registry + quoting, with the fake directory
 *   injected through `TERMHUB_AGENT_EXTRA_PATH` (test-only hook).
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAgentRegistry,
  EXTRA_PATH_ENV,
  quoteCommandLine,
  resolveAgentEnvironment,
  type AgentRegistry,
} from '@termhub/agents';
import Database from 'better-sqlite3';
import { openDatabase, type TermHubDatabase } from '@termhub/database';
import type { AgentLaunch, CreateTermHubSessionRequest, IpcErrorCode, SessionsChangedEvent } from '@termhub/shared';
import { buildTmuxConfig, createTerminalEngine, resolveTmuxPath, type TerminalEngine } from '@termhub/terminal-engine';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { fakeInfo, fakeQuote, fakeRegistry, type FakeRegistry } from './agent-fakes.test-helper';
import { AgentService } from './agent-service';
import { ProjectService } from './project-service';
import { SessionService } from './session-service';
import { TerminalService } from './terminal-service';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');
const SIZE = { cols: 100, rows: 30 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let tmuxPath: string;
let socket: string;
let dir: string;
let projectDir: string;
let binDir: string;
let marker: string;
let db: TermHubDatabase;
let provider: { database: TermHubDatabase | null };
let engine: TerminalEngine;
let terminal: TerminalService;
let logger: Logger;
let projectId: string;
let services: SessionService[] = [];

// ---------------------------------------------------------------------------
// Fake agent executables
// ---------------------------------------------------------------------------

const CLAUDE_HELP = `Usage: claude [options] [command] [prompt]

Options:
  -c, --continue                 Continue the most recent conversation in the current directory
  -r, --resume [value]           Resume a conversation by session ID, or open the picker
  --session-id <uuid>            Use a specific session ID for the conversation
  -h, --help                     Display help for command
`;

const CODEX_HELP = `Codex CLI

Usage: codex [OPTIONS] [PROMPT]

Commands:
  exec        Run Codex non-interactively
  resume      Resume a previous interactive session
  help        Print this message

Options:
  -C, --cd <DIR>  Working root directory
`;

const CODEX_RESUME_HELP = `Usage: codex resume [OPTIONS] [SESSION_ID]

Options:
      --last  Continue the most recent session without showing the picker
      --all   Show all sessions
`;

/** POSIX sh script: answers detection probes, logs real launches to the marker file. */
function writeFakeAgent(name: 'claude' | 'codex'): string {
  const path = join(binDir, name);
  const probes =
    name === 'claude'
      ? `case "$1" in
  --version) echo "9.9.9 (Claude Code)"; exit 0 ;;
  --help) cat <<'HELP'
${CLAUDE_HELP}HELP
  exit 0 ;;
esac`
      : `if [ "$1" = "resume" ] && [ "$2" = "--help" ]; then cat <<'HELP'
${CODEX_RESUME_HELP}HELP
exit 0; fi
case "$1" in
  --version) echo "codex-cli 0.99.0"; exit 0 ;;
  --help) cat <<'HELP'
${CODEX_HELP}HELP
  exit 0 ;;
esac`;
  writeFileSync(
    path,
    `#!/bin/sh
${probes}
{
  printf 'agent=%s\\n' "${name}"
  printf 'cwd=%s\\n' "$(pwd -P)"
  for a in "$@"; do printf 'arg=%s\\n' "$a"; done
  printf 'end\\n'
} >> '${marker}'
`,
  );
  chmodSync(path, 0o755);
  return path;
}

interface Launch {
  agent: string;
  cwd: string;
  args: string[];
}

function launches(): Launch[] {
  if (!existsSync(marker)) return [];
  const result: Launch[] = [];
  let current: Launch | null = null;
  for (const line of readFileSync(marker, 'utf8').split('\n')) {
    if (line.startsWith('agent=')) current = { agent: line.slice(6), cwd: '', args: [] };
    else if (current && line.startsWith('cwd=')) current.cwd = line.slice(4);
    else if (current && line.startsWith('arg=')) current.args.push(line.slice(4));
    else if (current && line === 'end') {
      result.push(current);
      current = null;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rawTmux(args: readonly string[]): Promise<string> {
  const env: NodeJS.ProcessEnv = { ...process.env, TERM: 'xterm-256color' };
  delete env.TMUX;
  delete env.TMUX_PANE;
  return new Promise((resolvePromise, reject) => {
    execFile(tmuxPath, ['-L', socket, '-u', ...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(new Error(`tmux ${args[0]}: ${stderr || error.message}`));
      else resolvePromise(stdout);
    });
  });
}

async function waitFor<T>(probe: () => T | undefined | false, label: string): Promise<T> {
  const deadline = Date.now() + 8000;
  for (;;) {
    const value = probe();
    if (value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Waits for `count` launches, then makes sure no extra launch follows. */
async function expectLaunches(count: number): Promise<Launch[]> {
  await waitFor(() => launches().length >= count, `${count} launch(es)`);
  await new Promise((r) => setTimeout(r, 400));
  const all = launches();
  expect(all).toHaveLength(count);
  return all;
}

async function tmuxNames(): Promise<string[]> {
  return (await terminal.listSessions().catch(() => [])).map((s) => s.name);
}

function socketPath(): string {
  const base = realpathSync.native(process.env['TMUX_TMPDIR'] ?? '/tmp');
  return join(base, `tmux-${process.getuid?.() ?? 0}`, socket);
}

async function expectCode(promise: Promise<unknown>, code: IpcErrorCode): Promise<string> {
  let error: unknown;
  try {
    await promise;
  } catch (err) {
    error = err;
  }
  expect(error, `expected ${code}`).toBeDefined();
  const result = toIpcFailure(error);
  if (result.ok) throw new Error('unreachable');
  expect(result.error.code).toBe(code);
  return result.error.message;
}

function agentReq(
  agentType: 'claude-code' | 'codex',
  agentLaunch: AgentLaunch,
  overrides: Partial<CreateTermHubSessionRequest> = {},
): CreateTermHubSessionRequest {
  return { projectId, agentType, startup: { mode: 'shell' }, agentLaunch, ...SIZE, ...overrides };
}

function eventsOf(id: string) {
  return db.sessions.listEvents(id).reverse();
}

function makeService(registry: AgentRegistry, quote = fakeQuote): SessionService {
  const agents = new AgentService({ registry, quoteCommandLine: quote, openExternal: vi.fn(), logger });
  const broadcast = vi.fn<(event: SessionsChangedEvent) => void>();
  const service = new SessionService({ database: provider, terminal, agents, broadcast, logger });
  services.push(service);
  return service;
}

/** Fake registry whose adapters point at the fake scripts. */
function scriptedRegistry(): FakeRegistry {
  const claude = writeFakeAgent('claude');
  const codex = writeFakeAgent('codex');
  return fakeRegistry([fakeInfo('claude-code', { path: claude }), fakeInfo('codex', { path: codex })]);
}

function allLogs(): string {
  return JSON.stringify([
    vi.mocked(logger.info).mock.calls,
    vi.mocked(logger.warn).mock.calls,
    vi.mocked(logger.error).mock.calls,
  ]);
}

beforeEach(async () => {
  tmuxPath ??= await resolveTmuxPath();
  socket = `termhub-test-${process.pid}-${randomBytes(4).toString('hex')}`;
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'termhub-agents-')));
  projectDir = join(dir, 'project');
  binDir = join(dir, 'bin');
  mkdirSync(projectDir);
  mkdirSync(binDir);
  marker = join(dir, 'launches.log');
  const configFile = join(dir, 'tmux.conf');
  writeFileSync(configFile, buildTmuxConfig());
  engine = createTerminalEngine({ tmuxPath, socketName: socket, configFile });
  terminal = new TerminalService({ createEngine: () => engine, sessionCommand: ['/bin/sh'] });
  db = openDatabase({ filePath: join(dir, 'data', 'termhub.db'), migrationsFolder: MIGRATIONS });
  provider = { database: db };
  logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  projectId = (await new ProjectService({ database: provider }).create({ path: projectDir })).id;
});

afterEach(async () => {
  for (const service of services) service.dispose();
  services = [];
  await terminal.detachAll();
  await rawTmux(['kill-server']).catch(() => undefined);
  if (socket.startsWith('termhub-test-')) rmSync(socketPath(), { force: true });
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Fake registry
// ---------------------------------------------------------------------------

describe('agent sessions (fake registry, fake executables)', () => {
  it('Claude new: assigned uuid (3 distinct identities), recorded, typed once in the working dir', async () => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    expect(session).toMatchObject({ agentType: 'claude-code', name: 'Claude 1', status: 'detached', startup: { mode: 'shell' } });
    const uuid = session.externalSessionId;
    expect(uuid).toMatch(UUID_RE);
    expect(uuid).not.toBe(session.id);
    expect(session.tmuxSessionName).not.toContain(uuid);
    expect(db.agentSessions.getBySession(session.id)).toMatchObject({
      sessionId: session.id,
      provider: 'claude-code',
      externalSessionId: uuid,
      metadata: { version: 1, launch: 'new' },
    });
    const [launch] = await expectLaunches(1);
    expect(launch).toEqual({ agent: 'claude', cwd: projectDir, args: ['--session-id', uuid] });
    // The user is back in the shell when the agent exits: the session lives on.
    expect(await tmuxNames()).toEqual([session.tmuxSessionName]);
    expect(eventsOf(session.id).map((e) => [e.eventType, e.payload])).toEqual([
      ['created', { agentType: 'claude-code', startupMode: 'shell', agentLaunch: 'new' }],
    ]);
    // External ids are never logged.
    expect(allLogs()).not.toContain(uuid);

    const listed = (await service.list()).sessions[0];
    expect(listed?.externalSessionId).toBe(uuid);
    expect((await service.create(agentReq('claude-code', { mode: 'new' }))).name).toBe('Claude 2');
  });

  it.each([
    ['claude-code', { mode: 'continue-last' }, 'claude', ['--continue'], null],
    ['claude-code', { mode: 'picker' }, 'claude', ['--resume'], null],
    ['claude-code', { mode: 'resume', externalSessionId: 'my-talk.2' }, 'claude', ['--resume', 'my-talk.2'], 'my-talk.2'],
    ['codex', { mode: 'new' }, 'codex', [], null],
    ['codex', { mode: 'continue-last' }, 'codex', ['resume', '--last'], null],
    ['codex', { mode: 'picker' }, 'codex', ['resume'], null],
    [
      'codex',
      { mode: 'resume', externalSessionId: '7f9c1b2a-0c3d-4e5f-8a9b-0c1d2e3f4a5b' },
      'codex',
      ['resume', '7f9c1b2a-0c3d-4e5f-8a9b-0c1d2e3f4a5b'],
      '7f9c1b2a-0c3d-4e5f-8a9b-0c1d2e3f4a5b',
    ],
  ] as const)('%s %o -> exact argv, once', async (agentType, launch, agent, args, externalId) => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq(agentType, launch));
    expect(session.name).toBe(agentType === 'codex' ? 'Codex 1' : 'Claude 1');
    expect(session.externalSessionId).toBe(externalId);
    expect(db.agentSessions.getBySession(session.id)).toMatchObject({
      provider: agentType,
      externalSessionId: externalId,
      metadata: { version: 1, launch: launch.mode },
    });
    const [run] = await expectLaunches(1);
    expect(run).toEqual({ agent, cwd: projectDir, args: [...args] });
  });

  it('uses the requested working directory', async () => {
    const service = makeService(scriptedRegistry());
    const other = join(dir, 'other dir');
    mkdirSync(other);
    await service.create(agentReq('codex', { mode: 'new' }, { workingDirectory: other }));
    expect((await expectLaunches(1))[0]?.cwd).toBe(other);
  });

  it('AGENT_UNAVAILABLE (after one refresh): no tmux session, no record, other sessions untouched', async () => {
    const registry = scriptedRegistry();
    registry.current = [registry.current[0]!, fakeInfo('codex', { status: 'missing', path: null })];
    const service = makeService(registry);
    const shell = await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE });
    const message = await expectCode(service.create(agentReq('codex', { mode: 'new' })), 'AGENT_UNAVAILABLE');
    expect(message).toContain('Codex');
    expect(registry.listCalls.filter((c) => c?.refresh)).toHaveLength(1);
    expect(await tmuxNames()).toEqual([shell.tmuxSessionName]);
    expect(db.sessions.list().map((r) => r.id)).toEqual([shell.id]);
    expect((await service.list()).sessions[0]?.status).toBe('detached');
    expect(launches()).toEqual([]);
  });

  it('unsupported launch mode -> AGENT_RESUME_UNSUPPORTED before anything is created', async () => {
    const registry = scriptedRegistry();
    const codex = registry.current[1]!;
    registry.current = [registry.current[0]!, { ...codex, capabilities: { ...codex.capabilities, continueLast: false } }];
    const service = makeService(registry);
    await expectCode(service.create(agentReq('codex', { mode: 'continue-last' })), 'AGENT_RESUME_UNSUPPORTED');
    expect(await tmuxNames()).toEqual([]);
    expect(db.sessions.list()).toEqual([]);
  });

  it('no agent service wired -> AGENT_UNAVAILABLE, nothing created', async () => {
    const service = new SessionService({ database: provider, terminal, broadcast: vi.fn(), logger });
    services.push(service);
    await expectCode(service.create(agentReq('claude-code', { mode: 'new' })), 'AGENT_UNAVAILABLE');
    expect(await tmuxNames()).toEqual([]);
    expect(db.sessions.list()).toEqual([]);
  });

  it('typing failure: the session exists, an error event is recorded, nothing else breaks', async () => {
    const service = makeService(scriptedRegistry());
    const spy = vi.spyOn(terminal, 'typeText').mockRejectedValueOnce(new Error('send-keys failed'));
    const session = await service.create(agentReq('claude-code', { mode: 'continue-last' }));
    spy.mockRestore();
    expect(session.status).toBe('detached');
    expect(eventsOf(session.id).map((e) => [e.eventType, e.payload])).toEqual([
      ['created', { agentType: 'claude-code', startupMode: 'shell', agentLaunch: 'continue-last' }],
      ['error', { operation: 'create:agent-command' }],
    ]);
    expect(await tmuxNames()).toEqual([session.tmuxSessionName]);
  });

  it('DB insert failure kills only its own tmux session and leaves no agent row', async () => {
    const service = makeService(scriptedRegistry());
    const shell = await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE });
    const spy = vi.spyOn(db.agentSessions, 'upsert').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    await expect(service.create(agentReq('claude-code', { mode: 'new' }))).rejects.toThrow('disk full');
    spy.mockRestore();
    expect(await tmuxNames()).toEqual([shell.tmuxSessionName]);
    expect(db.sessions.list().map((r) => r.id)).toEqual([shell.id]);
    expect(launches()).toEqual([]);
  });

  it('shell sessions have no external id and no agent row', async () => {
    const service = makeService(scriptedRegistry());
    const shell = await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE });
    expect(shell).toMatchObject({ name: 'Shell 1', externalSessionId: null });
    expect(db.agentSessions.getBySession(shell.id)).toBeNull();
  });
});

describe('Settings lot 5 — agents disabled for new sessions (fake registry)', () => {
  function makeGatedService(registry: AgentRegistry, enabled: { 'claude-code': boolean; codex: boolean }) {
    const agents = new AgentService({ registry, quoteCommandLine: fakeQuote, openExternal: vi.fn(), logger });
    const isAgentEnabled = vi.fn((agentType: 'shell' | 'claude-code' | 'codex') =>
      agentType === 'shell' ? true : enabled[agentType],
    );
    const service = new SessionService({ database: provider, terminal, agents, broadcast: vi.fn(), logger, isAgentEnabled });
    services.push(service);
    return { service, isAgentEnabled };
  }

  it('create refuses a disabled agent with AGENT_DISABLED before anything is created (no detection, no tmux, no record)', async () => {
    const registry = scriptedRegistry();
    const enabled = { 'claude-code': true, codex: true };
    const { service } = makeGatedService(registry, enabled);
    const shell = await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE });
    enabled['claude-code'] = false;
    const listCallsBefore = registry.listCalls.length;

    const message = await expectCode(service.create(agentReq('claude-code', { mode: 'new' })), 'AGENT_DISABLED');
    expect(message).toBe('Claude Code is disabled for new sessions. Enable it in Settings > Agents & CLI.');
    expect(registry.listCalls).toHaveLength(listCallsBefore);
    expect(await tmuxNames()).toEqual([shell.tmuxSessionName]);
    expect(db.sessions.list().map((r) => r.id)).toEqual([shell.id]);
    expect(launches()).toEqual([]);

    // Other agents and the shell are unaffected.
    const codex = await service.create(agentReq('codex', { mode: 'new' }));
    expect(codex.agentType).toBe('codex');
    await expectLaunches(1);
    enabled.codex = false;
    expect(await expectCode(service.create(agentReq('codex', { mode: 'new' })), 'AGENT_DISABLED')).toContain('Codex');
    expect((await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE })).agentType).toBe(
      'shell',
    );
  });

  it('existing sessions of a disabled agent keep working: stop, restart (none / resume / new) are never gated', async () => {
    const registry = scriptedRegistry();
    const enabled = { 'claude-code': true, codex: true };
    const { service, isAgentEnabled } = makeGatedService(registry, enabled);
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    const uuid = session.externalSessionId!;
    await expectLaunches(1);
    enabled['claude-code'] = false;
    isAgentEnabled.mockClear();

    await service.stop(session.id);
    expect((await service.restart({ id: session.id, runStartupCommand: false, ...SIZE })).status).toBe('detached');
    await service.stop(session.id);
    await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'resume', ...SIZE });
    expect((await expectLaunches(2))[1]).toEqual({ agent: 'claude', cwd: projectDir, args: ['--resume', uuid] });
    await service.stop(session.id);
    await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'new', ...SIZE });
    await expectLaunches(3);
    expect((await service.list()).sessions.map((s) => s.id)).toEqual([session.id]);
    expect(isAgentEnabled).not.toHaveBeenCalled();
  });
});

describe('agent session restart / reconciliation (fake registry)', () => {
  it('restart default (none) starts the login shell only; resume uses the recorded id; new assigns a new uuid', async () => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    const firstId = session.externalSessionId!;
    await expectLaunches(1);

    await expectCode(service.restart({ id: session.id, runStartupCommand: true, agentAction: 'resume', ...SIZE }), 'SESSION_IS_LIVE');
    await service.stop(session.id);
    // runStartupCommand is ignored for agents; default agentAction = none.
    const plain = await service.restart({ id: session.id, runStartupCommand: true, ...SIZE });
    expect(plain.status).toBe('detached');
    expect(plain.tmuxSessionName).not.toBe(session.tmuxSessionName);
    expect(plain.externalSessionId).toBe(firstId);
    await expectLaunches(1);
    expect(eventsOf(session.id).at(-1)).toMatchObject({ eventType: 'restarted', payload: { agentAction: 'none' } });

    await service.stop(session.id);
    const resumed = await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'resume', ...SIZE });
    expect(resumed.externalSessionId).toBe(firstId);
    expect((await expectLaunches(2))[1]).toEqual({ agent: 'claude', cwd: projectDir, args: ['--resume', firstId] });
    expect(eventsOf(session.id).at(-1)).toMatchObject({ eventType: 'restarted', payload: { agentAction: 'resume' } });
    expect(db.agentSessions.getBySession(session.id)?.metadata).toEqual({ version: 1, launch: 'resume' });

    await service.stop(session.id);
    const fresh = await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'new', ...SIZE });
    expect(fresh.externalSessionId).toMatch(UUID_RE);
    expect(fresh.externalSessionId).not.toBe(firstId);
    expect((await expectLaunches(3))[2]?.args).toEqual(['--session-id', fresh.externalSessionId]);

    await service.stop(session.id);
    const cont = await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'continue-last', ...SIZE });
    expect(cont.externalSessionId).toBe(fresh.externalSessionId);
    expect((await expectLaunches(4))[3]?.args).toEqual(['--continue']);
    expect(JSON.stringify(eventsOf(session.id))).not.toContain(firstId);
    expect(allLogs()).not.toContain(firstId);
  });

  it('resume without a recorded id -> AGENT_RESUME_UNSUPPORTED, record unchanged, no tmux session', async () => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq('codex', { mode: 'new' }));
    await expectLaunches(1);
    await service.stop(session.id);
    const before = db.sessions.getById(session.id);
    await expectCode(service.restart({ id: session.id, runStartupCommand: false, agentAction: 'resume', ...SIZE }), 'AGENT_RESUME_UNSUPPORTED');
    expect(db.sessions.getById(session.id)).toEqual(before);
    expect(await tmuxNames()).toEqual([]);
    // Picker still works, and is typed once.
    await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'picker', ...SIZE });
    expect((await expectLaunches(2))[1]?.args).toEqual(['resume']);
  });

  it('restart with the agent now unavailable -> AGENT_UNAVAILABLE, record unchanged; action none still works', async () => {
    const registry = scriptedRegistry();
    const service = makeService(registry);
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    await service.stop(session.id);
    registry.current = [fakeInfo('claude-code', { status: 'unsupported', path: null }), registry.current[1]!];
    const before = db.sessions.getById(session.id);
    await expectCode(service.restart({ id: session.id, runStartupCommand: false, agentAction: 'new', ...SIZE }), 'AGENT_UNAVAILABLE');
    expect(db.sessions.getById(session.id)).toEqual(before);
    expect(await tmuxNames()).toEqual([]);
    expect((await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'none', ...SIZE })).status).toBe('detached');
  });

  it('reconciliation after a lost server never restarts nor resumes an agent', async () => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    await expectLaunches(1);
    await rawTmux(['kill-server']);
    await service.reconcile();
    await service.list();
    expect(db.sessions.getById(session.id)?.status).toBe('recovery_required');
    expect((await service.list()).sessions[0]?.externalSessionId).toBe(session.externalSessionId);
    await expectLaunches(1);
    expect(await tmuxNames()).toEqual([]);
  });

  it('delete cascades the agent row', async () => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    await service.stop(session.id);
    await service.delete(session.id);
    expect(db.agentSessions.getBySession(session.id)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Real registry + real quoting, fake executables via TERMHUB_AGENT_EXTRA_PATH
// ---------------------------------------------------------------------------

describe('agent sessions (REAL @termhub/agents registry, fake executables)', () => {
  function realRegistry(): AgentRegistry {
    return createAgentRegistry({
      resolveEnvironment: () =>
        resolveAgentEnvironment({
          // Minimal env + /bin/sh login shell: the user's own rc files and
          // real agents (e.g. ~/.local/bin/claude) stay out of the PATH.
          baseEnv: { HOME: dir, PATH: '/usr/bin:/bin', [EXTRA_PATH_ENV]: binDir },
          shell: { path: '/bin/sh', kind: 'other' },
          homeDir: dir,
        }),
    });
  }

  it('detects the fake Claude/Codex and types the exact argv once (Claude new, Codex resume)', async () => {
    writeFakeAgent('claude');
    writeFakeAgent('codex');
    const registry = realRegistry();
    const agents = new AgentService({ registry, quoteCommandLine, openExternal: vi.fn(), logger });
    const listed = await agents.list();
    expect(listed.filter((a) => a.agentType !== 'shell').map((a) => [a.agentType, a.status, a.path, a.version])).toEqual([
      ['claude-code', 'available', join(binDir, 'claude'), '9.9.9'],
      ['codex', 'available', join(binDir, 'codex'), '0.99.0'],
    ]);

    const service = makeService(registry, quoteCommandLine);
    const claude = await service.create(agentReq('claude-code', { mode: 'new' }));
    expect(claude.externalSessionId).toMatch(UUID_RE);
    const [first] = await expectLaunches(1);
    expect(first).toEqual({ agent: 'claude', cwd: projectDir, args: ['--session-id', claude.externalSessionId] });

    const codex = await service.create(agentReq('codex', { mode: 'resume', externalSessionId: 'thread-42' }));
    expect(codex.externalSessionId).toBe('thread-42');
    expect((await expectLaunches(2))[1]).toEqual({ agent: 'codex', cwd: projectDir, args: ['resume', 'thread-42'] });

    const last = await service.create(agentReq('codex', { mode: 'continue-last' }));
    expect(last.externalSessionId).toBeNull();
    expect((await expectLaunches(3))[2]?.args).toEqual(['resume', '--last']);
  });

  it('a path with spaces and quotes is quoted as one token', async () => {
    binDir = join(dir, "my bin's");
    mkdirSync(binDir);
    writeFakeAgent('claude');
    const service = makeService(realRegistry(), quoteCommandLine);
    await service.create(agentReq('claude-code', { mode: 'picker' }));
    expect((await expectLaunches(1))[0]).toEqual({ agent: 'claude', cwd: projectDir, args: ['--resume'] });
  });

  it('Codex really missing -> AGENT_UNAVAILABLE, nothing created', async () => {
    writeFakeAgent('claude');
    const service = makeService(realRegistry(), quoteCommandLine);
    await expectCode(service.create(agentReq('codex', { mode: 'new' })), 'AGENT_UNAVAILABLE');
    expect(await tmuxNames()).toEqual([]);
    expect(db.sessions.list()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Phase 8 — restoration edge cases (agent uninstalled, invalid stored ids,
// partially corrupted rows). Raw SQL simulates corruption behind TermHub.
// ---------------------------------------------------------------------------

describe('Phase 8 — restoration edge cases', () => {
  function rawDb(): Database.Database {
    const raw = new Database(join(dir, 'data', 'termhub.db'));
    raw.pragma('busy_timeout = 5000');
    return raw;
  }

  function setRawExternalId(sessionId: string, value: unknown): void {
    const raw = rawDb();
    try {
      raw.prepare('UPDATE agent_sessions SET external_session_id = ? WHERE session_id = ?').run(value, sessionId);
    } finally {
      raw.close();
    }
  }

  it('agent uninstalled after a reboot: restart with an agent action -> AGENT_UNAVAILABLE, nothing created; none works', async () => {
    const registry = scriptedRegistry();
    const service = makeService(registry);
    const session = await service.create(agentReq('claude-code', { mode: 'new' }));
    await expectLaunches(1);
    await rawTmux(['kill-server']); // simulated reboot
    expect((await service.list()).sessions[0]?.status).toBe('recovery_required');

    registry.current = [fakeInfo('claude-code', { status: 'missing', path: null, version: null }), registry.current[1]!];
    const before = db.sessions.getById(session.id);
    for (const agentAction of ['resume', 'continue-last', 'picker', 'new'] as const) {
      await expectCode(service.restart({ id: session.id, runStartupCommand: false, agentAction, ...SIZE }), 'AGENT_UNAVAILABLE');
    }
    expect(db.sessions.getById(session.id)).toEqual(before);
    expect(await tmuxNames()).toEqual([]);

    const plain = await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'none', ...SIZE });
    expect(plain.status).toBe('detached');
    expect(await tmuxNames()).toEqual([plain.tmuxSessionName]);
    await expectLaunches(1);
  });

  it.each([
    ['path-like', '../x'],
    ['300 characters', 'a'.repeat(300)],
    ['too long for the IPC rule (200)', 'b'.repeat(200)],
    ['surrounding spaces', ' thread-1 '],
    ['shell metacharacters', 'x; touch /tmp/pwned'],
  ])('invalid stored external id (%s): reported as null, resume refused, nothing created', async (_label, bad) => {
    const service = makeService(scriptedRegistry());
    const session = await service.create(agentReq('codex', { mode: 'resume', externalSessionId: 'thread-1' }));
    await expectLaunches(1);
    await service.stop(session.id);
    setRawExternalId(session.id, bad);

    const listing = await service.list();
    expect(listing.sessions.find((s) => s.id === session.id)?.externalSessionId).toBeNull();
    const before = db.sessions.getById(session.id);
    const message = await expectCode(
      service.restart({ id: session.id, runStartupCommand: false, agentAction: 'resume', ...SIZE }),
      'AGENT_RESUME_UNSUPPORTED',
    );
    expect(message).toMatch(/invalid/);
    expect(message).not.toContain(bad.trim());
    expect(db.sessions.getById(session.id)).toEqual(before);
    expect(await tmuxNames()).toEqual([]);

    // continue-last never passes the invalid id to the CLI.
    await service.restart({ id: session.id, runStartupCommand: false, agentAction: 'continue-last', ...SIZE });
    expect((await expectLaunches(2))[1]?.args).toEqual(['resume', '--last']);
    expect(allLogs()).not.toContain(bad.trim());
  });

  it('unreadable startup_config: startupUnreadable, restart runs a plain shell (command never typed)', async () => {
    const commandMarker = join(dir, 'startup.log');
    const service = makeService(scriptedRegistry());
    const session = await service.create({
      projectId,
      agentType: 'shell',
      startup: { mode: 'command', command: `echo ran >> '${commandMarker}'` },
      ...SIZE,
    });
    await waitFor(() => existsSync(commandMarker), 'startup command');
    await service.stop(session.id);
    const raw = rawDb();
    try {
      raw.prepare('UPDATE sessions SET startup_config = ? WHERE id = ?').run('{"version":1,"mode":"command","command":"SECRET-XYZ', session.id);
    } finally {
      raw.close();
    }

    const listed = (await service.list()).sessions.find((s) => s.id === session.id);
    expect(listed).toMatchObject({ startup: { mode: 'shell' }, startupUnreadable: true });
    const restarted = await service.restart({ id: session.id, runStartupCommand: true, ...SIZE });
    expect(restarted).toMatchObject({ status: 'detached', startupUnreadable: true });
    await new Promise((r) => setTimeout(r, 500));
    expect(readFileSync(commandMarker, 'utf8')).toBe('ran\n');
    expect(allLogs()).not.toContain('SECRET-XYZ');
  });

  it('unreadable session row: counted, hidden, its live tmux session listed as unlinked; adopt refused; row kept', async () => {
    const service = makeService(scriptedRegistry());
    const good = await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE });
    const bad = await service.create({ projectId, agentType: 'shell', startup: { mode: 'shell' }, ...SIZE });
    const raw = rawDb();
    try {
      raw.pragma('ignore_check_constraints = ON');
      raw.prepare("UPDATE sessions SET status = 'zombie' WHERE id = ?").run(bad.id);
    } finally {
      raw.close();
    }

    const listing = await service.list();
    expect(listing.unreadableRecords).toBe(1);
    expect(listing.sessions.map((s) => s.id)).toEqual([good.id]);
    expect(listing.unlinked.map((s) => s.name)).toEqual([bad.tmuxSessionName]);
    // Phase 8 review fix: the holder is unreadable -> dedicated code (row never echoed).
    await expectCode(service.adopt({ sessionName: bad.tmuxSessionName, projectId, name: 'x' }), 'RECORD_UNREADABLE_CONFLICT');
    // Never killed, never deleted.
    expect((await tmuxNames()).sort()).toEqual([good.tmuxSessionName, bad.tmuxSessionName].sort());
    const check = rawDb();
    try {
      expect(check.prepare('SELECT status FROM sessions WHERE id = ?').pluck().get(bad.id)).toBe('zombie');
    } finally {
      check.close();
    }
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).toContain('"count":1');
  });
});
