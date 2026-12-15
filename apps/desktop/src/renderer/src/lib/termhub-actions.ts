// Relative imports only: unit-tested without the `@renderer` alias.
import type { AppAction } from './app-actions';
import type { Messages } from './i18n/messages';
import { PALETTE_ACTIONS, type PaletteActionId } from './palette-action-list';
import { SHORTCUT_CATALOG, type ShortcutGroup, type ShortcutId } from './shortcut-catalog';

/**
 * TermHub's own actions as listed by Agents › Commands (Agent Intelligence
 * phase 3). Built in the Renderer from the command palette's actions (the
 * single list of runnable actions) and the shortcut catalog (group and keys):
 * nothing is duplicated and nothing here runs an action — the Command Center
 * only describes them; the palette (⌘K) runs them.
 */
export interface TermHubAction {
  /** Stable id in the Command Center: `th.<palette action id>`. */
  id: string;
  actionId: PaletteActionId;
  /** Group of the matching shortcut-catalog entry, else `application`. */
  category: ShortcutGroup;
  /** Palette name, in the interface language. */
  name: string;
  /** Palette search keywords, in the interface language. */
  keywords: string[];
  /** Short description (commands messages), in the interface language. */
  summary: string;
  /** The palette's key hint ('' when the action has no shortcut). */
  shortcut: string;
  /** Shortcut-catalog entry describing the same action, if any. */
  shortcutEntryId: ShortcutId | null;
}

function sameAction(a: AppAction, b: AppAction): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The shortcut-catalog entry of a palette action: same id, else a window-level shortcut running the same action. */
export function shortcutEntryOf(action: { id: string; action: AppAction }): (typeof SHORTCUT_CATALOG)[number] | null {
  return (
    SHORTCUT_CATALOG.find((entry) => entry.id === action.id) ??
    SHORTCUT_CATALOG.find((entry) => entry.source.kind === 'app' && sameAction(entry.source.action, action.action)) ??
    null
  );
}

export function termhubActionId(actionId: PaletteActionId): string {
  return `th.${actionId}`;
}

/** Every palette action, in palette order, with texts from `m` (one language). */
export function buildTermHubActions(m: Pick<Messages, 'search' | 'commands'>): TermHubAction[] {
  return PALETTE_ACTIONS.map((action) => {
    const entry = shortcutEntryOf(action);
    const text = m.search.actions[action.id];
    return {
      id: termhubActionId(action.id),
      actionId: action.id,
      category: entry?.group ?? 'application',
      name: text.name,
      keywords: text.keywords.split(', '),
      summary: m.commands.termhub.descriptions[action.id],
      shortcut: action.shortcut,
      shortcutEntryId: entry?.id ?? null,
    };
  });
}
