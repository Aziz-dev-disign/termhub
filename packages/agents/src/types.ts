/**
 * Phase 5 — agent adapters (frozen contract, Tech Lead).
 *
 * Pure Node (no Electron). Each CLI is integrated by an independent adapter;
 * provider details never leak into the session domain. TermHub never installs
 * or authenticates an agent.
 */
import type { AgentCapabilities, AgentInfo, AgentType } from '@termhub/shared';

export type { AgentCapabilities, AgentInfo, AgentType };

/** Executable + separate arguments. Never a shell string. */
export interface CommandSpec {
  /** Absolute path. */
  executable: string;
  args: readonly string[];
}

/**
 * Runs programs somewhere else than this process's machine view (Windows:
 * `wsl.exe -d <distro> --exec`). Executables found through it are Linux
 * paths; this process never stats them.
 */
export interface ExecLauncher {
  file: string;
  prefixArgs: readonly string[];
}

/** Environment used to find and probe executables (the user's login-shell PATH). */
export interface AgentEnvironment {
  /** When set, executables live behind this launcher (WSL): find/probe go through it. */
  launcher?: ExecLauncher;
  /** PATH entries in order (absolute directories). */
  pathDirs: readonly string[];
  /** Full env for probing `--version` / `--help` (PATH included). */
  env: Readonly<Record<string, string>>;
}

export interface AgentStartContext {
  /** Must be the result of a successful detect() (status 'available'). */
  installation: AgentInfo;
  /**
   * Claude: uuid assigned by the caller and passed as `--session-id` when
   * `capabilities.assignSessionId`. Ignored by adapters that cannot assign one.
   */
  assignedSessionId?: string;
}

export type AgentResumeContext =
  | { installation: AgentInfo; mode: 'by-id'; externalSessionId: string }
  | { installation: AgentInfo; mode: 'continue-last' }
  | { installation: AgentInfo; mode: 'picker' };

export interface AgentAdapter {
  readonly agentType: Exclude<AgentType, 'shell'>;
  readonly name: string;
  /** Official installation documentation URL. */
  readonly docsUrl: string;
  /**
   * Finds the executable in `environment.pathDirs`, reads its version and
   * derives capabilities from its own `--help` output (bounded by timeouts).
   * Never throws: failures become status 'missing' | 'unsupported' | 'error'.
   */
  detect(environment: AgentEnvironment): Promise<AgentInfo>;
  /** Throws AgentUnavailableError if installation.status !== 'available'. */
  buildStartCommand(context: AgentStartContext): CommandSpec;
  /**
   * Throws AgentResumeUnsupportedError if the mode is not in the capabilities,
   * AgentUnavailableError if not available, TypeError on an invalid id.
   */
  buildResumeCommand(context: AgentResumeContext): CommandSpec;
  /**
   * Agent Intelligence phase 3: same probes as `detect` (no extra process),
   * also returning the captured top-level `--help` stdout (null when it could
   * not be read). Optional: adapters without it give no local evidence.
   */
  detectDetailed?(environment: AgentEnvironment): Promise<AgentDetection>;
}

/** Phase 3: a detection plus the raw top-level help it read (untrusted text). */
export interface AgentDetection {
  info: AgentInfo;
  help: string | null;
}

/** Login shell of the user (shell adapter, spec §4.1: zsh and bash). */
export interface ShellInfo {
  /** Absolute path, listed in /etc/shells. */
  path: string;
  kind: 'zsh' | 'bash' | 'other';
}

export interface AgentRegistry {
  /** Cached until `refresh` (detection runs the agents' --version/--help). */
  list(options?: { refresh?: boolean }): Promise<AgentInfo[]>;
  /**
   * Phase 3: top-level `--help` captured by the cached detection (runs the
   * detection only if none is cached; never an extra probe). Null when the
   * adapter has no `detectDetailed` or the help could not be read.
   */
  helpText(agentType: Exclude<AgentType, 'shell'>): Promise<string | null>;
  get(agentType: Exclude<AgentType, 'shell'>): AgentAdapter;
  /** Resolved login-shell environment (cached). */
  environment(): Promise<AgentEnvironment>;
  /** The user's configured login shell ($SHELL validated against /etc/shells; fallback /bin/zsh). */
  shell(): Promise<ShellInfo>;
}

/**
 * Renders a CommandSpec as ONE command line to type into the user's login
 * shell (Phase 5 decision). Every token is single-quoted unless it matches
 * [A-Za-z0-9_@%+=:,./-]+ ; tokens containing control characters or NUL
 * throw TypeError. Output never contains a newline.
 */
export type QuoteCommandLine = (spec: CommandSpec) => string;

export class AgentUnavailableError extends Error {
  override readonly name = 'AgentUnavailableError';
}
export class AgentResumeUnsupportedError extends Error {
  override readonly name = 'AgentResumeUnsupportedError';
}
