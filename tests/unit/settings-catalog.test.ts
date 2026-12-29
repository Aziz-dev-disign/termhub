import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';

import { MAIN_MESSAGES } from '../../apps/desktop/src/main/i18n';
import { buildAppMenuTemplate } from '../../apps/desktop/src/main/menu/app-menu-template';
import { MESSAGES } from '../../apps/desktop/src/renderer/src/lib/i18n/messages';
import {
  SHORTCUT_CATALOG,
  SHORTCUT_GROUPS,
  filterShortcuts,
  shortcutKeyLabel,
  shortcutLabel,
  shortcutNote,
} from '../../apps/desktop/src/renderer/src/lib/shortcut-catalog';
import { matchShortcut } from '../../apps/desktop/src/renderer/src/lib/shortcuts';
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTION_IDS,
  settingsSectionInfo,
  settingsSections,
} from '../../apps/desktop/src/renderer/src/lib/settings-sections';

const EN = MESSAGES.en;
const FR = MESSAGES.fr;

function menuItems(): MenuItemConstructorOptions[] {
  const template = buildAppMenuTemplate({
    appName: 'TermHub',
    m: MAIN_MESSAGES.en.menu,
    isDev: false,
    sendCommand: () => undefined,
    requestQuit: () => undefined,
    platform: 'darwin',
  });
  return template.flatMap((top) => (Array.isArray(top.submenu) ? top.submenu : []));
}

describe('settings sections', () => {
  it('lists the seven sections of the specification, in order', () => {
    expect(settingsSections(EN.settings.sections).map((s) => s.label)).toEqual([
      'General',
      'Appearance',
      'Terminal',
      'Agents & CLI',
      'Workspace & Sessions',
      'Shortcuts',
      'Diagnostics',
    ]);
    expect(new Set(SETTINGS_SECTION_IDS).size).toBe(7);
    expect(settingsSections(FR.settings.sections).map((s) => s.label)).toEqual([
      'Général',
      'Apparence',
      'Terminal',
      'Agents et CLI',
      'Espace de travail et sessions',
      'Raccourcis',
      'Diagnostics',
    ]);
  });

  it('resolves every section and has a valid default', () => {
    for (const id of SETTINGS_SECTION_IDS) {
      expect(settingsSectionInfo(EN.settings.sections, id)).toEqual({ id, ...EN.settings.sections[id] });
    }
    expect(SETTINGS_SECTION_IDS).toContain(DEFAULT_SETTINGS_SECTION);
  });
});

describe('shortcut catalog', () => {
  it('has unique ids and only known groups', () => {
    expect(new Set(SHORTCUT_CATALOG.map((e) => e.id)).size).toBe(SHORTCUT_CATALOG.length);
    for (const entry of SHORTCUT_CATALOG) {
      expect(SHORTCUT_GROUPS).toContain(entry.group);
      expect(entry.keys.length).toBeGreaterThan(0);
      expect(shortcutLabel(EN.shortcuts, entry).length, entry.id).toBeGreaterThan(0);
      expect(shortcutLabel(FR.shortcuts, entry).length, entry.id).toBeGreaterThan(0);
    }
    // Every label / note of the catalog belongs to a real entry.
    const ids = new Set<string>(SHORTCUT_CATALOG.map((e) => e.id));
    for (const id of [...Object.keys(EN.shortcuts.labels), ...Object.keys(EN.shortcuts.notes)]) expect(ids, id).toContain(id);
  });

  it('is localized (labels, notes, groups and word keys)', () => {
    const close = SHORTCUT_CATALOG.find((e) => e.id === 'close-pane');
    expect(close && shortcutLabel(EN.shortcuts, close)).toBe('Close the pane');
    expect(close && shortcutLabel(FR.shortcuts, close)).toBe('Fermer le volet');
    expect(close && shortcutNote(FR.shortcuts, close)).toContain('tmux');
    const palette = SHORTCUT_CATALOG.find((e) => e.id === 'palette');
    expect(palette && shortcutNote(EN.shortcuts, palette)).toBeUndefined();
    expect(shortcutKeyLabel(FR.shortcuts, 'Click')).toBe('Clic');
    expect(shortcutKeyLabel(FR.shortcuts, '⌘')).toBe('⌘');
    expect(filterShortcuts(SHORTCUT_CATALOG, 'volet', FR.shortcuts).map((e) => e.id)).toContain('close-pane');
    expect(filterShortcuts(SHORTCUT_CATALOG, 'onglets et volets', FR.shortcuts).length).toBeGreaterThan(3);
  });

  it('every app shortcut is really handled by matchShortcut with the documented action', () => {
    const appEntries = SHORTCUT_CATALOG.filter((e) => e.source.kind === 'app');
    expect(appEntries.length).toBeGreaterThan(5);
    for (const entry of appEntries) {
      if (entry.source.kind !== 'app') continue;
      expect(matchShortcut(entry.source.probe), entry.id).toEqual(entry.source.action);
    }
  });

  it('documents every action matchShortcut can produce', () => {
    const documented = new Set(
      SHORTCUT_CATALOG.flatMap((e) => (e.source.kind === 'app' ? [e.source.action.type] : [])),
    );
    // close-pane is documented through the native menu item (Cmd+W), which owns the key.
    documented.add('close-pane');
    const all = [
      'settings',
      'new-project',
      'new-session',
      'palette',
      'new-tab',
      'split',
      'nth',
      'step-tab',
      'focus-pane',
      'clear-terminal',
      'close-pane',
      'open-changes',
      'open-skills',
    ];
    for (const type of all) expect(documented, type).toContain(type);
  });

  it('every menu shortcut exists in the native menu (explicit accelerator or role)', () => {
    const items = menuItems();
    for (const entry of SHORTCUT_CATALOG) {
      if (entry.source.kind !== 'menu') continue;
      const { role, accelerator } = entry.source;
      const found = items.some(
        (item) =>
          (accelerator !== undefined && item.accelerator === accelerator) ||
          (role !== undefined && item.role === role && item.accelerator === undefined),
      );
      expect(found, entry.id).toBe(true);
    }
  });

  it('filters by label, note, group and keys, case-insensitively', () => {
    expect(filterShortcuts(SHORTCUT_CATALOG, '', EN.shortcuts)).toHaveLength(SHORTCUT_CATALOG.length);
    expect(filterShortcuts(SHORTCUT_CATALOG, 'SPLIT', EN.shortcuts).map((e) => e.id)).toEqual(['split-row', 'split-column']);
    expect(filterShortcuts(SHORTCUT_CATALOG, 'tmux', EN.shortcuts).map((e) => e.id)).toContain('close-pane');
    expect(filterShortcuts(SHORTCUT_CATALOG, '⇧⌘K', EN.shortcuts).map((e) => e.id)).toEqual(['clear']);
    expect(filterShortcuts(SHORTCUT_CATALOG, 'no such shortcut', EN.shortcuts)).toEqual([]);
  });
});
