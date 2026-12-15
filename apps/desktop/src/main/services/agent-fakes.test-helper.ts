/**
 * Test-only fakes for `@termhub/agents` (registry + Claude/Codex-like
 * adapters). Mirror the documented CLI argv of the Phase 5 brief so that
 * SessionService / AgentService can be tested without real executables.
 */
import {
  AgentResumeUnsupportedError,
  AgentUnavailableError,
  type AgentAdapter,
  type AgentCapabilities,
  type AgentInfo,
  type AgentRegistry,
  type CommandSpec,
} from '@termhub/agents';

type Launchable = 'claude-code' | 'codex';

export const FAKE_DOCS: Record<Launchable | 'shell', string> = {
  'claude-code': 'https://code.claude.com/docs/',
  codex: 'https://developers.openai.com/codex/cli',
  shell: 'https://support.apple.com/guide/terminal/welcome/mac',
};

const ALL: AgentCapabilities = { assignSessionId: true, resumeById: true, continueLast: true, resumePicker: true };

export function fakeInfo(agentType: Launchable | 'shell', overrides: Partial<AgentInfo> = {}): AgentInfo {
  const names = { 'claude-code': 'Claude Code', codex: 'Codex', shell: 'Shell' } as const;
  return {
    agentType,
    name: names[agentType],
    status: 'available',
    path: agentType === 'shell' ? '/bin/zsh' : `/opt/fake/bin/${agentType === 'claude-code' ? 'claude' : 'codex'}`,
    version: '1.0.0',
    reason: null,
    capabilities: agentType === 'codex' ? { ...ALL, assignSessionId: false } : agentType === 'shell' ? { assignSessionId: false, resumeById: false, continueLast: false, resumePicker: false } : ALL,
    docsUrl: FAKE_DOCS[agentType],
    ...overrides,
  };
}

function requireAvailable(info: AgentInfo): string {
  if (info.status !== 'available' || !info.path) throw new AgentUnavailableError('raw adapter message /secret/path');
  return info.path;
}

export function fakeAdapter(agentType: Launchable): AgentAdapter {
  const claude = agentType === 'claude-code';
  return {
    agentType,
    name: claude ? 'Claude Code' : 'Codex',
    docsUrl: FAKE_DOCS[agentType],
    detect: async () => fakeInfo(agentType),
    buildStartCommand: ({ installation, assignedSessionId }): CommandSpec => {
      const executable = requireAvailable(installation);
      if (claude && assignedSessionId && installation.capabilities.assignSessionId) {
        return { executable, args: ['--session-id', assignedSessionId] };
      }
      return { executable, args: [] };
    },
    buildResumeCommand: (context): CommandSpec => {
      const executable = requireAvailable(context.installation);
      const caps = context.installation.capabilities;
      switch (context.mode) {
        case 'by-id':
          if (!caps.resumeById) throw new AgentResumeUnsupportedError('raw');
          return { executable, args: claude ? ['--resume', context.externalSessionId] : ['resume', context.externalSessionId] };
        case 'continue-last':
          if (!caps.continueLast) throw new AgentResumeUnsupportedError('raw');
          return { executable, args: claude ? ['--continue'] : ['resume', '--last'] };
        case 'picker':
          if (!caps.resumePicker) throw new AgentResumeUnsupportedError('raw');
          return { executable, args: claude ? ['--resume'] : ['resume'] };
      }
    },
  };
}

export interface FakeRegistry extends AgentRegistry {
  /** Results returned by list(); `refreshed` replaces them on the next refresh. */
  current: AgentInfo[];
  refreshed: AgentInfo[] | null;
  listCalls: Array<{ refresh?: boolean } | undefined>;
  /** Phase 3: help text returned by helpText() per agent (default null). */
  help: Partial<Record<Launchable, string | null>>;
  helpCalls: Launchable[];
}

export function fakeRegistry(initial: AgentInfo[] = [fakeInfo('claude-code'), fakeInfo('codex')]): FakeRegistry {
  const adapters = { 'claude-code': fakeAdapter('claude-code'), codex: fakeAdapter('codex') };
  const registry: FakeRegistry = {
    current: initial,
    refreshed: null,
    listCalls: [],
    help: {},
    helpCalls: [],
    list: async (options) => {
      registry.listCalls.push(options);
      if (options?.refresh && registry.refreshed) {
        registry.current = registry.refreshed;
        registry.refreshed = null;
      }
      return registry.current;
    },
    helpText: async (agentType) => {
      registry.helpCalls.push(agentType);
      return registry.help[agentType] ?? null;
    },
    get: (agentType) => adapters[agentType],
    environment: async () => ({ pathDirs: ['/usr/bin', '/bin'], env: { PATH: '/usr/bin:/bin' } }),
    shell: async () => ({ path: '/bin/zsh', kind: 'zsh' }),
  };
  return registry;
}

/** Minimal quoting mirroring the contract (tests only; the real one is in @termhub/agents). */
export function fakeQuote(spec: CommandSpec): string {
  return [spec.executable, ...spec.args]
    .map((token) => {
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u001f\u007f]/.test(token)) throw new TypeError('control character');
      return /^[A-Za-z0-9_@%+=:,./-]+$/.test(token) ? token : `'${token.replace(/'/g, `'\\''`)}'`;
    })
    .join(' ');
}
