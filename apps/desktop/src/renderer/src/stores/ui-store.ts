import { create } from 'zustand';

/**
 * Internal views. Navigation is plain Zustand state, not a router: TermHub is
 * a single-window desktop app with no URLs to deep-link, share or walk
 * through browser history, and the Workspace must stay mounted while hidden
 * (the xterm instance keeps its screen and scrollback), which is simpler to
 * guarantee with explicit state than with route-based mounting.
 *
 * - workspace: the attached tmux terminal (always mounted).
 * - project:   the selected project (header + its saved sessions).
 * - settings:  application settings.
 */
export type View = 'workspace' | 'settings' | 'project';

interface UiState {
  view: View;
  navigate: (view: View) => void;
}

export const useUiStore = create<UiState>()((set) => ({
  view: 'workspace',
  navigate: (view) => set({ view }),
}));
