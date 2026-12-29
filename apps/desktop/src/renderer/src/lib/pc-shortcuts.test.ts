import { describe, expect, it } from 'vitest';
import { PC_BINDINGS, hintFor, matchPcShortcut, pcKeysFor, type PcKeyEvent } from './pc-shortcuts';
import { detectOs } from './platform';
import { SHORTCUT_CATALOG, entryKeys } from './shortcut-catalog';
import { isAppShortcut, matchShortcut } from './shortcuts';

const ev = (code: string, mods: Partial<PcKeyEvent> = {}): PcKeyEvent => ({ code, metaKey: false, shiftKey: false, altKey: false, ctrlKey: true, ...mods });

describe('platform detection', () => {
  it.each([
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron', 'windows'],
    ['Mozilla/5.0 (X11; Linux x86_64) Electron', 'linux'],
  ])('%s -> %s', (ua, os) => expect(detectOs(ua)).toBe(os));
});

describe('PC shortcuts', () => {
  it('never use a plain Ctrl+letter (the terminal owns them), only Ctrl+Shift+x, Ctrl+, and Ctrl+PageUp/Down', () => {
    for (const b of PC_BINDINGS) {
      const ok = b.chord.shift || ['Comma', 'PageUp', 'PageDown'].includes(b.chord.code);
      expect(ok, b.label).toBe(true);
    }
    // The classic shell / readline keys are never intercepted.
    for (const code of ['KeyC', 'KeyD', 'KeyW', 'KeyK', 'KeyA', 'KeyE', 'KeyL', 'KeyR', 'KeyU', 'KeyZ', 'KeyV', 'KeyT', 'KeyN', 'KeyP', 'KeyF', 'KeyB', 'KeyS', 'KeyQ']) {
      expect(matchPcShortcut(ev(code)), `Ctrl+${code}`).toBeNull();
    }
  });

  it('terminal-owned chords are not app shortcuts (copy / paste / find / select all)', () => {
    for (const code of ['KeyC', 'KeyV', 'KeyF', 'KeyA']) expect(matchPcShortcut(ev(code, { shiftKey: true })), code).toBeNull();
  });

  it('no chord is used twice', () => {
    const seen = new Set(PC_BINDINGS.map((b) => `${b.chord.code}/${b.chord.shift}`));
    expect(seen.size).toBe(PC_BINDINGS.length);
  });

  it('AltGr (reported as Ctrl+Alt) and Meta never trigger an app shortcut', () => {
    expect(matchPcShortcut(ev('KeyP', { shiftKey: true, altKey: true }))).toBeNull();
    expect(matchPcShortcut(ev('KeyP', { shiftKey: true, metaKey: true }))).toBeNull();
    expect(matchPcShortcut(ev('KeyP', { ctrlKey: false, shiftKey: true }))).toBeNull();
  });

  it('every action of the macOS table has a PC chord (same actions on both)', () => {
    const macActions = SHORTCUT_CATALOG.flatMap((e) => (e.source.kind === 'app' ? [JSON.stringify(e.source.action)] : []));
    for (const action of macActions) {
      if (JSON.parse(action).type === 'nth') continue;
      expect(PC_BINDINGS.some((b) => JSON.stringify(b.action) === action), action).toBe(true);
    }
    // Digits 1..9 and focus in the four directions.
    expect(PC_BINDINGS.filter((b) => b.action.type === 'nth')).toHaveLength(9);
    expect(PC_BINDINGS.filter((b) => b.action.type === 'focus-pane')).toHaveLength(4);
  });

  it('matchShortcut routes by OS: macOS keeps its Cmd table, others use the PC one', () => {
    const cmdK = { code: 'KeyK', key: 'k', metaKey: true, shiftKey: false, altKey: false, ctrlKey: false };
    expect(matchShortcut(cmdK, 'mac')).toEqual({ type: 'palette' });
    expect(matchShortcut(cmdK, 'windows')).toBeNull();
    const ctrlShiftP = { code: 'KeyP', key: 'P', metaKey: false, shiftKey: true, altKey: false, ctrlKey: true };
    expect(matchShortcut(ctrlShiftP, 'windows')).toEqual({ type: 'palette' });
    expect(matchShortcut(ctrlShiftP, 'linux')).toEqual({ type: 'palette' });
    expect(matchShortcut(ctrlShiftP, 'mac')).toBeNull();
    expect(isAppShortcut(ctrlShiftP, 'windows')).toBe(true);
  });

  it('labels: every catalog entry is shown on PC or deliberately macOS-only', () => {
    const hidden = SHORTCUT_CATALOG.filter((e) => entryKeys(e, 'windows') === null).map((e) => e.id);
    expect(hidden.sort()).toEqual(['fullscreen', 'hide', 'minimize', 'quit']);
    expect(pcKeysFor(['⇧', '⌘', 'D'])).toEqual(['Ctrl', 'Shift', 'E']);
    expect(pcKeysFor(['⌘', 'G', '/', '⇧', '⌘', 'G'])).toEqual(['F3', '/', 'Shift', 'F3']);
    expect(hintFor('⌘K', 'mac')).toBe('⌘K');
    expect(hintFor('⌘K', 'windows')).toBe('Ctrl+Shift+P');
    expect(hintFor('⇧⌘D', 'linux')).toBe('Ctrl+Shift+E');
  });
});
