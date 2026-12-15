import type { TermHubApi } from '@termhub/shared';
import { describe, expect, it, vi } from 'vitest';

import { createCommandsStore } from '../stores/commands-store';
import { createSkillsStore } from '../stores/skills-store';
import { createPaletteLoader, sourceLine, type PaletteLoadDeps, type StoreStatus } from './palette-loading';
import { listingOf, resolved, skillOf, skillsReady } from './palette-test-utils';
import { skillEntriesOf } from './palette-sources';
import { scopeKeyOf } from './skills-display';

const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Real stores over a fake API: counts every read. */
function harness() {
  const commandsList = vi.fn();
  const skillsList = vi.fn();
  const api = { commands: { list: commandsList }, skills: { list: skillsList } } as unknown as TermHubApi;
  const commands = createCommandsStore({ getApi: () => api, now: () => 1 });
  const skills = createSkillsStore({ getApi: () => api, now: () => 1 });
  const deps: PaletteLoadDeps = {
    commandsStatus: (agent) => commands.getState().listings[agent].status,
    listCommands: (agent) => commands.getState().list(agent),
    skillsStatus: (projectId) => skills.getState().scopes[scopeKeyOf(projectId)]?.status ?? 'idle',
    listSkills: (projectId) => skills.getState().list(projectId),
  };
  return { commandsList, skillsList, commands, skills, deps };
}

const okCommands = (req: { agent: 'claude-code' | 'codex' }) => ({ ok: true, data: listingOf(req.agent, [resolved({ id: `${req.agent}.x`, name: 'x', agent: req.agent })]) });

