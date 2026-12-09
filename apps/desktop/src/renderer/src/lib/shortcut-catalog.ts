import type { ShortcutAction, ShortcutEvent } from '@renderer/lib/shortcuts';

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
 */
export type ShortcutGroup = 'Workspace' | 'Tabs & panes' | 'Terminal' | 'Application';

export type ShortcutSource =
  | { kind: 'app'; probe: ShortcutEvent; action: ShortcutAction }
  | { kind: 'menu'; role?: string; accelerator?: string }
  | { kind: 'terminal' }
  /** Other window-level keys (use-global-shortcuts), e.g. Esc in Settings. */
  | { kind: 'window-key' }
  | { kind: 'mouse' };

export interface ShortcutEntry {
  id: string;
  group: ShortcutGroup;
  label: string;
  /** macOS key labels, e.g. ['⌘', 'N']. */
  keys: readonly string[];
  /** Short precision shown under the label. */
  note?: string;
  source: ShortcutSource;
}

function cmd(code: string, key: string, mods: Partial<Pick<ShortcutEvent, 'shiftKey' | 'altKey'>> = {}): ShortcutEvent {
  return { code, key, metaKey: true, ctrlKey: false, shiftKey: mods.shiftKey ?? false, altKey: mods.altKey ?? false };
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ['Workspace', 'Tabs & panes', 'Terminal', 'Application'];

export const SHORTCUT_CATALOG: readonly ShortcutEntry[] = [
  // Workspace
  {
    id: 'palette',
    group: 'Workspace',
    label: 'Search projects, sessions and commands',
    keys: ['⌘', 'K'],
    source: { kind: 'app', probe: cmd('KeyK', 'k'), action: { type: 'palette' } },
  },
  {
    id: 'new-session',
    group: 'Workspace',
    label: 'New session',
    keys: ['⌘', 'N'],
    source: { kind: 'app', probe: cmd('KeyN', 'n'), action: { type: 'new-session' } },
  },
  {
    id: 'new-project',
    group: 'Workspace',
    label: 'New project',
    keys: ['⇧', '⌘', 'N'],
    source: { kind: 'app', probe: cmd('KeyN', 'N', { shiftKey: true }), action: { type: 'new-project' } },
  },
  {
    id: 'settings',
    group: 'Workspace',
    label: 'Open Settings',
    keys: ['⌘', ','],
    source: { kind: 'app', probe: cmd('Comma', ','), action: { type: 'settings' } },
  },
  {
    id: 'leave-settings',
    group: 'Workspace',
    label: 'Leave Settings',
    keys: ['Esc'],
    note: 'Ignored while a dialog is open or a text field has focus.',
    source: { kind: 'window-key' },
  },
  {
    id: 'open-in-pane',
    group: 'Workspace',
    label: 'Open a session the other way',
    keys: ['⌥', 'Click'],
    note: 'A plain click (sidebar, project view, search palette) follows Settings › Workspace & Sessions › Open sessions in (new tab or current pane); ⌥-click (⌥↵ in the search palette) uses the other one.',
    source: { kind: 'mouse' },
  },

  // Tabs & panes
  {
    id: 'new-tab',
    group: 'Tabs & panes',
    label: 'New tab',
    keys: ['⌘', 'T'],
    note: 'Also in File › New Tab, the tab bar (+) and the terminal right-click menu.',
    source: { kind: 'app', probe: cmd('KeyT', 't'), action: { type: 'new-tab' } },
  },
  {
    id: 'nth-tab',
    group: 'Tabs & panes',
    label: 'Go to tab 1…9',
    keys: ['⌘', '1…9'],
    note: 'Without tabs: the nth session of the sidebar.',
    source: { kind: 'app', probe: cmd('Digit1', '1'), action: { type: 'nth', n: 1 } },
  },
  {
    id: 'previous-tab',
    group: 'Tabs & panes',
    label: 'Previous tab',
    keys: ['⇧', '⌘', '['],
    source: { kind: 'app', probe: cmd('BracketLeft', '{', { shiftKey: true }), action: { type: 'step-tab', delta: -1 } },
  },
  {
    id: 'next-tab',
    group: 'Tabs & panes',
    label: 'Next tab',
    keys: ['⇧', '⌘', ']'],
    source: { kind: 'app', probe: cmd('BracketRight', '}', { shiftKey: true }), action: { type: 'step-tab', delta: 1 } },
  },
  {
    id: 'split-row',
    group: 'Tabs & panes',
    label: 'Split the pane side by side',
    keys: ['⌘', 'D'],
    note: 'Also in View › Split Right, the tab bar and the terminal right-click menu.',
    source: { kind: 'app', probe: cmd('KeyD', 'd'), action: { type: 'split', direction: 'row' } },
  },
  {
    id: 'split-column',
    group: 'Tabs & panes',
    label: 'Split the pane top and bottom',
    keys: ['⇧', '⌘', 'D'],
    note: 'Also in View › Split Down, the tab bar and the terminal right-click menu.',
    source: { kind: 'app', probe: cmd('KeyD', 'D', { shiftKey: true }), action: { type: 'split', direction: 'column' } },
  },
  {
    id: 'focus-pane',
    group: 'Tabs & panes',
    label: 'Focus the neighbouring pane',
    keys: ['⌥', '⌘', '←↑↓→'],
    source: {
      kind: 'app',
      probe: cmd('ArrowLeft', 'ArrowLeft', { altKey: true }),
      action: { type: 'focus-pane', direction: 'left' },
    },
  },
  {
    id: 'close-pane',
    group: 'Tabs & panes',
    label: 'Close the pane',
    keys: ['⌘', 'W'],
    note: 'Detaches the view only: the tmux session keeps running. Also in File › Close Pane and the terminal right-click menu.',
    source: { kind: 'menu', accelerator: 'CmdOrCtrl+W' },
  },

  // Terminal
  {
    id: 'find',
    group: 'Terminal',
    label: 'Find in the terminal',
    keys: ['⌘', 'F'],
    source: { kind: 'terminal' },
  },
  {
    id: 'find-next',
    group: 'Terminal',
    label: 'Next / previous match',
    keys: ['⌘', 'G', '/', '⇧', '⌘', 'G'],
    source: { kind: 'terminal' },
  },
  {
    id: 'copy',
    group: 'Terminal',
    label: 'Copy the selection',
    keys: ['⌘', 'C'],
    source: { kind: 'terminal' },
  },
  {
    id: 'paste',
    group: 'Terminal',
    label: 'Paste',
    keys: ['⌘', 'V'],
    source: { kind: 'terminal' },
  },
  {
    id: 'select-all',
    group: 'Terminal',
    label: 'Select the whole terminal buffer',
    keys: ['⌘', 'A'],
    source: { kind: 'terminal' },
  },
  {
    id: 'clear',
    group: 'Terminal',
    label: 'Clear the terminal view',
    keys: ['⇧', '⌘', 'K'],
    note: 'Local view only: the tmux history is untouched.',
    source: { kind: 'app', probe: cmd('KeyK', 'K', { shiftKey: true }), action: { type: 'clear-terminal' } },
  },
  {
    id: 'scroll-page',
    group: 'Terminal',
    label: 'Scroll one page',
    keys: ['⇧', 'PageUp', '/', 'PageDown'],
    source: { kind: 'terminal' },
  },
  {
    id: 'scroll-edge',
    group: 'Terminal',
    label: 'Scroll to the top / bottom',
    keys: ['⌘', '↑', '/', '↓'],
    source: { kind: 'terminal' },
  },

  // Application (native menu)
  {
    id: 'quit',
    group: 'Application',
    label: 'Quit TermHub',
    keys: ['⌘', 'Q'],
    note: 'Terminal views are detached; tmux sessions keep running.',
    source: { kind: 'menu', accelerator: 'CmdOrCtrl+Q' },
  },
  {
    id: 'close-window',
    group: 'Application',
    label: 'Close the window',
    keys: ['⇧', '⌘', 'W'],
    note: 'TermHub stays active; sessions keep running.',
    source: { kind: 'menu', accelerator: 'CmdOrCtrl+Shift+W' },
  },
  {
    id: 'hide',
    group: 'Application',
    label: 'Hide TermHub',
    keys: ['⌘', 'H'],
    source: { kind: 'menu', role: 'hide' },
  },
  {
    id: 'minimize',
    group: 'Application',
    label: 'Minimize the window',
    keys: ['⌘', 'M'],
    source: { kind: 'menu', role: 'minimize' },
  },
  {
    id: 'fullscreen',
    group: 'Application',
    label: 'Toggle full screen',
    keys: ['⌃', '⌘', 'F'],
    source: { kind: 'menu', role: 'togglefullscreen' },
  },
];

/** Case-insensitive search on the label, note, group and key labels. */
export function filterShortcuts(entries: readonly ShortcutEntry[], query: string): ShortcutEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter((entry) =>
    [entry.label, entry.note ?? '', entry.group, entry.keys.join(' '), entry.keys.join('')]
      .join('\n')
      .toLowerCase()
      .includes(q),
  );
}
