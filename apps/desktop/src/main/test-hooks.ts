import { isAbsolute } from 'node:path';
import { DISABLE_FALLBACK_ENV, EXTRA_PATH_ENV } from '@termhub/agents';
import { GIT_PATH_ENV } from '@termhub/git';

/** Test-only hook: absolute path of the tmux executable. */
export const TMUX_PATH_ENV = 'TERMHUB_TMUX_PATH';
/** Test-only hook (Phase 10): absolute path of the database offered by "Import from the development version". */
export const IMPORT_SOURCE_ENV = 'TERMHUB_IMPORT_SOURCE';

/**
 * Every `TERMHUB_*` variable read by TermHub, apart from TERMHUB_TMUX_SOCKET
 * (config.ts: honoured in all builds, it only isolates). Each is test-only.
 */
export const TEST_HOOK_ENV_NAMES = [
  TMUX_PATH_ENV,
  GIT_PATH_ENV,
  EXTRA_PATH_ENV,
  DISABLE_FALLBACK_ENV,
  IMPORT_SOURCE_ENV,
] as const;

/**
 * Test hooks, read ONCE at startup and passed explicitly to the services
 * (packages never read them from process.env on their own in the app).
 * Phase 10 (L5): all of them are ignored when the app is packaged.
 */
export interface TestHooks {
  /** TERMHUB_TMUX_PATH (validated later by resolveExplicitTmuxPath: invalid -> TMUX_NOT_FOUND). */
  tmuxPath?: string;
  /** TERMHUB_GIT_PATH (validated by locateGit: invalid -> Git unavailable). */
  gitPath?: string;
  /** TERMHUB_AGENT_DISABLE_FALLBACK=1: no Codex lookup in the ChatGPT app bundle. */
  agentDisableFallback: boolean;
  /** TERMHUB_IMPORT_SOURCE, only when absolute. */
  importSource?: string;
}

function nonEmpty(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

export function readTestHooks(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): TestHooks {
  if (isPackaged) return { agentDisableFallback: false };
  const tmuxPath = nonEmpty(env, TMUX_PATH_ENV);
  const gitPath = nonEmpty(env, GIT_PATH_ENV);
  const importSource = nonEmpty(env, IMPORT_SOURCE_ENV);
  return {
    ...(tmuxPath !== undefined ? { tmuxPath } : {}),
    ...(gitPath !== undefined ? { gitPath } : {}),
    agentDisableFallback: env[DISABLE_FALLBACK_ENV] === '1',
    ...(importSource !== undefined && isAbsolute(importSource) ? { importSource } : {}),
  };
}

/**
 * Base environment of agent detection (login-shell PATH probe). When
 * packaged, every `TERMHUB_*` variable is removed, so that
 * TERMHUB_AGENT_EXTRA_PATH (read by @termhub/agents from this environment)
 * has no effect. Unpackaged: unchanged.
 */
export function agentBaseEnv(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!isPackaged) return env;
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('TERMHUB_')) out[key] = value;
  }
  return out;
}
