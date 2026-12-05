import type { TermHubApi } from '@termhub/shared';

/**
 * Returns the preload API, or null when it is missing (preload failed to
 * load, or the renderer is opened outside Electron). Callers must surface
 * the null case to the user instead of crashing.
 */
export function getTermHubApi(): TermHubApi | null {
  return 'termhub' in window && window.termhub ? window.termhub : null;
}

export const PRELOAD_MISSING_MESSAGE =
  'TermHub preload API is unavailable (window.termhub is missing). The app cannot reach the main process.';
