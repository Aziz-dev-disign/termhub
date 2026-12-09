import type { settings as SettingsMessages } from './i18n/messages/en/settings';

/**
 * The seven Settings sections (TERMHUB_SETTINGS_PREFERENCES.md §1), in
 * display order. Pure data: the panel renders the navigation from it. Labels
 * and descriptions come from the `settings.sections` messages of the current
 * language (relative import: unit-tested without the `@renderer` alias).
 */
export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'terminal'
  | 'agents'
  | 'workspace'
  | 'shortcuts'
  | 'diagnostics';

/** `useMessages().settings.sections`. */
export type SettingsSectionTexts = (typeof SettingsMessages)['sections'];

export interface SettingsSectionInfo {
  id: SettingsSectionId;
  label: string;
  description: string;
}

export const SETTINGS_SECTION_IDS: readonly SettingsSectionId[] = [
  'general',
  'appearance',
  'terminal',
  'agents',
  'workspace',
  'shortcuts',
  'diagnostics',
];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'general';

export function settingsSectionInfo(texts: SettingsSectionTexts, id: SettingsSectionId): SettingsSectionInfo {
  if (!SETTINGS_SECTION_IDS.includes(id)) throw new Error(`unknown settings section: ${id}`);
  return { id, label: texts[id].label, description: texts[id].description };
}

/** Every section, in display order, in the language of `texts`. */
export function settingsSections(texts: SettingsSectionTexts): SettingsSectionInfo[] {
  return SETTINGS_SECTION_IDS.map((id) => settingsSectionInfo(texts, id));
}
