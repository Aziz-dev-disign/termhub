/**
 * Which palette actions are listed right now. An action that would do nothing
 * in the current state is hidden instead of being listed as a no-op (the
 * menu bar and shortcuts keep the same guards and stay silent).
 */
export interface PaletteActionContext {
  /** A project exists and the database is available. */
  canCreateSession: boolean;
  tabCount: number;
  /** Below the workspace tab limit. */
  canAddTab: boolean;
  /** The active tab can be split (it exists and is below the pane limit). */
  canSplit: boolean;
  /** The active pane shows a mounted terminal. */
  hasActiveTerminal: boolean;
  /** The Workspace view is shown (find only targets it). */
  inWorkspace: boolean;
}

export function isPaletteActionAvailable(id: string, ctx: PaletteActionContext): boolean {
  switch (id) {
    case 'new-session':
      return ctx.canCreateSession;
    case 'new-tab':
      return ctx.canAddTab;
    case 'split-right':
    case 'split-down':
      return ctx.canSplit;
    case 'next-tab':
    case 'previous-tab':
      return ctx.tabCount > 1;
    case 'find':
      return ctx.hasActiveTerminal && ctx.inWorkspace;
    case 'clear-terminal':
      return ctx.hasActiveTerminal;
    default:
      return true;
  }
}
