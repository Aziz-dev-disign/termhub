import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { getCommandCatalog, parseHelp, resolveCatalog } from '@termhub/agents';
import type { Logger } from '../logger';
import { toIpcFailure } from '../ipc/error-mapping';
import { fakeInfo, fakeRegistry, type FakeRegistry } from './agent-fakes.test-helper';
import { CommandsService } from './commands-service';
import { COMMANDS_LIST_FAILED_MESSAGE, CommandsListFailedError } from './errors';

const FIXTURES = join(__dirname, '../../../../../packages/agents/test/fixtures/commands');
const CLAUDE_HELP = readFileSync(join(FIXTURES, 'claude-help-2.1.345.txt'), 'utf8');
const CODEX_HELP = readFileSync(join(FIXTURES, 'codex-help-0.174.0-alpha.17.txt'), 'utf8');

function makeLogger() {
  return { info: vi.fn<Logger['info']>(), warn: vi.fn<Logger['warn']>(), error: vi.fn<Logger['error']>() };
}

function setup(registry: FakeRegistry = fakeRegistry()) {
  const logger = makeLogger();
  let clock = 1_000;
  const now = () => clock;
  const advance = (ms: number) => (clock += ms);
  const service = new CommandsService({ registry, logger, now });
  // Spies on the adapters: the service must never reach them.
  const detects = (['claude-code', 'codex'] as const).map((agent) => vi.spyOn(registry.get(agent), 'detect'));
  const getSpy = vi.spyOn(registry, 'get');
  const envSpy = vi.spyOn(registry, 'environment');
  const shellSpy = vi.spyOn(registry, 'shell');
  const assertNoSubprocess = () => {
    for (const detect of detects) expect(detect).not.toHaveBeenCalled();
    expect(getSpy).not.toHaveBeenCalled();
    expect(envSpy).not.toHaveBeenCalled();
    expect(shellSpy).not.toHaveBeenCalled();
  };
  return { registry, logger, service, advance, assertNoSubprocess };
}