describe('palette loader', () => {
  it('idle: lists each source once; loading: no second read; loaded: no read', async () => {
    const h = harness();
    const gate = deferred<unknown>();
    h.commandsList.mockImplementation(async (req) => {
      await gate.promise;
      return okCommands(req);
    });
    h.skillsList.mockImplementation(async () => ({ ok: true, data: skillsReady('P', []) }));
    const loader = createPaletteLoader(h.deps);
    loader.load('P');
    loader.load('P');
    loader.load('P');
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2); // one per agent
    expect(h.skillsList).toHaveBeenCalledTimes(1);
    gate.resolve(undefined);
    await flush();
    loader.load('P');
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2);
    expect(h.skillsList).toHaveBeenCalledTimes(1);
    // A new opening after a completed read: still no read.
    createPaletteLoader(h.deps).load('P');
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2);
    expect(h.skillsList).toHaveBeenCalledTimes(1);
  });

  it('a loaded EMPTY list is loaded: never read again', async () => {
    const h = harness();
    h.commandsList.mockImplementation(async (req) => ({ ok: true, data: listingOf(req.agent, []) }));
    h.skillsList.mockImplementation(async () => ({ ok: true, data: skillsReady('P', []) }));
    const loader = createPaletteLoader(h.deps);
    loader.load('P');
    await flush();
    expect(h.skills.getState().scopes.P?.data?.entries).toEqual([]);
    expect(h.commands.getState().listings.codex.data?.entries).toEqual([]);
    loader.load('P');
    createPaletteLoader(h.deps).load('P');
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2);
    expect(h.skillsList).toHaveBeenCalledTimes(1);
  });

  it('error: retried once per opening, not more', async () => {
    const h = harness();
    h.commandsList.mockImplementation(async () => ({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } }));
    h.skillsList.mockImplementation(async () => ({ ok: false, error: { code: 'INTERNAL_ERROR', message: 'boom' } }));
    const loader = createPaletteLoader(h.deps);
    loader.load('P');
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2);
    expect(h.commands.getState().listings.codex.status).toBe('error');
    loader.load('P'); // the retry of this opening
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(4);
    expect(h.skillsList).toHaveBeenCalledTimes(2);
    loader.load('P');
    loader.load('P');
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(4);
    expect(h.skillsList).toHaveBeenCalledTimes(2);
    // A NEW opening may retry again.
    createPaletteLoader(h.deps).load('P');
    await flush();
    expect(h.skillsList).toHaveBeenCalledTimes(3);
  });

  it('concurrent calls on the stores dedupe (commands in-flight reuse)', async () => {
    const h = harness();
    const gate = deferred<unknown>();
    h.commandsList.mockImplementation(async (req) => {
      await gate.promise;
      return okCommands(req);
    });
    h.skillsList.mockImplementation(async () => ({ ok: true, data: skillsReady(null, []) }));
    createPaletteLoader(h.deps).load(null);
    createPaletteLoader(h.deps).load(null); // a second opening while the first reads
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2 + 0);
    gate.resolve(undefined);
    await flush();
    expect(h.commandsList).toHaveBeenCalledTimes(2);
  });

  it('project change mid-load: A answers late into A only, the palette reads B', async () => {
    const h = harness();
    h.commandsList.mockImplementation(async (req) => okCommands(req));
    const a = deferred<unknown>();
    const skillA = skillOf({ id: 'k0', name: 'from-a' });
    const skillB = skillOf({ id: 'k1', name: 'from-b' });
    h.skillsList.mockImplementation(async (req: { projectId: string | null }) => {
      if (req.projectId === 'A') {
        await a.promise;
        return { ok: true, data: skillsReady('A', [skillA]) };
      }
      return { ok: true, data: skillsReady('B', [skillB]) };
    });
    const loader = createPaletteLoader(h.deps);
    loader.load('A');
    await flush();
    loader.load('B'); // the selected project changed while A is loading
    await flush();
    expect(h.skillsList.mock.calls.map((c) => c[0].projectId)).toEqual(['A', 'B']);
    expect(skillEntriesOf(h.skills.getState().scopes, 'B').map((e) => e.name)).toEqual(['from-b']);
    a.resolve(undefined);
    await flush();
    // A's late answer landed in A's scope only.
    expect(skillEntriesOf(h.skills.getState().scopes, 'A').map((e) => e.name)).toEqual(['from-a']);
    expect(skillEntriesOf(h.skills.getState().scopes, 'B').map((e) => e.name)).toEqual(['from-b']);
    // Commands were not re-read by the project change.
    expect(h.commandsList).toHaveBeenCalledTimes(2);
  });

  it('no project: reads the global scope', async () => {
    const h = harness();
    h.commandsList.mockImplementation(async (req) => okCommands(req));
    h.skillsList.mockImplementation(async () => ({ ok: true, data: skillsReady(null, []) }));
    createPaletteLoader(h.deps).load(null);
    await flush();
    expect(h.skillsList).toHaveBeenCalledWith({ projectId: null });
    expect(h.skills.getState().scopes.global?.status).toBe('ready');
  });

  it('never reads a store that is already loading (status loading)', () => {
    const list = vi.fn(async () => undefined);
    const deps: PaletteLoadDeps = {
      commandsStatus: () => 'loading',
      listCommands: list,
      skillsStatus: () => 'loading',
      listSkills: list,
    };
    createPaletteLoader(deps).load('P');
    expect(list).not.toHaveBeenCalled();
  });

  it('does not read twice while its own read has not settled even if the status is stale', async () => {
    const gate = deferred<void>();
    const list = vi.fn(() => gate.promise);
    const deps: PaletteLoadDeps = { commandsStatus: () => 'idle', listCommands: list, skillsStatus: () => 'idle', listSkills: list };
    const loader = createPaletteLoader(deps);
    loader.load('P');
    loader.load('P');
    expect(list).toHaveBeenCalledTimes(3);
    gate.resolve();
    await flush();
  });
});

describe('sourceLine', () => {
  it('loading wins over error; idle and ready show nothing', () => {
    const s = (...v: StoreStatus[]) => sourceLine(v);
    expect(s('ready', 'loading')).toBe('loading');
    expect(s('error', 'loading')).toBe('loading');
    expect(s('error', 'ready')).toBe('error');
    expect(s('idle', 'ready')).toBeNull();
  });
});
