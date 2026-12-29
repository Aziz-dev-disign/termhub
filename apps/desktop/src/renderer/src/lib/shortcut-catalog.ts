import type { shortcuts as ShortcutMessages } from './i18n/messages/en/shortcuts';
import { pcKeysFor } from './pc-shortcuts';
import { OS, type Os } from './platform';
import type { ShortcutAction, ShortcutEvent } from './shortcuts';

/**
 * Read-only catalog of the shortcuts TermHub really implements, shown in
 * Settings > Shortcuts. Each entry says where the key is handled so the unit
 * tests can check it against the real handler:
 * - `app`: the window-level listener (`matchShortcut`); `probe` is a keydown
 *   that must map to `action`.
 * - `menu`: the native menu (`buildAppMenuTemplate`), by role or explicit
 *   accelerator.
 * - `terminal`: handled inside the focused terminal (TerminalView).
 * - `window-key`: another key of the window-level listener (Esc in Settings).
 * - `mouse`: a modifier-click.
 *
 * Do not add an entry for a shortcut that is not implemented.
 *
 * Texts (group names, labels, notes, word keys) live in the `shortcuts`
 * message catalog, by id: this module only holds ids, keys and sources so
 * that it never freezes a language. Relative imports: it is unit-tested
 * without the `@renderer` alias.
 */
export type ShortcutGroup = keyof (typeof ShortcutMessages)['groups'];

/** Texts of the catalog in one language (`useMessages().shortcuts`). */
export type ShortcutTexts = typeof ShortcutMessages;

export type ShortcutId = keyof ShortcutTexts['labels'];

export type ShortcutSource =
  | { kind: 'app'; probe: ShortcutEvent; action: ShortcutAction }
  | { kind: 'menu'; role?: string; accelerator?: string }
  | { kind: 'terminal' }
  /** Other window-level keys (use-global-shortcuts), e.g. Esc in Settings. */
  | { kind: 'window-key' }
  | { kind: 'mouse' };

export interface ShortcutEntry {
  id: ShortcutId;
  group: ShortcutGroup;
  /** macOS key labels, e.g. ['⌘', 'N']; word keys ('Click', 'Esc') are localized at display time. */
  keys: readonly string[];
  source: ShortcutSource;
}

