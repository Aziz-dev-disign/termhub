import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  AgentResumeUnsupportedError,
  AgentUnavailableError,
  type AgentAdapter,
  type AgentCapabilities,
  type AgentInfo,
  type AgentRegistry,
  type CommandSpec,
  type QuoteCommandLine,
} from '@termhub/agents';
import type { AgentLaunch, AgentType } from '@termhub/shared';
import { describeError, type Logger } from '../logger';
import { InvalidRequestError } from './errors';

export type LaunchableAgentType = Exclude<AgentType, 'shell'>;

/** `agentAction` of a restart, minus `none` (nothing is started). */
export type AgentRestartAction = 'resume' | 'continue-last' | 'picker' | 'new';

/** What SessionService needs to start an agent (computed BEFORE creating anything). */
export interface AgentLaunchPlan {
  agentType: LaunchableAgentType;
  /** The launch mode recorded in `agent_sessions.metadata` and events. */
  mode: AgentLaunch['mode'];
  /** One line, every token quoted: typed once into the login shell. Never logged. */
  commandLine: string;
  /** Conversation id to record (null = unknown, never guessed). */
  externalSessionId: string | null;
}

export interface AgentServiceDeps {
  registry: AgentRegistry;
  quoteCommandLine: QuoteCommandLine;
  /** `shell.openExternal` (looked up lazily by the caller; injectable for tests). */
  openExternal: (url: string) => Promise<void>;
  logger: Logger;
  /** Conversation ids assigned by TermHub (Claude `--session-id`). */
  generateId?: () => string;
}

/**
 * The shell has no adapter (nothing to install): Main describes it from the
 * registry's login-shell detection. Fixed https URL (Apple's Terminal guide).
 */
export const SHELL_DOCS_URL = 'https://support.apple.com/guide/terminal/welcome/mac';

const NO_CAPABILITIES: AgentCapabilities = {
  assignSessionId: false,
  resumeById: false,
  continueLast: false,
  resumePicker: false,
};

const STATUS_MESSAGES: Record<Exclude<AgentInfo['status'], 'available'>, string> = {
  missing: 'is not installed or was not found in your login-shell PATH',
  unsupported: 'is installed, but this version lacks an option TermHub needs',
  error: 'was found, but TermHub could not check it (it failed or timed out)',
};

export function isLaunchableAgent(agentType: AgentType): agentType is LaunchableAgentType {
  return agentType !== 'shell';
}

/**
 * Phase 5 — agent registry wiring (one registry, cached detection) and agent
 * command planning. Provider details stay in the adapters (`@termhub/agents`):
 * this service only maps a TermHub launch mode to an adapter call.
 *
 * Rules: TermHub never installs or authenticates an agent; detection output is
 * never logged; command lines and conversation ids are never logged.
 * Errors thrown to the renderer carry fixed, user-safe messages.
 */
export class AgentService {
  private readonly generateId: () => string;
  private readonly log: Logger;

  constructor(private readonly deps: AgentServiceDeps) {
    this.generateId = deps.generateId ?? randomUUID;
    this.log = deps.logger;
  }

  /**
   * `agents:list`: the login shell first, then the agents (cached by the
   * registry until `refresh`).
   */
  async list(options: { refresh?: boolean } = {}): Promise<AgentInfo[]> {
    const [shell, detected] = await Promise.all([
      this.shellInfo(),
      this.deps.registry.list(options.refresh ? { refresh: true } : undefined),
    ]);
    const agents = [shell, ...detected.filter((agent) => agent.agentType !== 'shell')];
    if (options.refresh) {
      this.log.info('agents detected', {
        agents: agents.map((agent) => `${agent.agentType}:${agent.status}`).join(','),
      });
    }
    return agents;
  }

  /**
   * Detection result of an agent that must be `available`. Uses the cache;
   * if the cached status is not available, re-detects ONCE (the user may
   * have just installed it). Otherwise AgentUnavailableError.
   */
  async requireAvailable(agentType: LaunchableAgentType): Promise<AgentInfo> {
    let info = findAgent(await this.deps.registry.list(), agentType);
    if (info?.status !== 'available') {
      info = findAgent(await this.deps.registry.list({ refresh: true }), agentType);
    }
    if (!info) throw new AgentUnavailableError(`${this.adapterName(agentType)} is not available.`);
    if (info.status !== 'available') {
      this.log.info('agent unavailable', { agentType, status: info.status });
      throw new AgentUnavailableError(`${info.name} ${STATUS_MESSAGES[info.status]}. See Settings › Agents.`);
    }
    return info;
  }

  /**
   * New session: the launch requested in the dialog. Synchronous and pure
   * (no tmux, no DB): throws before anything is created.
   */
  planCreate(installation: AgentInfo, launch: AgentLaunch): AgentLaunchPlan {
    switch (launch.mode) {
      case 'new':
        return this.planNew(installation);
      case 'continue-last':
        return this.plan(installation, 'continue-last', { installation, mode: 'continue-last' }, null);
      case 'picker':
        return this.plan(installation, 'picker', { installation, mode: 'picker' }, null);
      case 'resume':
        return this.plan(
          installation,
          'resume',
          { installation, mode: 'by-id', externalSessionId: launch.externalSessionId },
          launch.externalSessionId,
        );
    }
  }

