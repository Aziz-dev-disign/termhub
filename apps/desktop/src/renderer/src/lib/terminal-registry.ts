import { DEFAULT_TERMINAL_APPEARANCE } from './appearance-contract';
import { fontMetricsKey } from './terminal-appearance';

/**
 * Actions of the mounted terminals, by pane id, so app-level shortcuts and
 * the workspace can act on the ACTIVE pane's xterm (clear, focus) without
 * holding a reference to it. Each TerminalView registers on mount and
 * unregisters on unmount (no stale handle survives its xterm).
 */
export interface TerminalActions {
  focus: () => void;
  clear: () => void;
  /** Opens the find bar (as ⌘F in the terminal). */
  find: () => void;
  /**
   * Types text on the prompt as a PASTE (bracketed when the shell asks for it):
   * never runs it, no Enter is sent. Focuses the terminal.
   */
  insert: (text: string) => void;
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
 * Approximate size of one terminal cell in CSS pixels, by font metrics key
 * (`fontMetricsKey`: family, size, weight, line height, letter spacing),
 * measured by the last fitted terminal with those metrics. Used to estimate
 * the attach size of a pane that has no terminal yet. `lastCellSize` (any
 * metrics) is only a rough fallback for metrics never measured.
 */
const cellSizes = new Map<string, { width: number; height: number }>();
let lastCellSize = { width: 7.8, height: 15 };

/**
 * Exact sizes xterm fitted to, by font metrics and container size in CSS
 * pixels. A new pane of the same size and font as an already fitted one
 * (typically a new full tab) gets the EXACT size: the attach snapshot is drawn
 * for the attach size and must equal the size the terminal fits to (a one-row
 * difference loses a line). A different font never reuses another font's sizes.
 */
const fittedSizes = new Map<string, { cols: number; rows: number }>();
const MAX_FITTED_SIZES = 64;
const MAX_METRICS_KEY_LENGTH = 160;
const sizeKey = (metricsKey: string, widthPx: number, heightPx: number): string =>
  `${metricsKey}|${Math.round(widthPx)}x${Math.round(heightPx)}`;
const isSizeKey = (key: string): boolean =>
  key.length <= MAX_METRICS_KEY_LENGTH + 24 && /^[^|]{1,160}\|\d+x\d+$/.test(key);

/**
 * The table survives reloads and relaunches (localStorage of the app origin;
 * font metrics and sizes only): the first terminal after a launch or a
 * renderer crash is then attached at its exact size instead of being
 * re-attached after its first fit. v1 entries (no metrics) were measured with
 * the fixed font of that time, which is the default appearance: they are
 * migrated under its metrics key once.
 */
const FITTED_SIZES_KEY = 'termhub.fittedSizes.v2';
const LEGACY_FITTED_SIZES_KEY = 'termhub.fittedSizes.v1';
const isSize = (v: unknown): v is { cols: number; rows: number } =>
  typeof v === 'object' &&
  v !== null &&
  Number.isInteger((v as { cols: unknown }).cols) &&
  Number.isInteger((v as { rows: unknown }).rows) &&
  (v as { cols: number }).cols > 0 &&
  (v as { rows: number }).rows > 0;

function loadFittedSizes(): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    let raw = storage.getItem(FITTED_SIZES_KEY);
    let prefix = '';
    if (!raw) {
      raw = storage.getItem(LEGACY_FITTED_SIZES_KEY);
      prefix = `${fontMetricsKey(DEFAULT_TERMINAL_APPEARANCE)}|`;
    }
    storage.removeItem(LEGACY_FITTED_SIZES_KEY);
    if (!raw) return;
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return;
    for (const entry of entries.slice(-MAX_FITTED_SIZES)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !isSize(entry[1])) continue;
      const key = `${prefix}${entry[0]}`;
      if (isSizeKey(key)) fittedSizes.set(key, { cols: entry[1].cols, rows: entry[1].rows });
    }
    if (prefix !== '') saveFittedSizes();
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

export function setCellSize(metricsKey: string, width: number, height: number): void {
  if (width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)) {
    lastCellSize = { width, height };
    if (metricsKey.length <= MAX_METRICS_KEY_LENGTH) cellSizes.set(metricsKey, { width, height });
  }
}

/** Records the size xterm fitted to for a container of `widthPx` x `heightPx` with these font metrics. */
export function rememberFit(
  metricsKey: string,
  widthPx: number,
  heightPx: number,
  size: { cols: number; rows: number },
): void {
  if (widthPx <= 0 || heightPx <= 0 || metricsKey.length > MAX_METRICS_KEY_LENGTH || metricsKey.includes('|')) return;
  const key = sizeKey(metricsKey, widthPx, heightPx);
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

export function estimateTerminalSize(
  metricsKey: string,
  widthPx: number,
  heightPx: number,
): { cols: number; rows: number } {
  const known = fittedSizes.get(sizeKey(metricsKey, widthPx, heightPx));
  if (known) return { ...known };
  const cell = cellSizes.get(metricsKey) ?? lastCellSize;
  return {
    cols: Math.max(2, Math.floor(widthPx / cell.width)),
    rows: Math.max(1, Math.floor(heightPx / cell.height)),
  };
}
