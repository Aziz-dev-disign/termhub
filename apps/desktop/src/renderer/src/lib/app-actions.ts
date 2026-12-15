import type { MenuCommand } from '@termhub/shared/constants';

import type { ShortcutAction } from '@renderer/lib/shortcuts';

/**
 * App actions reachable from the keyboard AND from the visible surfaces
 * (native menu, terminal context menu, tab bar, command palette). Every
 * surface runs them through `runAppAction` (use-global-shortcuts), so they
 * share one code path and the same guards as the shortcuts.
 *
 * Beyond the window-level shortcuts: `find` (⌘F is handled inside the focused
 * terminal), `keyboard-shortcuts` (Settings > Shortcuts, no key) and
 * `open-commands` (Agents › Commands: palette and Agents tab only, no key and
 * no menu command — Agent Intelligence phase 3, C11) and `inspect-session`
 * (opens the read-only Inspector of the active session: palette and the
 * Workspace Inspect button only, no key and no menu command — phase 4).
 */
export type AppAction = ShortcutAction | { type: 'find' } | { type: 'keyboard-shortcuts' } | { type: 'open-commands' } | { type: 'inspect-session' };

/** The action a native menu command runs (pure; one per command). */
export function menuCommandAction(command: MenuCommand): AppAction {
  switch (command) {
    case 'close-pane':
      return { type: 'close-pane' };
    case 'settings':
      return { type: 'settings' };
    case 'keyboard-shortcuts':
      return { type: 'keyboard-shortcuts' };
    case 'new-session':
      return { type: 'new-session' };
    case 'new-project':
      return { type: 'new-project' };
    case 'new-tab':
      return { type: 'new-tab' };
    case 'palette':
      return { type: 'palette' };
    case 'split-right':
      return { type: 'split', direction: 'row' };
    case 'split-down':
      return { type: 'split', direction: 'column' };
    case 'next-tab':
      return { type: 'step-tab', delta: 1 };
    case 'previous-tab':
      return { type: 'step-tab', delta: -1 };
    case 'focus-pane-left':
      return { type: 'focus-pane', direction: 'left' };
    case 'focus-pane-right':
      return { type: 'focus-pane', direction: 'right' };
    case 'focus-pane-up':
      return { type: 'focus-pane', direction: 'up' };
    case 'focus-pane-down':
      return { type: 'focus-pane', direction: 'down' };
    case 'find':
      return { type: 'find' };
    case 'clear-terminal':
      return { type: 'clear-terminal' };
    case 'open-changes':
      return { type: 'open-changes' };
    case 'open-skills':
      return { type: 'open-skills' };
  }
}
