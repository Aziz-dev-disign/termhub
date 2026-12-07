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
 * terminal yet.
 */
let cellSize = { width: 7.8, height: 15 };

/**
 * Exact sizes xterm fitted to, by container size in CSS pixels. A new pane
 * of the same size as an already fitted one (typically a new full tab) gets
 * the EXACT size: the attach snapshot is drawn for the attach size and must
 * equal the size the terminal fits to (a one-row difference loses a line).
 */
const fittedSizes = new Map<string, { cols: number; rows: number }>();
const MAX_FITTED_SIZES = 64;
const sizeKey = (widthPx: number, heightPx: number): string => `${Math.round(widthPx)}x${Math.round(heightPx)}`;

/**
 * The table survives reloads and relaunches (localStorage of the app origin;
 * sizes only): the first terminal after a launch or a renderer crash is then
 * attached at its exact size instead of being re-attached after its first fit.
 */
const FITTED_SIZES_KEY = 'termhub.fittedSizes.v1';
const isSize = (v: unknown): v is { cols: number; rows: number } =>
  typeof v === 'object' &&
  v !== null &&
  Number.isInteger((v as { cols: unknown }).cols) &&
  Number.isInteger((v as { rows: unknown }).rows) &&
  (v as { cols: number }).cols > 0 &&
  (v as { rows: number }).rows > 0;

function loadFittedSizes(): void {
  try {
    const raw = globalThis.localStorage?.getItem(FITTED_SIZES_KEY);
    if (!raw) return;
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return;
    for (const entry of entries.slice(-MAX_FITTED_SIZES)) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && /^\d+x\d+$/.test(entry[0]) && isSize(entry[1])) {
        fittedSizes.set(entry[0], { cols: entry[1].cols, rows: entry[1].rows });
      }
    }
  } catch {
    // Unreadable / unavailable storage: estimates only.
  }
}

function saveFittedSizes(): void {
  try {
    globalThis.localStorage?.setItem(FITTED_SIZES_KEY, JSON.stringify([...fittedSizes.entries()]));
  } catch {
    // Storage full / unavailable: the in-memory table still works.
  }
}

loadFittedSizes();

export function setCellSize(width: number, height: number): void {
  if (width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)) cellSize = { width, height };
}

/** Records the size xterm fitted to for a container of `widthPx` x `heightPx`. */
export function rememberFit(widthPx: number, heightPx: number, size: { cols: number; rows: number }): void {
  if (widthPx <= 0 || heightPx <= 0) return;
  const key = sizeKey(widthPx, heightPx);
  const known = fittedSizes.get(key);
  if (known && known.cols === size.cols && known.rows === size.rows && [...fittedSizes.keys()].pop() === key) return;
  fittedSizes.delete(key);
  fittedSizes.set(key, { cols: size.cols, rows: size.rows });
  if (fittedSizes.size > MAX_FITTED_SIZES) {
    const oldest = fittedSizes.keys().next().value;
    if (oldest !== undefined) fittedSizes.delete(oldest);
  }
  saveFittedSizes();
}

export function estimateTerminalSize(widthPx: number, heightPx: number): { cols: number; rows: number } {
  const known = fittedSizes.get(sizeKey(widthPx, heightPx));
  if (known) return { ...known };
  return {
    cols: Math.max(2, Math.floor(widthPx / cellSize.width)),
    rows: Math.max(1, Math.floor(heightPx / cellSize.height)),
  };
}
