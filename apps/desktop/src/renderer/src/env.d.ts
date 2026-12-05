/// <reference types="vite/client" />

import type { TermHubApi } from '@termhub/shared';

declare global {
  interface Window {
    /** Narrow, typed API exposed by the preload script via contextBridge. */
    readonly termhub: TermHubApi;
  }
}

export {};
