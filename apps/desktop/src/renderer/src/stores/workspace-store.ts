import { create } from 'zustand';
import type { Unsubscribe, WorkspaceLayout } from '@termhub/shared';
import {
  MAX_PANES_PER_TAB,
  MAX_WORKSPACE_TABS,
  layoutPanes,
  type PaneTarget,
} from '@termhub/shared/constants';

import { getTermHubApi } from '@renderer/lib/termhub-api';
import { resolvePaneTarget, shouldAttach } from '@renderer/lib/pane-state';
import { openTargetFor } from '@renderer/lib/workspace-preferences';
import {
  EMPTY_TARGET,
  activePane,
  allPaneIds,
  canAddTab,
  canSplit,
  findPane,
  findTargetPane,
  firstPaneId,
  liveTabIds,
  makePane,
  makeTab,
  neighborPane,
  normalizeLayout,
  reconcileTargets,
  removePaneFromTree,
  replacePaneTarget,
  setRatioAtPath,
  splitPaneInTree,
  steppedTabId,
  tabAfterClose,
  toSerializedLayout,
  touchRecentTabs,
  type FocusDirection,
  type LayoutState,
  type LayoutTab,
  type SplitDirection,
  type SplitPath,
} from '@renderer/lib/workspace-layout';
import { useGeneralStore } from '@renderer/stores/general-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { forgetPaneSize, paneSizeOf, useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';
import { getMessages } from '@renderer/stores/language-store';

/**
 * Workspace layout (Phase 6): tabs, each holding a binary split tree of 1..4
 * panes; one active tab, one active pane per tab.
 *
 * Terminal rules applied here:
 * - The LIVE tabs (the `liveTabs` most recently shown: Settings > Workspace &
 *   Sessions, 1..LIVE_WORKSPACE_TABS) keep their tmux control clients and
 *   their (hidden) xterms: switching between them is a visibility toggle,
 *   nothing is re-attached. Older tabs are suspended
 *   (detached) and re-attached when shown; the attach snapshot restores
 *   history + screen losslessly.
 * - Closing a pane or a tab DETACHES its client; nothing is ever killed.
 * - Restoring the layout only attaches tmux sessions that are live per the
 *   listing; it never creates, restarts or relaunches anything.
 * - A session (or unlinked tmux session) appears in at most one pane.
 */

export type Placement = 'active-pane' | 'new-tab' | 'split-row' | 'split-column';

export interface OpenSessionOptions {
  placement?: Placement;
}

interface WorkspaceState extends LayoutState {
  /** True once the saved layout was loaded (saving and attaching start then). */
  ready: boolean;
  /** Pane that receives the session created from its picker ("New session…"). */
  createTargetPaneId: string | null;
  /** Bumped when the active pane's terminal should take keyboard focus. */
  focusRequest: number;
  /** Tab ids, most recently shown first (not persisted). The first `liveTabs` (preference) are live. */
  recentTabIds: string[];