  /**
   * Restart of an agent session. `resume` uses the RECORDED id (none →
   * AgentResumeUnsupportedError); continue-last / picker keep the recorded
   * id (TermHub cannot know which conversation the agent picks); `new`
   * assigns a new id when the agent supports it.
   */
  planRestart(installation: AgentInfo, action: AgentRestartAction, recordedExternalId: string | null): AgentLaunchPlan {
    switch (action) {
      case 'new':
        return this.planNew(installation);
      case 'continue-last':
        return this.plan(installation, 'continue-last', { installation, mode: 'continue-last' }, recordedExternalId);
      case 'picker':
        return this.plan(installation, 'picker', { installation, mode: 'picker' }, recordedExternalId);
      case 'resume':
        if (!recordedExternalId) {
          throw new AgentResumeUnsupportedError(
            'No conversation id is recorded for this session. Use "Continue last conversation" or the conversation picker.',
          );
        }
        return this.plan(
          installation,
          'resume',
          { installation, mode: 'by-id', externalSessionId: recordedExternalId },
          recordedExternalId,
        );
    }
  }

  /**
   * `agents:open-docs`: opens the agent's OFFICIAL install docs. The URL is
   * fixed in Main (adapter constant; shell: registry entry), never taken from
   * the renderer, and must be https.
   */
  async openDocs(agentType: AgentType): Promise<void> {
    const url = isLaunchableAgent(agentType) ? this.deps.registry.get(agentType).docsUrl : SHELL_DOCS_URL;
    if (!isHttpsUrl(url)) throw new InvalidRequestError('No installation guide is available for this agent.');
    this.log.info('opening agent docs', { agentType });
    await this.deps.openExternal(url);
  }

  /** The user's login shell (`$SHELL` validated against /etc/shells; fallback /bin/zsh). */
  private async shellInfo(): Promise<AgentInfo> {
    const base = { agentType: 'shell' as const, name: 'Shell', capabilities: NO_CAPABILITIES, docsUrl: SHELL_DOCS_URL };
    try {
      const shell = await this.deps.registry.shell();
      return {
        ...base,
        name: `Shell (${basename(shell.path)})`,
        status: 'available',
        path: shell.path,
        version: null,
        reason: shell.kind === 'other' ? 'Only zsh and bash are officially supported.' : null,
      };
    } catch (err) {
      this.log.warn('login shell detection failed', { error: describeError(err) });
      return { ...base, status: 'error', path: null, version: null, reason: 'The login shell could not be detected.' };
    }
  }

  private planNew(installation: AgentInfo): AgentLaunchPlan {
    const assignedSessionId = installation.capabilities.assignSessionId ? this.generateId() : undefined;
    const adapter = this.adapter(installation);
    const spec = this.build(installation, () =>
      adapter.buildStartCommand(assignedSessionId ? { installation, assignedSessionId } : { installation }),
    );
    return this.toPlan(installation, 'new', spec, assignedSessionId ?? null);
  }

  private plan(
    installation: AgentInfo,
    mode: AgentLaunch['mode'],
    context: Parameters<AgentAdapter['buildResumeCommand']>[0],
    externalSessionId: string | null,
  ): AgentLaunchPlan {
    const adapter = this.adapter(installation);
    const spec = this.build(installation, () => adapter.buildResumeCommand(context));
    return this.toPlan(installation, mode, spec, externalSessionId);
  }

  private toPlan(
    installation: AgentInfo,
    mode: AgentLaunch['mode'],
    spec: CommandSpec,
    externalSessionId: string | null,
  ): AgentLaunchPlan {
    const agentType = installation.agentType as LaunchableAgentType;
    let commandLine: string;
    try {
      commandLine = this.deps.quoteCommandLine(spec);
    } catch (err) {
      // Only TermHub-controlled tokens reach here (ids are schema-validated).
      this.log.error('agent command line could not be built', { agentType, error: describeError(err) });
      throw new AgentUnavailableError(`${installation.name} cannot be started: its command line is invalid.`);
    }
    return { agentType, mode, commandLine, externalSessionId };
  }

  /** Re-throws adapter errors with fixed user-safe messages. */
  private build(installation: AgentInfo, fn: () => CommandSpec): CommandSpec {
    try {
      return fn();
    } catch (err) {
      if (isNamed(err, AgentResumeUnsupportedError, 'AgentResumeUnsupportedError')) {
        throw new AgentResumeUnsupportedError(
          `${installation.name} (installed version) does not support this way of resuming a conversation.`,
        );
      }
      if (isNamed(err, AgentUnavailableError, 'AgentUnavailableError')) {
        throw new AgentUnavailableError(`${installation.name} is not available.`);
      }
      throw err;
    }
  }

  private adapter(installation: AgentInfo): AgentAdapter {
    if (!isLaunchableAgent(installation.agentType)) throw new TypeError('the shell has no agent adapter');
    return this.deps.registry.get(installation.agentType);
  }

  private adapterName(agentType: LaunchableAgentType): string {
    try {
      return this.deps.registry.get(agentType).name;
    } catch {
      return agentType;
    }
  }
}

function findAgent(agents: readonly AgentInfo[], agentType: AgentType): AgentInfo | undefined {
  return agents.find((agent) => agent.agentType === agentType);
}

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

type ErrorClass = abstract new (...args: never[]) => Error;

/** Name fallback guards against duplicated class identities. */
function isNamed(err: unknown, cls: ErrorClass, name: string): boolean {
  return err instanceof cls || (err instanceof Error && err.name === name);
}
