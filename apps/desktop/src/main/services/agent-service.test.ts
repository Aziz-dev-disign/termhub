import { describe, expect, it, vi } from 'vitest';
import { AgentResumeUnsupportedError, AgentUnavailableError } from '@termhub/agents';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { fakeInfo, fakeQuote, fakeRegistry, FAKE_DOCS, type FakeRegistry } from './agent-fakes.test-helper';
import { AgentService, isHttpsUrl } from './agent-service';

const UUID = '0b6f3c2e-6b1f-4f5e-9a51-7a4f7f0f2d11';

function setup(registry: FakeRegistry = fakeRegistry()) {
  const openExternal = vi.fn(async (_url: string) => undefined);
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const service = new AgentService({ registry, quoteCommandLine: fakeQuote, openExternal, logger, generateId: () => UUID });
  return { service, registry, openExternal, logger };
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    const result = toIpcFailure(err);
    return result.ok ? 'ok' : result.error.code;
  }
  return 'no error';
}

describe('AgentService.list / requireAvailable', () => {
  it('lists the login shell first, then the agents', async () => {
    const { service } = setup();
    const list = await service.list();
    expect(list.map((a) => [a.agentType, a.status])).toEqual([
      ['shell', 'available'],
      ['claude-code', 'available'],
      ['codex', 'available'],
    ]);
    expect(list[0]).toMatchObject({ name: 'Shell (zsh)', path: '/bin/zsh', reason: null, docsUrl: FAKE_DOCS.shell });
  });

  it('shell detection failure -> shell entry in error, agents still listed', async () => {
    const registry = fakeRegistry();
    registry.shell = async () => {
      throw new Error('boom');
    };
    const list = await setup(registry).service.list();
    expect(list.map((a) => [a.agentType, a.status])).toEqual([
      ['shell', 'error'],
      ['claude-code', 'available'],
      ['codex', 'available'],
    ]);
  });

  it('uses the registry cache; refresh is explicit', async () => {
    const { service, registry } = setup();
    await service.list();
    await service.list({ refresh: true });
    expect(registry.listCalls).toEqual([undefined, { refresh: true }]);
  });

  it('available from cache -> no refresh', async () => {
    const { service, registry } = setup();
    expect((await service.requireAvailable('claude-code')).status).toBe('available');
    expect(registry.listCalls).toEqual([undefined]);
  });

  it('cached status not available -> refreshes ONCE (e.g. just installed)', async () => {
    const registry = fakeRegistry([fakeInfo('claude-code'), fakeInfo('codex', { status: 'missing', path: null })]);
    registry.refreshed = [fakeInfo('claude-code'), fakeInfo('codex')];
    const { service } = setup(registry);
    expect((await service.requireAvailable('codex')).status).toBe('available');
    expect(registry.listCalls).toEqual([undefined, { refresh: true }]);
  });

  it.each(['missing', 'unsupported', 'error'] as const)('still %s after refresh -> AGENT_UNAVAILABLE with a safe message', async (status) => {
    const registry = fakeRegistry([fakeInfo('codex', { status, path: null, reason: 'stderr: /Users/secret/token=abc' })]);
    const { service } = setup(registry);
    const err = await service.requireAvailable('codex').catch((e: unknown) => e);
    const result = toIpcFailure(err);
    expect(result).toMatchObject({ ok: false, error: { code: 'AGENT_UNAVAILABLE' } });
    if (!result.ok) {
      expect(result.error.message).toMatch(/^Codex /);
      expect(result.error.message).not.toContain('secret');
    }
    expect(registry.listCalls).toEqual([undefined, { refresh: true }]);
  });
});