  /** Loads the saved layout, keeps panes in line with the listing, saves changes. */
  init: () => Unsubscribe;
  /**
   * Phase 10: reads the saved layout again (after the dev data import
   * replaced the database). Current tabs, if any, win over the saved ones.
   */
  reloadSaved: () => Promise<void>;
  /**
   * Shows `target`. Already in a pane: activates that tab + pane (no
   * duplicate). Else 'active-pane' (default, creates the first tab if none),
   * 'new-tab', or 'split-*' (refused at MAX_PANES_PER_TAB).
   */
  openSession: (target: PaneTarget, opts?: OpenSessionOptions) => Promise<void>;
  /** Default: the active pane. The last pane closes its tab. Detach only. */
  closePane: (paneId?: string) => Promise<void>;
  /** Detach only. */
  closeTab: (tabId: string) => Promise<void>;
  activateTab: (tabId: string) => Promise<void>;
  activatePane: (paneId: string) => void;
  /** Splits the active pane; the new pane is EMPTY (session picker) and becomes active. */
  split: (direction: SplitDirection) => Promise<void>;
  /** New tab with an empty pane (session picker). */
  newTab: () => Promise<void>;
  /** Sets the ratio of the split at `path` in `tabId` (clamped to SPLIT_RATIO bounds). Saved debounced. */
  setRatio: (tabId: string, path: SplitPath, ratio: number) => void;
  /** End of a divider drag: saves the layout now. */
  commitRatio: () => void;
  /** Previous / next tab (wraps). */
  stepTab: (delta: 1 | -1) => Promise<void>;
  /** Activates the nth tab (1-based). Returns false when there is no such tab. */
  activateNthTab: (n: number) => Promise<boolean>;
  /** Moves the active pane in the visible tab (Cmd+Option+Arrow). */
  focusNeighborPane: (direction: FocusDirection) => void;
  /** Explicit Attach / Re-attach of a pane (default: the active pane). */
  attachPane: (paneId?: string) => Promise<void>;
  /** Explicit Detach of a pane (default: the active pane). The pane keeps its session. */
  detachPane: (paneId?: string) => Promise<void>;
  /** "New session…" in a pane's picker: the created session opens in that pane. */
  startCreateInPane: (paneId: string) => void;
  /** Called by the sessions store after a create succeeded. */
  openCreatedSession: (sessionId: string) => Promise<void>;
  /**
   * Where a session opened from the sidebar / palette / a create goes:
   * Settings > Workspace & Sessions > Open sessions in (`invert`: Option
   * held, the other one). A new tab falls back to the active pane when the
   * workspace or the active pane is empty, or the tab limit is reached.
   */
  defaultPlacement: (invert?: boolean) => Placement;
  requestFocus: () => void;
}

const SAVE_DEBOUNCE_MS = 300;

const newId = (): string => crypto.randomUUID();

function layoutOf(state: LayoutState): LayoutState {
  return { tabs: state.tabs, activeTabId: state.activeTabId };
}

function refuse(message: string, code: string): void {
  useTerminalStore.getState().showError({ context: 'session', code, message });
}