function cmd(code: string, key: string, mods: Partial<Pick<ShortcutEvent, 'shiftKey' | 'altKey'>> = {}): ShortcutEvent {
  return { code, key, metaKey: true, ctrlKey: false, shiftKey: mods.shiftKey ?? false, altKey: mods.altKey ?? false };
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ['workspace', 'tabs', 'terminal', 'application'];

export const SHORTCUT_CATALOG: readonly ShortcutEntry[] = [
  // Workspace
  {
    id: 'palette',
    group: 'workspace',
    keys: ['⌘', 'K'],
    source: { kind: 'app', probe: cmd('KeyK', 'k'), action: { type: 'palette' } },
  },
  {
    id: 'new-session',
    group: 'workspace',
    keys: ['⌘', 'N'],
    source: { kind: 'app', probe: cmd('KeyN', 'n'), action: { type: 'new-session' } },
  },
  {
    id: 'new-project',
    group: 'workspace',
    keys: ['⇧', '⌘', 'N'],
    source: { kind: 'app', probe: cmd('KeyN', 'N', { shiftKey: true }), action: { type: 'new-project' } },
  },
  {
    id: 'open-changes',
    group: 'workspace',
    keys: ['⇧', '⌘', 'C'],
    source: { kind: 'app', probe: cmd('KeyC', 'C', { shiftKey: true }), action: { type: 'open-changes' } },
  },
  {
    id: 'changes-search',
    group: 'workspace',
    keys: ['⌘', 'F'],
    source: { kind: 'window-key' },
  },
  {
    id: 'open-skills',
    group: 'workspace',
    keys: ['⇧', '⌘', 'A'],
    source: { kind: 'app', probe: cmd('KeyA', 'A', { shiftKey: true }), action: { type: 'open-skills' } },
  },
  {
    id: 'skills-search',
    group: 'workspace',
    keys: ['⌘', 'F'],
    source: { kind: 'window-key' },
  },
  {
    id: 'settings',
    group: 'workspace',
    keys: ['⌘', ','],
    source: { kind: 'app', probe: cmd('Comma', ','), action: { type: 'settings' } },
  },
  {
    id: 'leave-settings',
    group: 'workspace',
    keys: ['Esc'],
    source: { kind: 'window-key' },
  },
  {
    id: 'open-in-pane',
    group: 'workspace',
    keys: ['⌥', 'Click'],
    source: { kind: 'mouse' },
  },

  // Tabs & panes
  {
    id: 'new-tab',
    group: 'tabs',
    keys: ['⌘', 'T'],
    source: { kind: 'app', probe: cmd('KeyT', 't'), action: { type: 'new-tab' } },
  },
  {
    id: 'nth-tab',
    group: 'tabs',
    keys: ['⌘', '1…9'],
    source: { kind: 'app', probe: cmd('Digit1', '1'), action: { type: 'nth', n: 1 } },
  },
  {
    id: 'previous-tab',
    group: 'tabs',
    keys: ['⇧', '⌘', '['],
    source: { kind: 'app', probe: cmd('BracketLeft', '{', { shiftKey: true }), action: { type: 'step-tab', delta: -1 } },
  },
  {
    id: 'next-tab',
    group: 'tabs',
    keys: ['⇧', '⌘', ']'],
    source: { kind: 'app', probe: cmd('BracketRight', '}', { shiftKey: true }), action: { type: 'step-tab', delta: 1 } },
  },
  {
    id: 'split-row',
    group: 'tabs',
    keys: ['⌘', 'D'],
    source: { kind: 'app', probe: cmd('KeyD', 'd'), action: { type: 'split', direction: 'row' } },
  },
  {
    id: 'split-column',
    group: 'tabs',
    keys: ['⇧', '⌘', 'D'],
    source: { kind: 'app', probe: cmd('KeyD', 'D', { shiftKey: true }), action: { type: 'split', direction: 'column' } },
  },
  {
    id: 'focus-pane',
    group: 'tabs',
    keys: ['⌥', '⌘', '←↑↓→'],
    source: {
      kind: 'app',
      probe: cmd('ArrowLeft', 'ArrowLeft', { altKey: true }),
      action: { type: 'focus-pane', direction: 'left' },
    },
  },
  {
    id: 'close-pane',
    group: 'tabs',
    keys: ['⌘', 'W'],
    source: { kind: 'menu', accelerator: 'CmdOrCtrl+W' },
  },

  // Terminal
  {
    id: 'find',
    group: 'terminal',
    keys: ['⌘', 'F'],
    source: { kind: 'terminal' },
  },
  {
    id: 'find-next',
    group: 'terminal',
    keys: ['⌘', 'G', '/', '⇧', '⌘', 'G'],
    source: { kind: 'terminal' },
  },
  {
    id: 'copy',
    group: 'terminal',
    keys: ['⌘', 'C'],
    source: { kind: 'terminal' },
  },
  {
    id: 'paste',
    group: 'terminal',
    keys: ['⌘', 'V'],
    source: { kind: 'terminal' },
  },
  {
    id: 'select-all',
    group: 'terminal',
    keys: ['⌘', 'A'],
    source: { kind: 'terminal' },
  },
  {
    id: 'clear',
    group: 'terminal',
    keys: ['⇧', '⌘', 'K'],
    source: { kind: 'app', probe: cmd('KeyK', 'K', { shiftKey: true }), action: { type: 'clear-terminal' } },
  },
  {
    id: 'scroll-page',
    group: 'terminal',
    keys: ['⇧', 'PageUp', '/', 'PageDown'],
    source: { kind: 'terminal' },
  },
  {
    id: 'scroll-edge',
    group: 'terminal',
    keys: ['⌘', '↑', '/', '↓'],
    source: { kind: 'terminal' },
  },

  // Application (native menu)
  {
    id: 'quit',
    group: 'application',
    keys: ['⌘', 'Q'],
    source: { kind: 'menu', accelerator: 'CmdOrCtrl+Q' },
  },
  {
    id: 'close-window',
    group: 'application',
    keys: ['⇧', '⌘', 'W'],
    source: { kind: 'menu', accelerator: 'CmdOrCtrl+Shift+W' },
  },
  {
    id: 'hide',
    group: 'application',
    keys: ['⌘', 'H'],
    source: { kind: 'menu', role: 'hide' },
  },
  {
    id: 'minimize',
    group: 'application',
    keys: ['⌘', 'M'],
    source: { kind: 'menu', role: 'minimize' },
  },
  {
    id: 'fullscreen',
    group: 'application',
    keys: ['⌃', '⌘', 'F'],
    source: { kind: 'menu', role: 'togglefullscreen' },
  },
];

/**
 * Keys of an entry on an OS: the catalog's (macOS) keys on macOS, the PC keys
 * elsewhere, or null when the shortcut only exists on macOS (hide, Dock…).
 */
export function entryKeys(entry: Pick<ShortcutEntry, 'keys'>, os: Os = OS): readonly string[] | null {
  return os === 'mac' ? entry.keys : pcKeysFor(entry.keys);
}

export function shortcutLabel(texts: ShortcutTexts, entry: Pick<ShortcutEntry, 'id'>): string {
  return texts.labels[entry.id];
}

/** Short precision shown under the label, if any. */
export function shortcutNote(texts: ShortcutTexts, entry: Pick<ShortcutEntry, 'id'>): string | undefined {
  const notes: Partial<Record<ShortcutId, string>> = texts.notes;
  return notes[entry.id];
}

/** A key label as shown: word keys are localized, symbols are kept. */
export function shortcutKeyLabel(texts: ShortcutTexts, key: string): string {
  const names: Partial<Record<string, string>> = texts.keyNames;
  return names[key] ?? key;
}

/** Case-insensitive search on the label, note, group and key labels, in the language of `texts`. */
export function filterShortcuts(entries: readonly ShortcutEntry[], query: string, texts: ShortcutTexts): ShortcutEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter((entry) => {
    const keys = (entryKeys(entry) ?? []).map((key) => shortcutKeyLabel(texts, key));
    return [shortcutLabel(texts, entry), shortcutNote(texts, entry) ?? '', texts.groups[entry.group], keys.join(' '), keys.join('')]
      .join('\n')
      .toLowerCase()
      .includes(q);
  });
}
