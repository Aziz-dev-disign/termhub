import { makeInfo } from './adapter-common';
import { createClaudeCodeAdapter } from './claude-code';
import { createCodexAdapter } from './codex';
import { detectShell, resolveAgentEnvironment } from './environment';
import type {
  AgentAdapter,
  AgentDetection,
  AgentEnvironment,
  AgentInfo,
  AgentRegistry,
  AgentType,
  ShellInfo,
} from './types';

type AgentKind = Exclude<AgentType, 'shell'>;

export interface CreateAgentRegistryOptions {
  /** Defaults to [Claude Code, Codex] (list order). One adapter per agent type. */
  adapters?: readonly AgentAdapter[];
  /** Defaults to resolveAgentEnvironment() (login-shell PATH). */
  resolveEnvironment?: () => Promise<AgentEnvironment>;
  /** Defaults to detectShell(). */
  detectShell?: () => Promise<ShellInfo>;
}

function cloneInfo(info: AgentInfo): AgentInfo {
  return { ...info, capabilities: { ...info.capabilities } };
}

/**
 * Registry of the agent adapters. Detection (environment + every adapter's
 * `detect`) is cached until `list({ refresh: true })`, which also re-resolves
 * the login-shell environment (the user may have installed an agent).
 * Concurrent calls share the in-flight detection. Never rejects: an adapter
 * that throws despite its contract is reported as status 'error'.
 * Phase 3: the cache also keeps each adapter's top-level `--help` (from
 * `detectDetailed`; null for adapters without it), served by `helpText`.
 */
export function createAgentRegistry(options: CreateAgentRegistryOptions = {}): AgentRegistry {
  const adapters = options.adapters ?? [createClaudeCodeAdapter(), createCodexAdapter()];
  const byType = new Map<AgentKind, AgentAdapter>();
  for (const adapter of adapters) {
    if (byType.has(adapter.agentType)) throw new TypeError(`Duplicate adapter for "${adapter.agentType}"`);
    byType.set(adapter.agentType, adapter);
  }
  const resolveEnvironment = options.resolveEnvironment ?? (() => resolveAgentEnvironment());
  const resolveShell = options.detectShell ?? (() => detectShell());

  let environmentPromise: Promise<AgentEnvironment> | null = null;
  let shellPromise: Promise<ShellInfo> | null = null;
  let detection: Promise<AgentDetection[]> | null = null;

  const environment = (): Promise<AgentEnvironment> => {
    if (!environmentPromise) {
      environmentPromise = resolveEnvironment().catch((error: unknown) => {
        environmentPromise = null;
        throw error;
      });
    }
    return environmentPromise;
  };

  const detectOne = async (adapter: AgentAdapter, env: AgentEnvironment): Promise<AgentDetection> => {
    if (adapter.detectDetailed) return adapter.detectDetailed(env);
    return { info: await adapter.detect(env), help: null };
  };

  const detectAll = async (): Promise<AgentDetection[]> => {
    let env: AgentEnvironment;
    try {
      env = await environment();
    } catch (error) {
      const reason = `Environment resolution failed: ${error instanceof Error ? error.message : String(error)}`;
      return adapters.map((adapter) => ({ info: makeInfo(adapter, { status: 'error', reason }), help: null }));
    }
    return Promise.all(
      adapters.map(async (adapter) => {
        try {
          return await detectOne(adapter, env);
        } catch (error) {
          const info = makeInfo(adapter, {
            status: 'error',
            reason: `Detection failed: ${error instanceof Error ? error.message : String(error)}`,
          });
          return { info, help: null };
        }
      }),
    );
  };

  return {
    async list(listOptions) {
      if (listOptions?.refresh) {
        environmentPromise = null;
        detection = null;
      }
      // detectAll never rejects (environment and adapter failures become 'error').
      detection ??= detectAll();
      return (await detection).map((entry) => cloneInfo(entry.info));
    },
    async helpText(agentType) {
      const index = adapters.findIndex((adapter) => adapter.agentType === agentType);
      if (index < 0) throw new TypeError(`No adapter registered for "${String(agentType)}"`);
      // Never forces a refresh: reuses the cached detection (or the in-flight one).
      detection ??= detectAll();
      return (await detection)[index]?.help ?? null;
    },
    get(agentType) {
      const adapter = byType.get(agentType);
      if (!adapter) throw new TypeError(`No adapter registered for "${String(agentType)}"`);
      return adapter;
    },
    environment,
    shell() {
      if (!shellPromise) {
        shellPromise = resolveShell().catch((error: unknown) => {
          shellPromise = null;
          throw error;
        });
      }
      return shellPromise.then((shell) => ({ ...shell }));
    },
  };
}
