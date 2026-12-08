import { create } from 'zustand';

import { DEFAULT_SETTINGS_SECTION, type SettingsSectionId } from '@renderer/lib/settings-sections';

/**
 * Internal views. Navigation is plain Zustand state, not a router: TermHub is
 * a single-window desktop app with no URLs to deep-link, share or walk
 * through browser history, and the Workspace must stay mounted while hidden
 * (the xterm instance keeps its screen and scrollback), which is simpler to
 * guarantee with explicit state than with route-based mounting.
 *
 * - home:      overview of every project (Phase 11).
 * - workspace: the attached tmux terminal (always mounted).
 * - project:   the selected project (header + its saved sessions).
 * - settings:  application settings.
 */
export type View = 'home' | 'workspace' | 'settings' | 'project';

interface UiState {
  view: View;
  navigate: (view: View) => void;
  /** Section shown by Settings (kept while the app runs). */
  settingsSection: SettingsSectionId;
  /** Shows Settings, on `section` when given (otherwise the last one shown). */
  openSettings: (section?: SettingsSectionId) => void;
  setSettingsSection: (section: SettingsSectionId) => void;
  /** Phase 6: global search palette (Cmd+K). */
  paletteOpen: boolean;
  openPalette: () => void;
  closePalette: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  view: 'workspace',
  navigate: (view) => set({ view }),
  settingsSection: DEFAULT_SETTINGS_SECTION,
  openSettings: (section) => set((state) => ({ view: 'settings', settingsSection: section ?? state.settingsSection })),
  setSettingsSection: (section) => set({ settingsSection: section }),
  paletteOpen: false,
  openPalette: () => set({ paletteOpen: true }),
  closePalette: () => set({ paletteOpen: false }),
}));
