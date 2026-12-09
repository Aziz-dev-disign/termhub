import {
  MAX_PANES_PER_TAB,
  MAX_WORKSPACE_TABS,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  WORKSPACE_LAYOUT_VERSION,
  layoutPanes,
  paneTargetKey,
  type LayoutNode,
  type LayoutPane,
  type PaneTarget,
} from '@termhub/shared/constants';

import type { Messages } from './i18n/messages';

/**
 * Pure operations on the workspace layout (tabs holding binary split trees of
 * panes). No store, no IPC: every function returns new objects and keeps the
 * invariants of `WorkspaceLayoutSchema` (unique ids, active pane inside its
 * tab, activeTabId null iff no tabs, one pane per session, limits).
 */

export interface LayoutTab {
  id: string;
  root: LayoutNode;
  activePaneId: string;
}

export interface LayoutState {
  tabs: LayoutTab[];
  activeTabId: string | null;
}

/** Shape persisted through `workspace.saveLayout` (matches `WorkspaceLayout`). */
export interface SerializedLayout extends LayoutState {
  version: typeof WORKSPACE_LAYOUT_VERSION;
}

export type SplitDirection = 'row' | 'column';
export type SplitBranch = 'first' | 'second';
/** Path from a tab's root to a split node ([] = the root itself). */
export type SplitPath = readonly SplitBranch[];
export type FocusDirection = 'left' | 'right' | 'up' | 'down';

export const EMPTY_TARGET: PaneTarget = { kind: 'empty' };

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio));
}

export function makePane(paneId: string, target: PaneTarget = EMPTY_TARGET): LayoutPane {
  return { type: 'pane', paneId, target };
}

export function makeTab(tabId: string, pane: LayoutPane): LayoutTab {
  return { id: tabId, root: pane, activePaneId: pane.paneId };
}

export function paneCount(root: LayoutNode): number {
  return layoutPanes(root).length;
}

export function activeTab(state: LayoutState): LayoutTab | null {
  return state.tabs.find((t) => t.id === state.activeTabId) ?? null;
}

export function activePane(state: LayoutState): { tab: LayoutTab; pane: LayoutPane } | null {
  const tab = activeTab(state);
  if (!tab) return null;
  const pane = layoutPanes(tab.root).find((p) => p.paneId === tab.activePaneId);
  return pane ? { tab, pane } : null;
}

export function findPane(state: LayoutState, paneId: string): { tab: LayoutTab; pane: LayoutPane } | null {
  for (const tab of state.tabs) {
    const pane = layoutPanes(tab.root).find((p) => p.paneId === paneId);
    if (pane) return { tab, pane };
  }
  return null;
}

/** The pane showing `target` anywhere in the workspace (empty targets never match). */
export function findTargetPane(state: LayoutState, target: PaneTarget): { tab: LayoutTab; pane: LayoutPane } | null {
  const key = paneTargetKey(target);
  if (key === null) return null;
  for (const tab of state.tabs) {
    const pane = layoutPanes(tab.root).find((p) => paneTargetKey(p.target) === key);
    if (pane) return { tab, pane };
  }
  return null;
}

export function allPaneIds(state: LayoutState): Set<string> {
  return new Set(state.tabs.flatMap((t) => layoutPanes(t.root).map((p) => p.paneId)));
}

