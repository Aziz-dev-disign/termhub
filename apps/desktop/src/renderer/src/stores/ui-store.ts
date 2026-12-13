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
 * - changes:   READ-ONLY File Changes Explorer of the selected project (Agent Intelligence phase 1).
 * - agents:    Agents › Skills, READ-ONLY Skills Explorer (Agent Intelligence phase 2).
 */
export type View = 'home' | 'workspace' | 'settings' | 'project' | 'changes' | 'agents';

/** Settings lot 2: scope edited by Settings > Appearance > Terminal appearance. */
export type AppearanceScopeSelection =
  | { kind: 'global' }
  | { kind: 'project'; projectId: string }
  | { kind: 'session'; sessionId: string };

interface UiState {
  view: View;
  navigate: (view: View) => void;
  /** Section shown by Settings (kept while the app runs). */
  settingsSection: SettingsSectionId;
  /** Shows Settings, on `section` when given (otherwise the last one shown). */
  openSettings: (section?: SettingsSectionId) => void;
  setSettingsSection: (section: SettingsSectionId) => void;
  appearanceScope: AppearanceScopeSelection;
  setAppearanceScope: (scope: AppearanceScopeSelection) => void;
  /** Shows Settings > Appearance on `scope` (session / project menus). */
  openAppearanceSettings: (scope: AppearanceScopeSelection) => void;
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
  appearanceScope: { kind: 'global' },
  setAppearanceScope: (scope) => set({ appearanceScope: scope }),
  openAppearanceSettings: (scope) => set({ view: 'settings', settingsSection: 'appearance', appearanceScope: scope }),
  paletteOpen: false,
  openPalette: () => set({ paletteOpen: true }),
  closePalette: () => set({ paletteOpen: false }),
}));