describe('CommandsService', () => {
  it('installed Claude Code at the verified version: help parsed, entries resolved, no drift', async () => {
    const registry = fakeRegistry([fakeInfo('claude-code', { version: '2.1.345' }), fakeInfo('codex')]);
    registry.help['claude-code'] = CLAUDE_HELP;
    const { service, assertNoSubprocess, logger } = setup(registry);

    const listing = await service.list({ agent: 'claude-code' });

    expect(listing.agent).toBe('claude-code');
    expect(listing.installation).toEqual({ status: 'available', version: '2.1.345', path: '/opt/fake/bin/claude' });
    expect(listing.meta).toBe(getCommandCatalog('claude-code').meta);
    const help = parseHelp(CLAUDE_HELP);
    expect(listing.help).toEqual({ state: help.state, options: help.options.length, subcommands: help.subcommands.length });
    expect(['ok', 'truncated']).toContain(listing.help.state);
    expect(listing.help.options).toBeGreaterThan(0);
    expect(listing.versionDrift).toBe(false);
    const expected = resolveCatalog({ catalog: getCommandCatalog('claude-code'), installation: listing.installation, help });
    expect(listing.entries).toEqual(expected.entries);
    expect(listing.entries.some((entry) => entry.local === 'detected-locally')).toBe(true);
    expect(listing.checkedAt).toBe(1_000);
    expect(registry.listCalls).toEqual([undefined]);
    expect(registry.helpCalls).toEqual(['claude-code']);
    assertNoSubprocess();
    // Counters only: never the help text, never a path.
    const logged = JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls]);
    expect(logged).not.toContain('/opt/fake');
    expect(logged).not.toContain('Usage:');
  });

  it('installed Codex at another version: versionDrift', async () => {
    const registry = fakeRegistry([fakeInfo('claude-code'), fakeInfo('codex', { version: '0.200.0' })]);
    registry.help.codex = CODEX_HELP;
    const { service, assertNoSubprocess } = setup(registry);
    const listing = await service.list({ agent: 'codex' });
    expect(listing.installation.status).toBe('available');
    expect(listing.versionDrift).toBe(true);
    expect(listing.help.subcommands).toBeGreaterThan(0);
    expect(registry.helpCalls).toEqual(['codex']);
    assertNoSubprocess();
  });

  it('missing agent: helpText is not called, help unavailable, entries agent-unavailable', async () => {
    const registry = fakeRegistry([
      fakeInfo('claude-code', { status: 'missing', path: null, version: null }),
      fakeInfo('codex'),
    ]);
    registry.help['claude-code'] = CLAUDE_HELP;
    const { service, assertNoSubprocess } = setup(registry);
    const listing = await service.list({ agent: 'claude-code' });
    expect(registry.helpCalls).toEqual([]);
    expect(listing.installation).toEqual({ status: 'missing', version: null, path: null });
    expect(listing.help).toEqual({ state: 'unavailable', options: 0, subcommands: 0 });
    // The whole catalog stays readable (no help-only entries without a help).
    expect(listing.entries).toHaveLength(getCommandCatalog('claude-code').entries.length);
    expect(listing.entries.every((entry) => entry.local === 'agent-not-installed')).toBe(true);
    assertNoSubprocess();
  });

  it('unsupported agent: helpText is not called (help only for an available agent)', async () => {
    const registry = fakeRegistry([fakeInfo('claude-code'), fakeInfo('codex', { status: 'unsupported', version: '0.1.0' })]);
    registry.help.codex = CODEX_HELP;
    const { service } = setup(registry);
    const listing = await service.list({ agent: 'codex' });
    expect(registry.helpCalls).toEqual([]);
    expect(listing.installation.status).toBe('unsupported');
    expect(listing.help.state).toBe('unavailable');
  });

  it('available agent without captured help: help state unavailable propagated', async () => {
    const { service, registry } = setup();
    const listing = await service.list({ agent: 'codex' });
    expect(registry.helpCalls).toEqual(['codex']);
    expect(listing.help).toEqual({ state: 'unavailable', options: 0, subcommands: 0 });
  });

  it('unparseable help: state unparsed propagated', async () => {
    const registry = fakeRegistry();
    registry.help['claude-code'] = 'nothing useful here';
    const { service } = setup(registry);
    const listing = await service.list({ agent: 'claude-code' });
    expect(listing.help.state).toBe(parseHelp('nothing useful here').state);
    expect(listing.help.state).toBe('unparsed');
  });

  it('agent absent from the detection result: installation error, no help', async () => {
    const registry = fakeRegistry([fakeInfo('claude-code')]);
    const { service } = setup(registry);
    const listing = await service.list({ agent: 'codex' });
    expect(listing.installation).toEqual({ status: 'error', version: null, path: null });
    expect(registry.helpCalls).toEqual([]);
  });

  it('refresh calls registry.list({ refresh: true }) and nothing else', async () => {
    const registry = fakeRegistry([fakeInfo('claude-code', { version: '2.1.345' }), fakeInfo('codex')]);
    registry.help['claude-code'] = CLAUDE_HELP;
    const { service, assertNoSubprocess, advance } = setup(registry);
    const first = await service.list({ agent: 'claude-code' });
    advance(10);
    registry.refreshed = [fakeInfo('claude-code', { version: '2.2.0' }), fakeInfo('codex')];
    const refreshed = await service.list({ agent: 'claude-code', refresh: true });
    expect(registry.listCalls).toEqual([undefined, { refresh: true }]);
    expect(refreshed.installation.version).toBe('2.2.0');
    expect(refreshed.versionDrift).toBe(true);
    expect(refreshed.checkedAt).toBe(first.checkedAt + 10);
    assertNoSubprocess();
  });

  it('a refresh recomputes even when the detection is unchanged', async () => {
    const { service, advance } = setup();
    const first = await service.list({ agent: 'codex' });
    advance(5);
    const second = await service.list({ agent: 'codex', refresh: true });
    expect(second).not.toBe(first);
    expect(second.checkedAt).toBe(first.checkedAt + 5);
  });

  it('caches the listing per agent while the cached detection is unchanged; never re-detects', async () => {
    const registry = fakeRegistry();
    registry.help.codex = CODEX_HELP;
    const resolveSpy = vi.fn(resolveCatalog);
    const service = new CommandsService({ registry, logger: makeLogger(), resolveCatalog: resolveSpy, now: () => 7 });
    const a = await service.list({ agent: 'codex' });
    const b = await service.list({ agent: 'codex' });
    expect(b).toBe(a);
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(registry.listCalls).toEqual([undefined, undefined]);
    // Other agent: its own entry.
    const c = await service.list({ agent: 'claude-code' });
    expect(c.agent).toBe('claude-code');
    expect(resolveSpy).toHaveBeenCalledTimes(2);
    // The registry's detection changed (e.g. refreshed elsewhere, Settings › Agents): recomputed.
    registry.current = [fakeInfo('claude-code'), fakeInfo('codex', { version: '9.9.9' })];
    const d = await service.list({ agent: 'codex' });
    expect(d).not.toBe(a);
    expect(d.installation.version).toBe('9.9.9');
    expect(resolveSpy).toHaveBeenCalledTimes(3);
    // The help captured changed: recomputed too.
    registry.help.codex = null;
    const e = await service.list({ agent: 'codex' });
    expect(e.help.state).toBe('unavailable');
    expect(resolveSpy).toHaveBeenCalledTimes(4);
  });

  it('works with injected fakes (catalog, parser, resolver)', async () => {
    const registry = fakeRegistry();
    registry.help.codex = 'HELP';
    const catalog = { meta: { ...getCommandCatalog('codex').meta }, entries: [] };
    const getCatalog = vi.fn(() => catalog);
    const fakeParse = vi.fn(() => ({ state: 'truncated' as const, options: [], subcommands: [] }));
    const fakeResolve = vi.fn(() => ({ entries: [], versionDrift: true }));
    const service = new CommandsService({
      registry,
      logger: makeLogger(),
      getCatalog,
      parseHelp: fakeParse,
      resolveCatalog: fakeResolve,
      now: () => 42,
    });
    const listing = await service.list({ agent: 'codex' });
    expect(getCatalog).toHaveBeenCalledWith('codex');
    expect(fakeParse).toHaveBeenCalledWith('HELP');
    expect(fakeResolve).toHaveBeenCalledWith({
      catalog,
      installation: { status: 'available', version: '1.0.0', path: '/opt/fake/bin/codex' },
      help: { state: 'truncated', options: [], subcommands: [] },
    });
    expect(listing).toEqual({
      agent: 'codex',
      installation: { status: 'available', version: '1.0.0', path: '/opt/fake/bin/codex' },
      meta: catalog.meta,
      help: { state: 'truncated', options: 0, subcommands: 0 },
      versionDrift: true,
      entries: [],
      checkedAt: 42,
    });
  });

  it('a registry failure becomes a typed error with a fixed, user-safe message', async () => {
    const registry = fakeRegistry();
    registry.list = async () => {
      throw new Error('spawn /Users/me/.local/bin/claude ENOENT\n    at stack');
    };
    const { service, logger } = setup(registry);
    const err = await service.list({ agent: 'claude-code' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CommandsListFailedError);
    expect(toIpcFailure(err)).toEqual({ ok: false, error: { code: 'INTERNAL_ERROR', message: COMMANDS_LIST_FAILED_MESSAGE } });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('/Users/me');
  });

  it('a helpText failure degrades to no local evidence (catalog still readable)', async () => {
    const registry = fakeRegistry();
    registry.helpText = async () => {
      throw new Error('/secret/path');
    };
    const { service, logger } = setup(registry);
    const listing = await service.list({ agent: 'claude-code' });
    expect(listing.help.state).toBe('unavailable');
    expect(listing.entries).toHaveLength(getCommandCatalog('claude-code').entries.length);
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('/secret');
  });

  it('a resolver failure becomes the typed error (no stack, no detail)', async () => {
    const registry = fakeRegistry();
    const service = new CommandsService({
      registry,
      logger: makeLogger(),
      resolveCatalog: () => {
        throw new Error('boom /tmp/x');
      },
    });
    await expect(service.list({ agent: 'codex' })).rejects.toBeInstanceOf(CommandsListFailedError);
  });
});
