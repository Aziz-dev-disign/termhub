/**
 * Actions of the mounted terminals, by pane id, so app-level shortcuts and
 * the workspace can act on the ACTIVE pane's xterm (clear, focus) without
 * holding a reference to it. Each TerminalView registers on mount and
 * unregisters on unmount (no stale handle survives its xterm).
 */
export interface TerminalActions {
  focus: () => void;
  clear: () => void;
  /** True when keyboard focus is inside this terminal. */
  hasFocus: () => boolean;
}

const registry = new Map<string, TerminalActions>();

export function registerTerminal(paneId: string, actions: TerminalActions): () => void {
  registry.set(paneId, actions);
  return () => {
    if (registry.get(paneId) === actions) registry.delete(paneId);
  };
}

export function terminalActions(paneId: string | null): TerminalActions | undefined {
  return paneId === null ? undefined : registry.get(paneId);
}

/**
 * Approximate size of one terminal cell in CSS pixels, measured by the last
 * fitted terminal. Used to estimate the attach size of a pane that has no
 * terminal yet (the view fits and resizes tmux right after anyway).
 */
let cellSize = { width: 7.8, height: 15 };

export function setCellSize(width: number, height: number): void {
  if (width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)) cellSize = { width, height };
}

export function estimateTerminalSize(widthPx: number, heightPx: number): { cols: number; rows: number } {
  return {
    cols: Math.max(2, Math.floor(widthPx / cellSize.width)),
    rows: Math.max(1, Math.floor(heightPx / cellSize.height)),
  };
}