/** Replaces the pane `paneId` by a split of [pane, newPane] (`newPane` second). */
export function splitPaneInTree(
  root: LayoutNode,
  paneId: string,
  direction: SplitDirection,
  newPane: LayoutPane,
): LayoutNode {
  if (root.type === 'pane') {
    return root.paneId === paneId ? { type: 'split', direction, ratio: 0.5, first: root, second: newPane } : root;
  }
  const first = splitPaneInTree(root.first, paneId, direction, newPane);
  const second = splitPaneInTree(root.second, paneId, direction, newPane);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/**
 * Removes a pane; its sibling takes the parent split's place. `root` is null
 * when the removed pane was the only one; `sibling` is the subtree that took
 * the place (used to pick the next active pane).
 */
export function removePaneFromTree(
  root: LayoutNode,
  paneId: string,
): { root: LayoutNode | null; sibling: LayoutNode | null } {
  if (root.type === 'pane') return root.paneId === paneId ? { root: null, sibling: null } : { root, sibling: null };
  if (root.first.type === 'pane' && root.first.paneId === paneId) return { root: root.second, sibling: root.second };
  if (root.second.type === 'pane' && root.second.paneId === paneId) return { root: root.first, sibling: root.first };
  const inFirst = removePaneFromTree(root.first, paneId);
  if (inFirst.root !== root.first) {
    return { root: inFirst.root ? { ...root, first: inFirst.root } : root.second, sibling: inFirst.sibling };
  }
  const inSecond = removePaneFromTree(root.second, paneId);
  if (inSecond.root !== root.second) {
    return { root: inSecond.root ? { ...root, second: inSecond.root } : root.first, sibling: inSecond.sibling };
  }
  return { root, sibling: null };
}

export function replacePaneTarget(root: LayoutNode, paneId: string, target: PaneTarget): LayoutNode {
  if (root.type === 'pane') return root.paneId === paneId ? { ...root, target } : root;
  const first = replacePaneTarget(root.first, paneId, target);
  const second = replacePaneTarget(root.second, paneId, target);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/** Sets the ratio of the split at `path` (clamped). Unknown paths leave the tree unchanged. */
export function setRatioAtPath(root: LayoutNode, path: SplitPath, ratio: number): LayoutNode {
  if (root.type !== 'split') return root;
  if (path.length === 0) {
    const clamped = clampRatio(ratio);
    return clamped === root.ratio ? root : { ...root, ratio: clamped };
  }
  const [head, ...rest] = path;
  if (head === 'first') {
    const first = setRatioAtPath(root.first, rest, ratio);
    return first === root.first ? root : { ...root, first };
  }
  const second = setRatioAtPath(root.second, rest, ratio);
  return second === root.second ? root : { ...root, second };
}

export function firstPaneId(node: LayoutNode): string {
  return node.type === 'pane' ? node.paneId : firstPaneId(node.first);
}

/** Tab to activate after `closingId` is closed: the next one on the right, else the left one. */
export function tabAfterClose(tabs: readonly LayoutTab[], closingId: string): string | null {
  const index = tabs.findIndex((t) => t.id === closingId);
  if (index === -1) return null;
  return tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? null;
}

/** Previous / next tab id (wraps around). */
export function steppedTabId(state: LayoutState, delta: 1 | -1): string | null {
  const count = state.tabs.length;
  if (count === 0) return null;
  const index = state.tabs.findIndex((t) => t.id === state.activeTabId);
  const next = ((index === -1 ? 0 : index + delta) % count + count) % count;
  return state.tabs[next]?.id ?? null;
}

export function canSplit(tab: LayoutTab): boolean {
  return paneCount(tab.root) < MAX_PANES_PER_TAB;
}

/**
 * Why the visible split controls (tab bar) are disabled for the active tab,
 * or null when splitting is possible. Without a tab nothing is shown to split.
 */
export function splitBlockedReason(
  tab: LayoutTab | undefined,
  m: Pick<Messages['workspace'], 'noTabToSplit' | 'tabFull'>,
): string | null {
  if (!tab) return m.noTabToSplit;
  if (!canSplit(tab)) return m.tabFull(MAX_PANES_PER_TAB);
  return null;
}

export function canAddTab(state: LayoutState): boolean {
  return state.tabs.length < MAX_WORKSPACE_TABS;
}

export function toSerializedLayout(state: LayoutState): SerializedLayout {
  return {
    version: WORKSPACE_LAYOUT_VERSION,
    tabs: state.tabs,
    activeTabId: state.tabs.length === 0 ? null : state.activeTabId,
  };
}

// ---------------------------------------------------------------------------
// Geometry (pane focus by direction)
// ---------------------------------------------------------------------------

export interface PaneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rectangles of every pane in the unit square, following the split ratios. */
export function paneRects(root: LayoutNode, rect: PaneRect = { x: 0, y: 0, w: 1, h: 1 }): Map<string, PaneRect> {
  if (root.type === 'pane') return new Map([[root.paneId, rect]]);
  const { ratio, direction } = root;
  const [a, b]: [PaneRect, PaneRect] =
    direction === 'row'
      ? [
          { x: rect.x, y: rect.y, w: rect.w * ratio, h: rect.h },
          { x: rect.x + rect.w * ratio, y: rect.y, w: rect.w * (1 - ratio), h: rect.h },
        ]
      : [
          { x: rect.x, y: rect.y, w: rect.w, h: rect.h * ratio },
          { x: rect.x, y: rect.y + rect.h * ratio, w: rect.w, h: rect.h * (1 - ratio) },
        ];
  return new Map([...paneRects(root.first, a), ...paneRects(root.second, b)]);
}

export interface SplitDivider {
  path: SplitBranch[];
  direction: SplitDirection;
  ratio: number;
  /** Rectangle of the whole split node (the divider sits at `ratio` inside it). */
  rect: PaneRect;
}

/** Every split node of a tree with its rectangle in the unit square (for dividers). */
export function splitDividers(
  root: LayoutNode,
  rect: PaneRect = { x: 0, y: 0, w: 1, h: 1 },
  path: SplitBranch[] = [],
): SplitDivider[] {
  if (root.type === 'pane') return [];
  const { ratio, direction } = root;
  const firstRect: PaneRect =
    direction === 'row' ? { ...rect, w: rect.w * ratio } : { ...rect, h: rect.h * ratio };
  const secondRect: PaneRect =
    direction === 'row'
      ? { ...rect, x: rect.x + rect.w * ratio, w: rect.w * (1 - ratio) }
      : { ...rect, y: rect.y + rect.h * ratio, h: rect.h * (1 - ratio) };
  return [
    { path, direction, ratio, rect },
    ...splitDividers(root.first, firstRect, [...path, 'first']),
    ...splitDividers(root.second, secondRect, [...path, 'second']),
  ];
}

const EPSILON = 1e-9;

/** The pane next to `paneId` in `direction` (overlapping on the other axis, nearest first), or null. */
export function neighborPane(root: LayoutNode, paneId: string, direction: FocusDirection): string | null {
  const rects = paneRects(root);
  const from = rects.get(paneId);
  if (!from) return null;
  const horizontal = direction === 'left' || direction === 'right';
  let best: { id: string; distance: number; offset: number } | null = null;
  for (const [id, r] of rects) {
    if (id === paneId) continue;
    const overlaps = horizontal
      ? r.y < from.y + from.h - EPSILON && r.y + r.h > from.y + EPSILON
      : r.x < from.x + from.w - EPSILON && r.x + r.w > from.x + EPSILON;
    if (!overlaps) continue;
    let distance: number;
    switch (direction) {
      case 'left':
        distance = from.x - (r.x + r.w);
        break;
      case 'right':
        distance = r.x - (from.x + from.w);
        break;
      case 'up':
        distance = from.y - (r.y + r.h);
        break;
      case 'down':
        distance = r.y - (from.y + from.h);
        break;
    }
    if (distance < -EPSILON) continue;
    const offset = horizontal ? Math.abs(r.y - from.y) : Math.abs(r.x - from.x);
    if (!best || distance < best.distance - EPSILON || (Math.abs(distance - best.distance) <= EPSILON && offset < best.offset)) {
      best = { id, distance, offset };
    }
  }
  return best?.id ?? null;
}

// ---------------------------------------------------------------------------
// Restore / reconciliation
// ---------------------------------------------------------------------------

function mapPanes(root: LayoutNode, fn: (pane: LayoutPane) => LayoutPane): LayoutNode {
  if (root.type === 'pane') return fn(root);
  const first = mapPanes(root.first, fn);
  const second = mapPanes(root.second, fn);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

/** Applies `fn` to every pane target; returns the same state object when nothing changed. */
export function mapTargets(state: LayoutState, fn: (target: PaneTarget, paneId: string) => PaneTarget): LayoutState {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    const root = mapPanes(tab.root, (pane) => {
      const target = fn(pane.target, pane.paneId);
      if (target === pane.target) return pane;
      changed = true;
      return { ...pane, target };
    });
    return root === tab.root ? tab : { ...tab, root };
  });
  return changed ? { ...state, tabs } : state;
}

/**
 * Defensive normalization of a layout coming from storage (Main validated it
 * already): drops tabs beyond the limit, empties duplicated targets (first
 * occurrence wins) and fixes the active ids.
 */
export function normalizeLayout(state: LayoutState): LayoutState {
  const seen = new Set<string>();
  const tabs = state.tabs
    .filter((tab) => paneCount(tab.root) <= MAX_PANES_PER_TAB)
    .slice(0, MAX_WORKSPACE_TABS)
    .map((tab) => {
      const root = mapPanes(tab.root, (pane) => {
        const key = paneTargetKey(pane.target);
        if (key === null) return pane;
        if (seen.has(key)) return { ...pane, target: EMPTY_TARGET };
        seen.add(key);
        return pane;
      });
      const panes = layoutPanes(root);
      const activePaneId = panes.some((p) => p.paneId === tab.activePaneId) ? tab.activePaneId : firstPaneId(root);
      return root === tab.root && activePaneId === tab.activePaneId ? tab : { ...tab, root, activePaneId };
    });
  const activeTabId = tabs.some((t) => t.id === state.activeTabId) ? state.activeTabId : (tabs[0]?.id ?? null);
  return { tabs, activeTabId };
}

export interface ListingView {
  /** TermHub sessions: id -> tmux name. */
  sessions: ReadonlyMap<string, string>;
  /** Names of the unlinked managed tmux sessions. */
  unlinked: ReadonlySet<string>;
  /** false: the record list is not authoritative (database unavailable). */
  databaseAvailable: boolean;
}

/**
 * Brings pane targets in line with the latest session listing:
 * - a session whose record is gone (deleted) -> empty pane;
 * - an unlinked tmux session that now has a record (adopted) -> that session;
 * - an unlinked tmux session that no longer exists -> empty pane, unless the
 *   pane is tracked by the terminal layer (it then shows "Session ended").
 * Duplicates created by these conversions are emptied.
 */
export function reconcileTargets(state: LayoutState, listing: ListingView, trackedPanes: ReadonlySet<string>): LayoutState {
  const byTmux = new Map<string, string>();
  for (const [id, tmux] of listing.sessions) byTmux.set(tmux, id);
  const converted = mapTargets(state, (target, paneId) => {
    if (target.kind === 'session') {
      return listing.databaseAvailable && !listing.sessions.has(target.sessionId) ? EMPTY_TARGET : target;
    }
    if (target.kind === 'unlinked') {
      const sessionId = byTmux.get(target.tmuxName);
      if (sessionId !== undefined) return { kind: 'session', sessionId };
      if (!listing.unlinked.has(target.tmuxName) && !trackedPanes.has(paneId)) return EMPTY_TARGET;
    }
    return target;
  });
  if (converted === state) return state;
  return normalizeLayout(converted);
}

// ---------------------------------------------------------------------------
// Live tabs (kept mounted + attached in the background)
// ---------------------------------------------------------------------------

/**
 * Most-recently-used order of tab ids after `state` was applied: the active
 * tab first, then the previous order; ids of closed tabs are dropped and
 * tabs never shown are not added (a restored layout only attaches the tab
 * the user sees).
 */
export function touchRecentTabs(recent: readonly string[], state: LayoutState): string[] {
  const existing = new Set(state.tabs.map((t) => t.id));
  const next = recent.filter((id) => existing.has(id) && id !== state.activeTabId);
  if (state.activeTabId !== null && existing.has(state.activeTabId)) next.unshift(state.activeTabId);
  return next;
}

/** Ids of the live tabs: the `limit` most recently used (the active tab always included). */
export function liveTabIds(recent: readonly string[], state: LayoutState, limit: number): Set<string> {
  return new Set(touchRecentTabs(recent, state).slice(0, Math.max(1, limit)));
}
