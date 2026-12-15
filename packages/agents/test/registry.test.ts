import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  createAgentRegistry,
  createClaudeCodeAdapter,
  createCodexAdapter,
  type AgentAdapter,
  type AgentEnvironment,
  type AgentInfo,
} from '../src';
import { CLAUDE_HELP, fakeEnvironment, makeTmpDir, printText, writeScript } from './helpers';

function countingClaude(dir: string, help: string = CLAUDE_HELP): string {
  const counter = `${dir}/count`;
  return writeScript(
    dir,
    'claude',
    `echo x >> '${counter}'
case "$1" in
  --version) echo '2.1.0 (Claude Code)'
    ;;
  --help) ${printText(help)}
    ;;
  *) exit 99
    ;;
esac`,
  );
}

/** The adapter as a pre-Phase-3 one (no detectDetailed): overriding `detect` then takes effect. */
function legacy(adapter: AgentAdapter): AgentAdapter {
  const { detectDetailed: _ignored, ...rest } = adapter;
  return rest;
}

describe('createAgentRegistry', () => {
  it('lists Claude Code then Codex, cached until refresh', async () => {
    const dir = makeTmpDir();
    countingClaude(dir);
    const resolveEnvironment = vi.fn(async (): Promise<AgentEnvironment> => fakeEnvironment(dir));
    const registry = createAgentRegistry({ resolveEnvironment });

    const first = await registry.list();
    expect(first.map((a) => [a.agentType, a.status])).toEqual([
      ['claude-code', 'available'],
      ['codex', 'missing'],
    ]);
    const probes = (): number => readFileSync(`${dir}/count`, 'utf8').split('\n').filter(Boolean).length;
    expect(probes()).toBe(2);

    // Cached, and returned objects are copies.
    first[0]!.capabilities.resumeById = false;
    const second = await registry.list();
    expect(second[0]!.capabilities.resumeById).toBe(true);
    expect(probes()).toBe(2);
    expect(resolveEnvironment).toHaveBeenCalledTimes(1);

    await registry.list({ refresh: true });
    expect(probes()).toBe(4);
    expect(resolveEnvironment).toHaveBeenCalledTimes(2);
  });

  it('concurrent list() calls share one detection', async () => {
    const detect = vi.fn(async (): Promise<AgentInfo> => {
      await new Promise((r) => setTimeout(r, 50));
      return createCodexAdapter().detect(fakeEnvironment(makeTmpDir()));
    });
    const adapter: AgentAdapter = { ...legacy(createCodexAdapter()), detect };
    const registry = createAgentRegistry({ adapters: [adapter], resolveEnvironment: async () => fakeEnvironment() });
    const [a, b] = await Promise.all([registry.list(), registry.list()]);
    expect(a).toEqual(b);
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it('get() returns the adapters; unknown types throw', () => {
    const registry = createAgentRegistry({ resolveEnvironment: async () => fakeEnvironment() });
    expect(registry.get('claude-code').agentType).toBe('claude-code');
    expect(registry.get('codex').docsUrl).toBe('https://developers.openai.com/codex/cli');
    expect(() => registry.get('shell' as 'codex')).toThrow(TypeError);
  });

  it('rejects duplicate adapters', () => {
    expect(() => createAgentRegistry({ adapters: [createCodexAdapter(), createCodexAdapter()] })).toThrow(TypeError);
  });

  it('an adapter that throws, or a failing environment, becomes status error (never rejects)', async () => {
    const broken: AgentAdapter = {
      ...legacy(createClaudeCodeAdapter()),
      detect: async () => {
        throw new Error('kaboom');
      },
    };
    const registry = createAgentRegistry({ adapters: [broken], resolveEnvironment: async () => fakeEnvironment() });
    expect(await registry.list()).toEqual([
      expect.objectContaining({ agentType: 'claude-code', status: 'error', reason: 'Detection failed: kaboom' }),
    ]);

    const noEnv = createAgentRegistry({
      resolveEnvironment: async () => {
        throw new Error('no shell');
      },
    });
    const infos = await noEnv.list();
    expect(infos.map((i) => i.status)).toEqual(['error', 'error']);
    expect(infos[0]!.reason).toMatch(/no shell/);
  });

  it('environment() and shell() are cached', async () => {
    const resolveEnvironment = vi.fn(async () => fakeEnvironment());
    const detectShell = vi.fn(async () => ({ path: '/bin/zsh', kind: 'zsh' as const }));
    const registry = createAgentRegistry({ resolveEnvironment, detectShell });
    expect(await registry.environment()).toBe(await registry.environment());
    expect(await registry.shell()).toEqual({ path: '/bin/zsh', kind: 'zsh' });
    await registry.shell();
    expect(resolveEnvironment).toHaveBeenCalledTimes(1);
    expect(detectShell).toHaveBeenCalledTimes(1);
  });

  it('helpText serves the cached top-level help without any extra probe', async () => {
    const dir = makeTmpDir();
    const fixture = readFileSync(new URL('./fixtures/commands/claude-help-2.1.345.txt', import.meta.url), 'utf8');
    countingClaude(dir, fixture);
    const resolveEnvironment = vi.fn(async (): Promise<AgentEnvironment> => fakeEnvironment(dir));
    const registry = createAgentRegistry({
      adapters: [createClaudeCodeAdapter(), createCodexAdapter({ fallbackDirs: [] })],
      resolveEnvironment,
    });
    const probes = (): number => readFileSync(`${dir}/count`, 'utf8').split('\n').filter(Boolean).length;

    // Nothing cached yet: helpText runs the (single) detection.
    expect(await registry.helpText('claude-code')).toBe(`${fixture}\n`);
    expect(probes()).toBe(2);
    expect(await registry.helpText('codex')).toBeNull(); // missing
    const infos = await registry.list();
    expect(infos.map((i) => i.status)).toEqual(['available', 'missing']);
    expect(await registry.helpText('claude-code')).toBe(`${fixture}\n`);
    expect(probes()).toBe(2);
    expect(resolveEnvironment).toHaveBeenCalledTimes(1);

    // Only list({ refresh }) re-probes; helpText then serves the new detection.
    await registry.list({ refresh: true });
    expect(probes()).toBe(4);
    expect(await registry.helpText('claude-code')).toBe(`${fixture}\n`);
    expect(probes()).toBe(4);
    await expect(registry.helpText('shell' as 'codex')).rejects.toThrow(TypeError);
  });

  it('helpText shares an in-flight detection and is null for adapters without detectDetailed', async () => {
    const detect = vi.fn(async (): Promise<AgentInfo> => {
      await new Promise((r) => setTimeout(r, 30));
      return createCodexAdapter({ fallbackDirs: [] }).detect(fakeEnvironment(makeTmpDir()));
    });
    const registry = createAgentRegistry({
      adapters: [{ ...legacy(createCodexAdapter()), detect }],
      resolveEnvironment: async () => fakeEnvironment(),
    });
    const [infos, help] = await Promise.all([registry.list(), registry.helpText('codex')]);
    expect(infos).toHaveLength(1);
    expect(help).toBeNull();
    expect(detect).toHaveBeenCalledTimes(1);
  });

  it('a throwing detectDetailed becomes status error with no help', async () => {
    const broken: AgentAdapter = {
      ...createClaudeCodeAdapter(),
      detectDetailed: async () => {
        throw new Error('kaboom');
      },
    };
    const registry = createAgentRegistry({ adapters: [broken], resolveEnvironment: async () => fakeEnvironment() });
    expect(await registry.list()).toEqual([expect.objectContaining({ status: 'error', reason: 'Detection failed: kaboom' })]);
    expect(await registry.helpText('claude-code')).toBeNull();
  });

  it('REAL default registry: detects with the login-shell environment', async () => {
    const registry = createAgentRegistry();
    const infos = await registry.list();
    expect(infos.map((i) => i.agentType)).toEqual(['claude-code', 'codex']);
    for (const info of infos) expect(['available', 'missing', 'unsupported', 'error']).toContain(info.status);
    const shell = await registry.shell();
    expect(shell.path.startsWith('/')).toBe(true);
  });
});
