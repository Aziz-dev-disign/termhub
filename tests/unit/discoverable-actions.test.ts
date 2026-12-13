import { describe, expect, it } from 'vitest';

import { MAX_PANES_PER_TAB, MENU_COMMANDS, isMenuCommand, type MenuCommand } from '../../packages/shared/src/constants';
import { menuCommandAction } from '../../apps/desktop/src/renderer/src/lib/app-actions';
import { matchShortcut, type ShortcutEvent } from '../../apps/desktop/src/renderer/src/lib/shortcuts';
import {
  makePane,
  makeTab,
  splitBlockedReason,
  splitPaneInTree,
  type LayoutTab,
} from '../../apps/desktop/src/renderer/src/lib/workspace-layout';
import { MESSAGES } from '../../apps/desktop/src/renderer/src/lib/i18n/messages';

const en = MESSAGES.en.workspace;

function cmd(code: string, key: string, mods: { shiftKey?: boolean; altKey?: boolean } = {}): ShortcutEvent {
  return { code, key, metaKey: true, ctrlKey: false, shiftKey: mods.shiftKey ?? false, altKey: mods.altKey ?? false };
}

/** The keydown of each menu command that has a window-level shortcut. */
const SHORTCUT_OF: Partial<Record<MenuCommand, ShortcutEvent>> = {
  'close-pane': cmd('KeyW', 'w'),
  settings: cmd('Comma', ','),
  'new-session': cmd('KeyN', 'n'),
  'new-project': cmd('KeyN', 'N', { shiftKey: true }),
  'new-tab': cmd('KeyT', 't'),
  palette: cmd('KeyK', 'k'),
  'split-right': cmd('KeyD', 'd'),
  'split-down': cmd('KeyD', 'D', { shiftKey: true }),
  'next-tab': cmd('BracketRight', '}', { shiftKey: true }),
  'previous-tab': cmd('BracketLeft', '{', { shiftKey: true }),
  'focus-pane-left': cmd('ArrowLeft', 'ArrowLeft', { altKey: true }),
  'focus-pane-right': cmd('ArrowRight', 'ArrowRight', { altKey: true }),
  'focus-pane-up': cmd('ArrowUp', 'ArrowUp', { altKey: true }),
  'focus-pane-down': cmd('ArrowDown', 'ArrowDown', { altKey: true }),
  'clear-terminal': cmd('KeyK', 'K', { shiftKey: true }),
  'open-changes': cmd('KeyC', 'C', { shiftKey: true }),
  'open-skills': cmd('KeyA', 'A', { shiftKey: true }),
};

describe('menu commands', () => {
  it('runs the same action as the keyboard shortcut', () => {
    for (const [command, probe] of Object.entries(SHORTCUT_OF)) {
      expect(menuCommandAction(command as MenuCommand), command).toEqual(matchShortcut(probe));
    }
  });

  it('maps the commands without a window-level key to their own actions', () => {
    const others = MENU_COMMANDS.filter((c) => !(c in SHORTCUT_OF));
    expect(others.sort()).toEqual(['find', 'keyboard-shortcuts']);
    expect(menuCommandAction('find')).toEqual({ type: 'find' });
    expect(menuCommandAction('keyboard-shortcuts')).toEqual({ type: 'keyboard-shortcuts' });
  });

  it('⇧⌘A opens Agents › Skills without shadowing ⌘A (select-all) or the other ⌘ / ⇧⌘ keys', () => {
    expect(matchShortcut(cmd('KeyA', 'A', { shiftKey: true }))).toEqual({ type: 'open-skills' });
    expect(menuCommandAction('open-skills')).toEqual({ type: 'open-skills' });
    // ⌘A stays the terminal's select-all: not an app shortcut.
    expect(matchShortcut(cmd('KeyA', 'a'))).toBeNull();
    // Option / Control variants are not captured either.
    expect(matchShortcut(cmd('KeyA', 'A', { shiftKey: true, altKey: true }))).toBeNull();
    expect(matchShortcut({ ...cmd('KeyA', 'A', { shiftKey: true }), ctrlKey: true })).toBeNull();
    expect(matchShortcut({ ...cmd('KeyA', 'A', { shiftKey: true }), metaKey: false })).toBeNull();
    // Unchanged neighbours.
    expect(matchShortcut(cmd('KeyC', 'C', { shiftKey: true }))).toEqual({ type: 'open-changes' });
    expect(matchShortcut(cmd('KeyC', 'c'))).toBeNull();
  });

  it('validates a menu:command payload against the closed list', () => {
    for (const command of MENU_COMMANDS) expect(isMenuCommand(command)).toBe(true);
    for (const bad of ['', 'kill-session', 'CLOSE-PANE', 'close-pane ', null, undefined, 1, {}, ['close-pane']]) {
      expect(isMenuCommand(bad), String(bad)).toBe(false);
    }
    expect(new Set(MENU_COMMANDS).size).toBe(MENU_COMMANDS.length);
  });
});

describe('tab bar split controls', () => {
  const pane = (n: number) => makePane(`pane-${n}`, { kind: 'empty' });

  it('are enabled below the pane limit and disabled (with the reason) at it or without a tab', () => {
    let tab: LayoutTab = makeTab('tab-1', pane(1));
    expect(splitBlockedReason(tab, en)).toBeNull();
    for (let n = 2; n <= MAX_PANES_PER_TAB; n++) {
      tab = { ...tab, root: splitPaneInTree(tab.root, `pane-${n - 1}`, n % 2 ? 'row' : 'column', pane(n)) };
    }
    expect(splitBlockedReason(tab, en)).toMatch(new RegExp(`${MAX_PANES_PER_TAB} panes`));
    expect(splitBlockedReason(undefined, en)).toMatch(/No tab/);
    expect(splitBlockedReason(undefined, MESSAGES.fr.workspace)).toMatch(/Aucun onglet/);
  });
});