export const useWorkspaceStore = create<WorkspaceState>()((set, get) => {
  /** Applies a new layout and keeps the terminal layer's active pane in sync. */
  function apply(next: LayoutState, extra: Partial<WorkspaceState> = {}): void {
    set({
      tabs: next.tabs,
      activeTabId: next.activeTabId,
      recentTabIds: touchRecentTabs(get().recentTabIds, next),
      ...extra,
    });
    useTerminalStore.getState().setActivePane(activePane(next)?.pane.paneId ?? null);
  }

  /**
   * Brings the terminal layer in line with the layout: releases clients of
   * panes that no longer exist, suspends the hidden tabs' clients, attaches
   * the visible tab's live panes. `force` lists panes the user explicitly
   * asked to show (attached even after a Detach / failure).
   */
  async function syncClients(force: readonly string[] = []): Promise<void> {
    const state = get();
    const sessions = useSessionsStore.getState();
    if (!state.ready) return;
    const terminal = useTerminalStore.getState();
    const existing = allPaneIds(state);
    const live = liveTabIds(state.recentTabIds, state, useWorkspacePreferencesStore.getState().preferences.liveTabs);
    const visible = state.tabs.filter((t) => live.has(t.id)).flatMap((t) => layoutPanes(t.root));
    const visibleIds = new Set(visible.map((p) => p.paneId));
    const forced = new Set(force);
    const ops: Promise<void>[] = [];

    for (const [paneId, pane] of Object.entries(terminal.panes)) {
      if (!existing.has(paneId)) {
        ops.push(terminal.releasePane(paneId));
        forgetPaneSize(paneId);
      } else if (!visibleIds.has(paneId) && (pane.client || pane.status === 'attaching')) {
        ops.push(terminal.suspendPane(paneId));
      }
    }

    if (sessions.loaded) {
      for (const pane of visible) {
        const entry = terminal.panes[pane.paneId];
        const resolved = resolvePaneTarget(pane.target, sessions);
        if (resolved.tmuxName !== null && resolved.live === true) {
          if (shouldAttach(entry, resolved.tmuxName, forced.has(pane.paneId))) {
            ops.push(terminal.attachPane(pane.paneId, resolved.tmuxName));
          }
        } else if (entry && entry.sessionName !== resolved.tmuxName) {
          // Pane now empty / showing a non-live session: drop the previous one's client.
          ops.push(terminal.releasePane(pane.paneId));
        }
      }
    }
    await Promise.all(ops);
  }

  /** activeSessionId (sessions store, persisted) follows the active pane. */
  function syncActiveSession(): void {
    if (!get().ready) return;
    const target = activePane(get())?.pane.target;
    useSessionsStore.getState().setActiveSession(target?.kind === 'session' ? target.sessionId : null);
  }

  function reconcileWithListing(): void {
    const sessions = useSessionsStore.getState();
    if (!get().ready || !sessions.loaded) return;
    const tracked = new Set(Object.keys(useTerminalStore.getState().panes));
    const current = layoutOf(get());
    const next = reconcileTargets(
      current,
      {
        sessions: new Map(sessions.sessions.map((s) => [s.id, s.tmuxSessionName])),
        unlinked: new Set(sessions.unlinked.map((u) => u.name)),
        databaseAvailable: sessions.databaseAvailable,
      },
      tracked,
    );
    if (next !== current) apply(next);
  }

  /** Creates a tab holding one pane with `target`, activates it. Returns the pane id or null if refused. */
  function addTab(target: PaneTarget): string | null {
    const state = layoutOf(get());
    if (!canAddTab(state)) {
      refuse(getMessages().workspace.tabLimit(MAX_WORKSPACE_TABS), 'TAB_LIMIT');
      return null;
    }
    const pane = makePane(newId(), target);
    const tab = makeTab(newId(), pane);
    apply({ tabs: [...state.tabs, tab], activeTabId: tab.id });
    return pane.paneId;
  }

  function updateTab(state: LayoutState, tab: LayoutTab): LayoutState {
    return { ...state, tabs: state.tabs.map((t) => (t.id === tab.id ? tab : t)) };
  }

  /** Splits the active pane with a new pane showing `target`. Returns the new pane id or null if refused. */
  function splitActive(direction: SplitDirection, target: PaneTarget): string | null {
    const state = layoutOf(get());
    const current = activePane(state);
    if (!current) return addTab(target);
    if (!canSplit(current.tab)) {
      refuse(getMessages().workspace.paneLimit(MAX_PANES_PER_TAB), 'PANE_LIMIT');
      return null;
    }
    const pane = makePane(newId(), target);
    // The new pane starts with half of the split pane's size (refined once measured).
    const size = paneSizeOf(current.pane.paneId) ?? useTerminalStore.getState().terminalSize;
    useTerminalStore.getState().setPaneSize(pane.paneId, {
      cols: direction === 'row' ? Math.max(2, Math.floor(size.cols / 2) - 1) : size.cols,
      rows: direction === 'column' ? Math.max(1, Math.floor(size.rows / 2) - 1) : size.rows,
    }, 'estimate');
    const root = splitPaneInTree(current.tab.root, current.pane.paneId, direction, pane);
    apply(updateTab(state, { ...current.tab, root, activePaneId: pane.paneId }));
    return pane.paneId;
  }

  async function focusExisting(tabId: string, paneId: string): Promise<void> {
    const state = layoutOf(get());
    const tab = state.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    apply(updateTab({ ...state, activeTabId: tabId }, { ...tab, activePaneId: paneId }), {
      focusRequest: get().focusRequest + 1,
    });
    await syncClients([paneId]);
  }

  /**
   * Persistence: discrete changes (open / close / activate a tab or pane,
   * split, target change) are saved IMMEDIATELY — Main closes the database
   * on quit before the window unloads, so a pending debounce would be lost.
   * Only continuous divider drags are debounced (and flushed on pointer up).
   */
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSaved: string | null = null;
  /** Set by setRatio for the next store update: a drag step, debounced. */
  let continuousChange = false;

  async function saveNow(): Promise<void> {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const api = getTermHubApi();
    if (!api || !get().ready) return;
    const layout: WorkspaceLayout = toSerializedLayout(layoutOf(get()));
    const json = JSON.stringify(layout);
    if (json === lastSaved) return;
    lastSaved = json;
    try {
      const result = await api.workspace.saveLayout({ layout });
      if (!result.ok) lastSaved = null; // retried on the next change
    } catch {
      lastSaved = null;
    }
  }

  function scheduleSave(): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveNow(), SAVE_DEBOUNCE_MS);
  }

  /**
   * `startup`: the launch restore, which honors Settings > General > Restore
   * workspace on startup. When it is off the window starts on an empty
   * workspace; the saved layout is NOT overwritten until the user changes
   * the workspace (nothing saved is deleted up front). Sessions are still
   * listed and reconciled with tmux by the sessions store either way.
   * Without `startup` (explicit reload after the dev data import) the saved
   * layout is always read.
   */
  async function restore(startup: boolean): Promise<void> {
    const api = getTermHubApi();
    let next: LayoutState = { tabs: [], activeTabId: null };
    const restoreSaved = startup ? (await useGeneralStore.getState().ensureLoaded()).restoreWorkspace : true;
    if (!restoreSaved) {
      // The first save compares with this: an untouched empty workspace is not saved.
      lastSaved = JSON.stringify(toSerializedLayout(next));
    } else if (api) {
      try {
        const result = await api.workspace.get();
        if (result.ok) {
          const { layout, activeSessionId } = result.data;
          if (layout) {
            next = normalizeLayout({ tabs: layout.tabs, activeTabId: layout.activeTabId });
            lastSaved = JSON.stringify(toSerializedLayout(next));
          } else if (activeSessionId !== null) {
            const pane = makePane(newId(), { kind: 'session', sessionId: activeSessionId });
            const tab = makeTab(newId(), pane);
            next = { tabs: [tab], activeTabId: tab.id };
          }
        }
      } catch {
        // Unreadable snapshot: start with an empty workspace (nothing is lost in tmux).
      }
    }
    // Panes opened before the snapshot arrived (e.g. a very early click) win.
    if (get().tabs.length > 0) next = layoutOf(get());
    apply(next, { ready: true });
    reconcileWithListing();
    syncActiveSession();
    await syncClients();
  }

  return {
    tabs: [],
    activeTabId: null,
    ready: false,
    createTargetPaneId: null,
    focusRequest: 0,
    recentTabIds: [],

    reloadSaved: () => restore(false),

    init: () => {
      let disposed = false;
      void restore(true);

      const unsubscribeSessions = useSessionsStore.subscribe((s, prev) => {
        if (disposed) return;
        if (s.dialog === null && prev.dialog !== null && get().createTargetPaneId !== null) {
          set({ createTargetPaneId: null });
        }
        if (s.sessions === prev.sessions && s.unlinked === prev.unlinked && s.loaded === prev.loaded) return;
        reconcileWithListing();
        void syncClients();
      });

      const unsubscribeSelf = useWorkspaceStore.subscribe((s, prev) => {
        if (disposed || !s.ready) return;
        if (s.tabs === prev.tabs && s.activeTabId === prev.activeTabId && s.ready === prev.ready) return;
        if (continuousChange) scheduleSave();
        else void saveNow();
        continuousChange = false;
        syncActiveSession();
      });

      // Settings > Workspace & Sessions > Live tabs, applied live: fewer
      // suspends (detaches) the older tabs' clients, more re-attaches them.
      // Never stops a tmux session.
      const unsubscribePrefs = useWorkspacePreferencesStore.subscribe((s, prev) => {
        if (disposed || s.preferences.liveTabs === prev.preferences.liveTabs) return;
        void syncClients();
      });

      const flush = (): void => void saveNow();
      window.addEventListener('beforeunload', flush);

      return () => {
        disposed = true;
        unsubscribeSessions();
        unsubscribeSelf();
        unsubscribePrefs();
        window.removeEventListener('beforeunload', flush);
        if (saveTimer !== undefined) void saveNow();
      };
    },

    openSession: async (target, opts) => {
      const placement = opts?.placement ?? 'active-pane';
      useUiStore.getState().navigate('workspace');
      const existing = findTargetPane(layoutOf(get()), target);
      if (existing) {
        await focusExisting(existing.tab.id, existing.pane.paneId);
        return;
      }
      let paneId: string | null;
      switch (placement) {
        case 'new-tab':
          paneId = addTab(target);
          break;
        case 'split-row':
          paneId = splitActive('row', target);
          break;
        case 'split-column':
          paneId = splitActive('column', target);
          break;
        case 'active-pane': {
          const state = layoutOf(get());
          const current = activePane(state);
          if (!current) {
            paneId = addTab(target);
          } else {
            paneId = current.pane.paneId;
            const root = replacePaneTarget(current.tab.root, paneId, target);
            apply(updateTab(state, { ...current.tab, root }));
          }
          break;
        }
      }
      if (paneId === null) return;
      set({ focusRequest: get().focusRequest + 1 });
      await syncClients([paneId]);
    },

    closePane: async (paneId) => {
      const state = layoutOf(get());
      const id = paneId ?? activePane(state)?.pane.paneId;
      if (id === undefined) return;
      const found = findPane(state, id);
      if (!found) return;
      const { root, sibling } = removePaneFromTree(found.tab.root, id);
      if (root === null) {
        await get().closeTab(found.tab.id);
        return;
      }
      const activePaneId =
        found.tab.activePaneId === id ? (sibling ? firstPaneId(sibling) : firstPaneId(root)) : found.tab.activePaneId;
      apply(updateTab(state, { ...found.tab, root, activePaneId }), { focusRequest: get().focusRequest + 1 });
      if (get().createTargetPaneId === id) set({ createTargetPaneId: null });
      await syncClients();
    },

    closeTab: async (tabId) => {
      const state = layoutOf(get());
      if (!state.tabs.some((t) => t.id === tabId)) return;
      const tabs = state.tabs.filter((t) => t.id !== tabId);
      const activeTabId = state.activeTabId === tabId ? tabAfterClose(state.tabs, tabId) : state.activeTabId;
      apply({ tabs, activeTabId }, { focusRequest: get().focusRequest + 1 });
      await syncClients();
    },

    activateTab: async (tabId) => {
      const state = layoutOf(get());
      if (!state.tabs.some((t) => t.id === tabId)) return;
      useUiStore.getState().navigate('workspace');
      if (state.activeTabId !== tabId) apply({ ...state, activeTabId: tabId });
      set({ focusRequest: get().focusRequest + 1 });
      await syncClients();
    },

    activatePane: (paneId) => {
      const state = layoutOf(get());
      const found = findPane(state, paneId);
      if (!found) return;
      if (found.tab.activePaneId === paneId && state.activeTabId === found.tab.id) return;
      const tabChanged = state.activeTabId !== found.tab.id;
      apply(updateTab({ ...state, activeTabId: found.tab.id }, { ...found.tab, activePaneId: paneId }));
      if (tabChanged) void syncClients();
    },

    split: async (direction) => {
      useUiStore.getState().navigate('workspace');
      const paneId = splitActive(direction, EMPTY_TARGET);
      if (paneId !== null) set({ focusRequest: get().focusRequest + 1 });
      await syncClients();
    },

    newTab: async () => {
      useUiStore.getState().navigate('workspace');
      if (addTab(EMPTY_TARGET) !== null) set({ focusRequest: get().focusRequest + 1 });
      await syncClients();
    },

    setRatio: (tabId, path, ratio) => {
      const state = layoutOf(get());
      const tab = state.tabs.find((t) => t.id === tabId);
      if (!tab) return;
      const root = setRatioAtPath(tab.root, path, ratio);
      if (root === tab.root) return;
      continuousChange = true;
      apply(updateTab(state, { ...tab, root }));
      continuousChange = false;
    },

    commitRatio: () => {
      void saveNow();
    },

    stepTab: async (delta) => {
      const id = steppedTabId(layoutOf(get()), delta);
      if (id !== null) await get().activateTab(id);
    },

    activateNthTab: async (n) => {
      const tab = get().tabs[n - 1];
      if (!tab) return false;
      await get().activateTab(tab.id);
      return true;
    },

    focusNeighborPane: (direction) => {
      const current = activePane(layoutOf(get()));
      if (!current) return;
      const id = neighborPane(current.tab.root, current.pane.paneId, direction);
      if (id === null) return;
      get().activatePane(id);
      set({ focusRequest: get().focusRequest + 1 });
    },

    attachPane: async (paneId) => {
      const id = paneId ?? activePane(layoutOf(get()))?.pane.paneId;
      if (id === undefined) return;
      const found = findPane(layoutOf(get()), id);
      if (!found) return;
      if (found.tab.id !== get().activeTabId || found.tab.activePaneId !== id) get().activatePane(id);
      await syncClients([id]);
    },

    detachPane: async (paneId) => {
      const id = paneId ?? activePane(layoutOf(get()))?.pane.paneId;
      if (id === undefined) return;
      await useTerminalStore.getState().detachPane(id);
    },

    startCreateInPane: (paneId) => {
      if (!findPane(layoutOf(get()), paneId)) return;
      get().activatePane(paneId);
      set({ createTargetPaneId: paneId });
      const sessions = useSessionsStore.getState();
      sessions.openDialog({ kind: 'new', projectId: useProjectsStore.getState().selectedProjectId });
    },

    openCreatedSession: async (sessionId) => {
      const target: PaneTarget = { kind: 'session', sessionId };
      const paneId = get().createTargetPaneId;
      set({ createTargetPaneId: null });
      const found = paneId !== null ? findPane(layoutOf(get()), paneId) : null;
      if (found && found.pane.target.kind === 'empty' && !findTargetPane(layoutOf(get()), target)) {
        const state = layoutOf(get());
        const root = replacePaneTarget(found.tab.root, found.pane.paneId, target);
        apply(updateTab({ ...state, activeTabId: found.tab.id }, { ...found.tab, root, activePaneId: found.pane.paneId }), {
          focusRequest: get().focusRequest + 1,
        });
        useUiStore.getState().navigate('workspace');
        await syncClients([found.pane.paneId]);
        return;
      }
      await get().openSession(target, { placement: get().defaultPlacement() });
    },

    defaultPlacement: (invert = false) => {
      const { openSessionIn } = useWorkspacePreferencesStore.getState().preferences;
      if (openTargetFor(openSessionIn, invert) === 'current-pane') return 'active-pane';
      // A new tab (it does not replace what the active pane shows), unless
      // the workspace is empty, the active pane is empty, or the tab limit is
      // reached.
      const current = activePane(layoutOf(get()));
      const newTab =
        current !== null && current.pane.target.kind !== 'empty' && get().tabs.length < MAX_WORKSPACE_TABS;
      return newTab ? 'new-tab' : 'active-pane';
    },

    requestFocus: () => set({ focusRequest: get().focusRequest + 1 }),
  };
});