describe('AgentService.planCreate', () => {
  const claude = fakeInfo('claude-code');
  const codex = fakeInfo('codex');

  it('Claude new -> --session-id <assigned uuid> recorded as external id', () => {
    const { service } = setup();
    expect(service.planCreate(claude, { mode: 'new' })).toEqual({
      agentType: 'claude-code',
      mode: 'new',
      commandLine: `/opt/fake/bin/claude --session-id ${UUID}`,
      externalSessionId: UUID,
    });
  });

  it('Claude without assignSessionId -> plain start, id unknown', () => {
    const { service } = setup();
    const old = fakeInfo('claude-code', { capabilities: { ...claude.capabilities, assignSessionId: false } });
    expect(service.planCreate(old, { mode: 'new' })).toMatchObject({ commandLine: '/opt/fake/bin/claude', externalSessionId: null });
  });

  it.each([
    [{ mode: 'continue-last' } as const, '/opt/fake/bin/claude --continue', null],
    [{ mode: 'picker' } as const, '/opt/fake/bin/claude --resume', null],
    [{ mode: 'resume', externalSessionId: 'my-session.1' } as const, '/opt/fake/bin/claude --resume my-session.1', 'my-session.1'],
  ])('Claude %o', (launch, line, id) => {
    const { service } = setup();
    expect(service.planCreate(claude, launch)).toMatchObject({ mode: launch.mode, commandLine: line, externalSessionId: id });
  });

  it.each([
    [{ mode: 'new' } as const, '/opt/fake/bin/codex', null],
    [{ mode: 'continue-last' } as const, '/opt/fake/bin/codex resume --last', null],
    [{ mode: 'picker' } as const, '/opt/fake/bin/codex resume', null],
    [{ mode: 'resume', externalSessionId: UUID } as const, `/opt/fake/bin/codex resume ${UUID}`, UUID],
  ])('Codex %o (never assigns an id)', (launch, line, id) => {
    const { service } = setup();
    expect(service.planCreate(codex, launch)).toMatchObject({ commandLine: line, externalSessionId: id });
  });

  it('unsupported mode -> AGENT_RESUME_UNSUPPORTED with a fixed message', () => {
    const { service } = setup();
    const limited = fakeInfo('codex', { capabilities: { assignSessionId: false, resumeById: false, continueLast: false, resumePicker: false } });
    expect(codeOf(() => service.planCreate(limited, { mode: 'continue-last' }))).toBe('AGENT_RESUME_UNSUPPORTED');
    expect(codeOf(() => service.planCreate(limited, { mode: 'resume', externalSessionId: 'x' }))).toBe('AGENT_RESUME_UNSUPPORTED');
    try {
      service.planCreate(limited, { mode: 'picker' });
    } catch (err) {
      expect(err).toBeInstanceOf(AgentResumeUnsupportedError);
      expect((err as Error).message).toContain('Codex');
      expect((err as Error).message).not.toBe('raw');
    }
  });

  it('adapter AgentUnavailableError is re-thrown without its raw message', () => {
    const { service } = setup();
    const gone = fakeInfo('claude-code', { status: 'missing', path: null });
    try {
      service.planCreate(gone, { mode: 'new' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AgentUnavailableError);
      expect((err as Error).message).not.toContain('/secret/path');
    }
  });

  it('quoting failure -> AGENT_UNAVAILABLE (never INTERNAL with the line)', () => {
    const registry = fakeRegistry();
    const service = new AgentService({
      registry,
      quoteCommandLine: () => {
        throw new TypeError('control character');
      },
      openExternal: vi.fn(),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    expect(codeOf(() => service.planCreate(claude, { mode: 'continue-last' }))).toBe('AGENT_UNAVAILABLE');
  });

  it('default generateId is a fresh uuid per plan', () => {
    const service = new AgentService({
      registry: fakeRegistry(),
      quoteCommandLine: fakeQuote,
      openExternal: vi.fn(),
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    const a = service.planCreate(claude, { mode: 'new' }).externalSessionId;
    const b = service.planCreate(claude, { mode: 'new' }).externalSessionId;
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });
});

describe('AgentService.planRestart', () => {
  const claude = fakeInfo('claude-code');

  it('resume uses the recorded id; none recorded -> AGENT_RESUME_UNSUPPORTED', () => {
    const { service } = setup();
    expect(service.planRestart(claude, 'resume', 'abc')).toMatchObject({ commandLine: '/opt/fake/bin/claude --resume abc', externalSessionId: 'abc' });
    expect(codeOf(() => service.planRestart(claude, 'resume', null))).toBe('AGENT_RESUME_UNSUPPORTED');
  });

  it('continue-last / picker keep the recorded id; new assigns a new one', () => {
    const { service } = setup();
    expect(service.planRestart(claude, 'continue-last', 'abc')).toMatchObject({ externalSessionId: 'abc', mode: 'continue-last' });
    expect(service.planRestart(claude, 'picker', null)).toMatchObject({ externalSessionId: null, mode: 'picker' });
    expect(service.planRestart(claude, 'new', 'abc')).toMatchObject({ externalSessionId: UUID, mode: 'new' });
    expect(service.planRestart(fakeInfo('codex'), 'new', 'abc')).toMatchObject({ externalSessionId: null });
  });
});

describe('AgentService.openDocs', () => {
  it('opens the adapter / registry fixed https URL', async () => {
    const { service, openExternal } = setup();
    await service.openDocs('claude-code');
    await service.openDocs('codex');
    await service.openDocs('shell');
    expect(openExternal.mock.calls.map(([url]) => url)).toEqual([FAKE_DOCS['claude-code'], FAKE_DOCS.codex, FAKE_DOCS.shell]);
  });

  it('refuses a non-https adapter URL (VALIDATION_ERROR), never opens it', async () => {
    const registry = fakeRegistry();
    const original = registry.get;
    registry.get = (type) => ({ ...original(type), docsUrl: type === 'codex' ? 'http://example.com' : 'javascript:alert(1)' });
    const { service, openExternal } = setup(registry);
    for (const type of ['claude-code', 'codex'] as const) {
      const err = await service.openDocs(type).catch((e: unknown) => e);
      expect(toIpcFailure(err)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    }
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('isHttpsUrl', () => {
    expect(isHttpsUrl('https://code.claude.com/docs/')).toBe(true);
    expect(isHttpsUrl('http://example.com')).toBe(false);
    expect(isHttpsUrl('https://user:pw@example.com')).toBe(false);
    expect(isHttpsUrl('not a url')).toBe(false);
  });
});
