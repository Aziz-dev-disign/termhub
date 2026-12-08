/**
 * The seven Settings sections (TERMHUB_SETTINGS_PREFERENCES.md §1), in
 * display order. Pure data: the panel renders the navigation from it.
 */
export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'terminal'
  | 'agents'
  | 'workspace'
  | 'shortcuts'
  | 'diagnostics';

export interface SettingsSectionInfo {
  id: SettingsSectionId;
  label: string;
  description: string;
}

export const SETTINGS_SECTIONS: readonly SettingsSectionInfo[] = [
  { id: 'general', label: 'General', description: 'Global application behavior.' },
  { id: 'appearance', label: 'Appearance', description: 'Visual customization of TermHub and its terminals.' },
  { id: 'terminal', label: 'Terminal', description: 'How terminals behave.' },
  { id: 'agents', label: 'Agents & CLI', description: 'Command-line agents TermHub can start.' },
  { id: 'workspace', label: 'Workspace & Sessions', description: 'Tabs, splits and session behavior.' },
  { id: 'shortcuts', label: 'Shortcuts', description: 'Keyboard shortcuts available in TermHub.' },
  { id: 'diagnostics', label: 'Diagnostics', description: 'Technical information about TermHub and its dependencies.' },
];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'general';

export function settingsSectionInfo(id: SettingsSectionId): SettingsSectionInfo {
  const found = SETTINGS_SECTIONS.find((section) => section.id === id);
  if (!found) throw new Error(`unknown settings section: ${id}`);
  return found;
}
