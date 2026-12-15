import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eraser,
  FileDiff,
  FolderPlus,
  Keyboard,
  ScanSearch,
  Plus,
  Rows2,
  Settings,
  SquarePlus,
  SquareSlash,
  TextSearch,
  type LucideIcon,
} from 'lucide-react';

// Relative imports only: unit-tested without the `@renderer` alias.
import type { AppAction } from './app-actions';
import type { Messages } from './i18n/messages';

/** Id of a palette action; its name and keywords are `m.search.actions[id]`. */
export type PaletteActionId = keyof Messages['search']['actions'];

export interface PaletteAction {
  id: PaletteActionId;
  /** Key hint shown in the palette ('' when the action has no shortcut). */
  shortcut: string;
  icon: LucideIcon;
  /** Run through `runAppAction`: the same code path as the shortcut. */
  action: AppAction;
}

/**
 * The command palette's actions (components/search/CommandPalette.tsx), in
 * display order. Also the source of the TermHub actions listed by
 * Agents › Commands (lib/termhub-actions.ts), which only DESCRIBES them.
 */
export const PALETTE_ACTIONS = [
  { id: 'new-session', shortcut: '⌘N', icon: SquarePlus, action: { type: 'new-session' } },
  { id: 'new-project', shortcut: '⇧⌘N', icon: FolderPlus, action: { type: 'new-project' } },
  { id: 'new-tab', shortcut: '⌘T', icon: Plus, action: { type: 'new-tab' } },
  { id: 'split-right', shortcut: '⌘D', icon: Columns2, action: { type: 'split', direction: 'row' } },
  { id: 'split-down', shortcut: '⇧⌘D', icon: Rows2, action: { type: 'split', direction: 'column' } },
  { id: 'next-tab', shortcut: '⇧⌘]', icon: ChevronRight, action: { type: 'step-tab', delta: 1 } },
  { id: 'previous-tab', shortcut: '⇧⌘[', icon: ChevronLeft, action: { type: 'step-tab', delta: -1 } },
  { id: 'find', shortcut: '⌘F', icon: TextSearch, action: { type: 'find' } },
  { id: 'clear-terminal', shortcut: '⇧⌘K', icon: Eraser, action: { type: 'clear-terminal' } },
  { id: 'open-changes', shortcut: '⇧⌘C', icon: FileDiff, action: { type: 'open-changes' } },
  { id: 'open-skills', shortcut: '⇧⌘A', icon: Bot, action: { type: 'open-skills' } },
  // No shortcut on purpose (Agent Intelligence phase 3, C11): the palette and the Agents tab only.
  { id: 'open-commands', shortcut: '', icon: SquareSlash, action: { type: 'open-commands' } },
  // No shortcut on purpose (Agent Intelligence phase 4): the palette and the Inspect button only.
  { id: 'inspect-session', shortcut: '', icon: ScanSearch, action: { type: 'inspect-session' } },
  { id: 'settings', shortcut: '⌘,', icon: Settings, action: { type: 'settings' } },
  { id: 'keyboard-shortcuts', shortcut: '', icon: Keyboard, action: { type: 'keyboard-shortcuts' } },
] as const satisfies readonly PaletteAction[];

export type PaletteActionEntry = (typeof PALETTE_ACTIONS)[number];
