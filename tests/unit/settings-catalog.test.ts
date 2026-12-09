import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';

import { buildAppMenuTemplate } from '../../apps/desktop/src/main/menu/app-menu-template';
import {
  SHORTCUT_CATALOG,
  SHORTCUT_GROUPS,
  filterShortcuts,
} from '../../apps/desktop/src/renderer/src/lib/shortcut-catalog';
import { matchShortcut } from '../../apps/desktop/src/renderer/src/lib/shortcuts';
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  settingsSectionInfo,
} from '../../apps/desktop/src/renderer/src/lib/settings-sections';

function menuItems(): MenuItemConstructorOptions[] {
  const template = buildAppMenuTemplate({
    appName: 'TermHub',
    isDev: false,
    sendCommand: () => undefined,
    requestQuit: () => undefined,
  });
  return template.flatMap((top) => (Array.isArray(top.submenu) ? top.submenu : []));
}

describe('settings sections', () => {
  it('lists the seven sections of the specification, in order', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.label)).toEqual([
      'General',
      'Appearance',
      'Terminal',
      'Agents & CLI',
      'Workspace & Sessions',
      'Shortcuts',
      'Diagnostics',
    ]);
    expect(new Set(SETTINGS_SECTIONS.map((s) => s.id)).size).toBe(7);
  });

  it('resolves every section and has a valid default', () => {
    for (const section of SETTINGS_SECTIONS) expect(settingsSectionInfo(section.id)).toBe(section);
    expect(SETTINGS_SECTIONS.some((s) => s.id === DEFAULT_SETTINGS_SECTION)).toBe(true);
  });
});

describe('shortcut catalog', () => {
  it('has unique ids and only known groups', () => {
    expect(new Set(SHORTCUT_CATALOG.map((e) => e.id)).size).toBe(SHORTCUT_CATALOG.length);
    for (const entry of SHORTCUT_CATALOG) {
      expect(SHORTCUT_GROUPS).toContain(entry.group);
      expect(entry.keys.length).toBeGreaterThan(0);
    }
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
    expect(filterShortcuts(SHORTCUT_CATALOG, '')).toHaveLength(SHORTCUT_CATALOG.length);
    expect(filterShortcuts(SHORTCUT_CATALOG, 'SPLIT').map((e) => e.id)).toEqual(['split-row', 'split-column']);
    expect(filterShortcuts(SHORTCUT_CATALOG, 'tmux').map((e) => e.id)).toContain('close-pane');
    expect(filterShortcuts(SHORTCUT_CATALOG, '⇧⌘K').map((e) => e.id)).toEqual(['clear']);
    expect(filterShortcuts(SHORTCUT_CATALOG, 'no such shortcut')).toEqual([]);
  });
});
