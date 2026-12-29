/**
 * Keyboard shortcut mapping (CDC §14 + Phase 6). Pure: maps a keydown to an
 * app action; the global listener (use-global-shortcuts) runs it. Keys are
 * matched by physical `code` (with Shift held, `key` is "N", "{", … or a
 * layout-specific glyph).
 */

export type ShortcutAction =
  | { type: 'settings' }
  | { type: 'new-project' }
  | { type: 'new-session' }
  | { type: 'palette' }
  | { type: 'new-tab' }
  | { type: 'split'; direction: 'row' | 'column' }
  | { type: 'nth'; n: number }
  | { type: 'step-tab'; delta: 1 | -1 }
  | { type: 'focus-pane'; direction: 'left' | 'right' | 'up' | 'down' }
  | { type: 'clear-terminal' }
  | { type: 'close-pane' }
  | { type: 'open-changes' }
  | { type: 'open-skills' };

import { OS, type Os } from './platform';
import { matchPcShortcut } from './pc-shortcuts';

export type ShortcutEvent = Pick<KeyboardEvent, 'code' | 'key' | 'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey'>;

/** Digit1…Digit9 → 1…9. */
export function digitIndex(event: Pick<KeyboardEvent, 'code'>): number | null {
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : null;
}

const ARROWS: Record<string, 'left' | 'right' | 'up' | 'down'> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

export function matchShortcut(event: ShortcutEvent, os: Os = OS): ShortcutAction | null {
  if (os !== 'mac') return matchPcShortcut(event);
  const { metaKey, shiftKey, altKey, ctrlKey, code } = event;
  if (!metaKey || ctrlKey) return null;

  if (altKey) {
    const direction = !shiftKey ? ARROWS[event.key] : undefined;
    return direction ? { type: 'focus-pane', direction } : null;
  }

  if (shiftKey) {
    switch (code) {
      case 'KeyN':
        return { type: 'new-project' };
      case 'KeyD':
        return { type: 'split', direction: 'column' };
      case 'KeyK':
        return { type: 'clear-terminal' };
      case 'KeyC':
        return { type: 'open-changes' };
      // Shift required: ⌘A (no Shift) stays the terminal's select-all.
      case 'KeyA':
        return { type: 'open-skills' };
      case 'BracketLeft':
        return { type: 'step-tab', delta: -1 };
      case 'BracketRight':
        return { type: 'step-tab', delta: 1 };
      default:
        return null;
    }
  }

  if (event.key === ',') return { type: 'settings' };
  switch (code) {
    case 'KeyN':
      return { type: 'new-session' };
    case 'KeyK':
      return { type: 'palette' };
    case 'KeyT':
      return { type: 'new-tab' };
    case 'KeyD':
      return { type: 'split', direction: 'row' };
    case 'KeyW':
      return { type: 'close-pane' };
    default: {
      const n = digitIndex(event);
      return n !== null ? { type: 'nth', n } : null;
    }
  }
}

/**
 * Keys the terminal must never receive (the window-level listener owns
 * them). Used by TerminalView's xterm key handler.
 */
export function isAppShortcut(event: ShortcutEvent, os: Os = OS): boolean {
  return matchShortcut(event, os) !== null;
}
