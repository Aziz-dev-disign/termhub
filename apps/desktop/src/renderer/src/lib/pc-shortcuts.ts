import type { ShortcutAction } from './shortcuts';

/**
 * Windows and Linux shortcuts. A terminal owns the plain Ctrl+letter chords
 * (Ctrl+C interrupts, Ctrl+W deletes a word, Ctrl+K kills a line…), so every
 * app shortcut is Ctrl+Shift+<key> (like Windows Terminal / GNOME Terminal),
 * except Ctrl+, and Ctrl+PageUp/PageDown which a shell never uses. Keys are
 * matched by physical `code`, so they work on AZERTY and other layouts.
 *
 * Pure data + a matcher, unit-tested against the macOS catalog (every action
 * of the macOS table has a PC chord, no chord is used twice).
 */
export interface PcChord {
  code: string;
  /** Ctrl+Shift (true) or Ctrl alone (false). */
  shift: boolean;
}

export interface PcBinding {
  /** The macOS hint this replaces, e.g. '⇧⌘D' (keys of the catalog joined). */
  mac: string;
  chord: PcChord;
  /** Label shown, e.g. 'Ctrl+Shift+E'. */
  label: string;
  action: ShortcutAction;
}

const ctrlShift = (code: string): PcChord => ({ code, shift: true });

const NTH: PcBinding[] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
  mac: `⌘${n}`,
  chord: ctrlShift(`Digit${n}`),
  label: `Ctrl+Shift+${n}`,
  action: { type: 'nth', n },
}));

export const PC_BINDINGS: readonly PcBinding[] = [
  { mac: '⌘K', chord: ctrlShift('KeyP'), label: 'Ctrl+Shift+P', action: { type: 'palette' } },
  { mac: '⌘N', chord: ctrlShift('KeyN'), label: 'Ctrl+Shift+N', action: { type: 'new-session' } },
  { mac: '⇧⌘N', chord: ctrlShift('KeyO'), label: 'Ctrl+Shift+O', action: { type: 'new-project' } },
  { mac: '⇧⌘C', chord: ctrlShift('KeyG'), label: 'Ctrl+Shift+G', action: { type: 'open-changes' } },
  { mac: '⇧⌘A', chord: ctrlShift('KeyS'), label: 'Ctrl+Shift+S', action: { type: 'open-skills' } },
  { mac: '⌘,', chord: { code: 'Comma', shift: false }, label: 'Ctrl+,', action: { type: 'settings' } },
  { mac: '⌘T', chord: ctrlShift('KeyT'), label: 'Ctrl+Shift+T', action: { type: 'new-tab' } },
  { mac: '⇧⌘[', chord: { code: 'PageUp', shift: false }, label: 'Ctrl+PageUp', action: { type: 'step-tab', delta: -1 } },
  { mac: '⇧⌘]', chord: { code: 'PageDown', shift: false }, label: 'Ctrl+PageDown', action: { type: 'step-tab', delta: 1 } },
  { mac: '⌘D', chord: ctrlShift('KeyD'), label: 'Ctrl+Shift+D', action: { type: 'split', direction: 'row' } },
  { mac: '⇧⌘D', chord: ctrlShift('KeyE'), label: 'Ctrl+Shift+E', action: { type: 'split', direction: 'column' } },
  { mac: '⌘W', chord: ctrlShift('KeyW'), label: 'Ctrl+Shift+W', action: { type: 'close-pane' } },
  { mac: '⇧⌘K', chord: ctrlShift('KeyK'), label: 'Ctrl+Shift+K', action: { type: 'clear-terminal' } },
  { mac: '⌥⌘←', chord: ctrlShift('ArrowLeft'), label: 'Ctrl+Shift+←', action: { type: 'focus-pane', direction: 'left' } },
  { mac: '⌥⌘→', chord: ctrlShift('ArrowRight'), label: 'Ctrl+Shift+→', action: { type: 'focus-pane', direction: 'right' } },
  { mac: '⌥⌘↑', chord: ctrlShift('ArrowUp'), label: 'Ctrl+Shift+↑', action: { type: 'focus-pane', direction: 'up' } },
  { mac: '⌥⌘↓', chord: ctrlShift('ArrowDown'), label: 'Ctrl+Shift+↓', action: { type: 'focus-pane', direction: 'down' } },
  ...NTH,
];

export interface PcKeyEvent {
  code: string;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
}

export function matchPcShortcut(event: PcKeyEvent): ShortcutAction | null {
  // AltGr is reported as Ctrl+Alt on Windows: never an app shortcut (it types characters).
  if (!event.ctrlKey || event.metaKey || event.altKey) return null;
  const hit = PC_BINDINGS.find((b) => b.chord.code === event.code && b.chord.shift === event.shiftKey);
  return hit ? hit.action : null;
}

/**
 * Keys of a catalog entry on Windows/Linux, as separate key caps ('Ctrl',
 * 'Shift', 'P'), or null when the shortcut only exists on macOS (hide, Dock…).
 * `macKeys` are the catalog's macOS keys; '/' separates alternatives.
 */
export function pcKeysFor(macKeys: readonly string[]): string[] | null {
  const out: string[] = [];
  let current = '';
  const flush = (): boolean => {
    if (current === '') return true;
    const label = PC_LABELS[current];
    current = '';
    if (label === undefined) return false;
    if (out.length > 0) out.push('/');
    out.push(...label.split('+'));
    return true;
  };
  for (const key of macKeys) {
    if (key === '/') {
      if (!flush()) return null;
    } else current += key;
  }
  if (!flush()) return null;
  return out;
}

/** Non-binding shortcuts (handled by the terminal / mouse): macOS hint -> PC label. */
const EXTRA_LABELS: Readonly<Record<string, string>> = {
  '⌘F': 'Ctrl+Shift+F',
  '⌘G': 'F3',
  '⇧⌘G': 'Shift+F3',
  '⌘C': 'Ctrl+Shift+C',
  '⌘V': 'Ctrl+Shift+V',
  '⌘A': 'Ctrl+Shift+A',
  '⌘↑': 'Ctrl+Home',
  '⌘↓': 'Ctrl+End',
  '⇧⌘W': 'Alt+F4',
  '⌥Click': 'Alt+Click',
  '⌘Click': 'Ctrl+Click',
  '⇧PageUp': 'Shift+PageUp',
  '⇧PageDown': 'Shift+PageDown',
  PageDown: 'Shift+PageDown',
  '↓': 'Ctrl+End',
  Esc: 'Esc',
  '⌘1…9': 'Ctrl+Shift+1…9',
  '⌥⌘←↑↓→': 'Ctrl+Shift+←↑↓→',
};

const PC_LABELS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(PC_BINDINGS.map((b) => [b.mac, b.label])),
  ...EXTRA_LABELS,
};

/** Label of a macOS shortcut hint ('⇧⌘D') on this OS: unchanged on macOS, the PC equivalent elsewhere. */
export function hintFor(macHint: string, os: string): string {
  return os === 'mac' ? macHint : (PC_LABELS[macHint] ?? macHint);
}
