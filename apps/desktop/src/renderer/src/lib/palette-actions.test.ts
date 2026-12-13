import { describe, expect, it } from 'vitest';

import { isPaletteActionAvailable, type PaletteActionContext } from './palette-actions';

const ready: PaletteActionContext = {
  canCreateSession: true,
  tabCount: 2,
  canAddTab: true,
  canSplit: true,
  hasActiveTerminal: true,
  inWorkspace: true,
};

describe('palette action availability', () => {
  it('lists everything when every action applies', () => {
    for (const id of ['new-session', 'new-project', 'new-tab', 'split-right', 'split-down', 'next-tab', 'previous-tab', 'find', 'clear-terminal', 'settings', 'keyboard-shortcuts']) {
      expect(isPaletteActionAvailable(id, ready), id).toBe(true);
    }
  });

  it('hides actions that would do nothing', () => {
    expect(isPaletteActionAvailable('new-session', { ...ready, canCreateSession: false })).toBe(false);
    expect(isPaletteActionAvailable('new-tab', { ...ready, canAddTab: false })).toBe(false);
    expect(isPaletteActionAvailable('split-right', { ...ready, canSplit: false })).toBe(false);
    expect(isPaletteActionAvailable('split-down', { ...ready, canSplit: false })).toBe(false);
    expect(isPaletteActionAvailable('next-tab', { ...ready, tabCount: 1 })).toBe(false);
    expect(isPaletteActionAvailable('previous-tab', { ...ready, tabCount: 0 })).toBe(false);
    expect(isPaletteActionAvailable('find', { ...ready, hasActiveTerminal: false })).toBe(false);
    expect(isPaletteActionAvailable('find', { ...ready, inWorkspace: false })).toBe(false);
    expect(isPaletteActionAvailable('clear-terminal', { ...ready, hasActiveTerminal: false })).toBe(false);
  });

  it('always lists settings, shortcuts and new project', () => {
    const none: PaletteActionContext = { canCreateSession: false, tabCount: 0, canAddTab: false, canSplit: false, hasActiveTerminal: false, inWorkspace: false };
    for (const id of ['settings', 'keyboard-shortcuts', 'new-project', 'open-changes', 'open-skills']) expect(isPaletteActionAvailable(id, none), id).toBe(true);
  });
});
