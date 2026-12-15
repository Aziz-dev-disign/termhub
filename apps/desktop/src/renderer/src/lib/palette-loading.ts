import type { CommandAgent } from '@termhub/shared';

// Relative imports only: unit-tested without the `@renderer` alias.
import { loadStateOf, shouldLoad } from './palette-contract';
import { scopeKeyOf } from './skills-display';

/**
 * Load orchestration of the palette (Phase 5): when it opens (and when the
 * selected project changes while it is open) the agent catalogs and the
 * skills of the current project are listed ONLY IF NOT LOADED. The store
 * status decides (`ready` = loaded, even when the list is empty): never a
 * second read while one runs, never a read after a completed one, an error is
 * retried once per opening. Read-only: the stores only list.
 */

export type StoreStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface PaletteLoadDeps {
  commandsStatus: (agent: CommandAgent) => StoreStatus;
  listCommands: (agent: CommandAgent) => Promise<void>;
  skillsStatus: (projectId: string | null) => StoreStatus;
  listSkills: (projectId: string | null) => Promise<void>;
}

export const PALETTE_COMMAND_AGENTS: readonly CommandAgent[] = ['claude-code', 'codex'];

export interface PaletteLoader {
  /** Call on open and whenever the selected project changes. */
  load: (projectId: string | null) => void;
}

/** One loader per opening of the palette (the retry budget is per opening). */
export function createPaletteLoader(deps: PaletteLoadDeps): PaletteLoader {
  const retried = new Set<string>();
  const inFlight = new Set<string>();

  function start(key: string, status: StoreStatus, run: () => Promise<void>): void {
    if (inFlight.has(key)) return;
    const state = loadStateOf(status);
    if (!shouldLoad(state, retried.has(key))) return;
    if (state === 'error') retried.add(key);
    inFlight.add(key);
    // The stores report their own failures in their status: nothing to log or rethrow.
    void run()
      .catch(() => undefined)
      .finally(() => inFlight.delete(key));
  }

  return {
    load: (projectId) => {
      for (const agent of PALETTE_COMMAND_AGENTS) {
        start(`commands:${agent}`, deps.commandsStatus(agent), () => deps.listCommands(agent));
      }
      start(`skills:${scopeKeyOf(projectId)}`, deps.skillsStatus(projectId), () => deps.listSkills(projectId));
    },
  };
}

/** Status line of one source: loading wins over error (data may still be coming). */
export function sourceLine(statuses: readonly StoreStatus[]): 'loading' | 'error' | null {
  if (statuses.includes('loading')) return 'loading';
  if (statuses.includes('error')) return 'error';
  return null;
}
