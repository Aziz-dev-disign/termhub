import { describe, expect, it } from 'vitest';

import {
  MAX_PANES_PER_TAB,
  MAX_WORKSPACE_TABS,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  WorkspaceLayoutSchema,
  layoutPanes,
  type LayoutNode,
  type TermHubSession,
} from '../../packages/shared/src';
import {
  canAddTab,
  canSplit,
  clampRatio,
  findTargetPane,
  makePane,
  makeTab,
  neighborPane,
  normalizeLayout,
  paneRects,
  reconcileTargets,
  removePaneFromTree,
  replacePaneTarget,
  setRatioAtPath,
  splitDividers,
  splitPaneInTree,
  steppedTabId,
  tabAfterClose,
  toSerializedLayout,
  type LayoutState,
  liveTabIds,
  touchRecentTabs,
} from '../../apps/desktop/src/renderer/src/lib/workspace-layout';
import { paneViewState, resolvePaneTarget, shouldAttach, type PaneClientView } from '../../apps/desktop/src/renderer/src/lib/pane-state';
import { matchShortcut, type ShortcutEvent } from '../../apps/desktop/src/renderer/src/lib/shortcuts';
import { pickerEntries } from '../../apps/desktop/src/renderer/src/lib/session-picker';

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const S3 = '33333333-3333-4333-8333-333333333333';

const session = (id: string, tmux: string, status: TermHubSession['status'] = 'detached'): TermHubSession => ({
  id,
  projectId: 'p',
  name: `name-${tmux}`,
  agentType: 'shell',
  workingDirectory: '/tmp',
  tmuxSessionName: tmux,
  status,
  startup: { mode: 'shell' },
  startupUnreadable: false,
  externalSessionId: null,
  createdAt: 1,
  updatedAt: 1,
  lastActiveAt: null,
});

function expectValid(state: LayoutState): void {
  const parsed = WorkspaceLayoutSchema.safeParse(toSerializedLayout(state));
  expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues)).toBe(true);
}

/** Builds a tab with `n` panes by splitting the last pane repeatedly. */
function tabWith(n: number, prefix = 'p'): LayoutState {
  let root: LayoutNode = makePane(`${prefix}1`);
  for (let i = 2; i <= n; i += 1) {
    root = splitPaneInTree(root, `${prefix}${i - 1}`, i % 2 === 0 ? 'row' : 'column', makePane(`${prefix}${i}`));
  }
  return { tabs: [{ id: `t-${prefix}`, root, activePaneId: `${prefix}${n}` }], activeTabId: `t-${prefix}` };
}

describe('workspace layout tree', () => {
  it('splits a pane into [pane, newPane] with ratio 0.5 and stays schema-valid', () => {
    const tab = makeTab('t1', makePane('a', { kind: 'session', sessionId: S1 }));
    const root = splitPaneInTree(tab.root, 'a', 'row', makePane('b'));
    expect(root).toEqual({
      type: 'split',
      direction: 'row',
      ratio: 0.5,
      first: makePane('a', { kind: 'session', sessionId: S1 }),
      second: makePane('b'),
    });
    expectValid({ tabs: [{ ...tab, root, activePaneId: 'b' }], activeTabId: 't1' });
  });

  it('allows up to MAX_PANES_PER_TAB panes', () => {
    const state = tabWith(MAX_PANES_PER_TAB);
    expect(layoutPanes(state.tabs[0]!.root)).toHaveLength(MAX_PANES_PER_TAB);
    expect(canSplit(state.tabs[0]!)).toBe(false);
    expect(canSplit(tabWith(MAX_PANES_PER_TAB - 1).tabs[0]!)).toBe(true);
    expectValid(state);
  });

  it('removes a pane: the sibling takes its place; the last pane removes the tree', () => {
    const state = tabWith(3);
    const root = state.tabs[0]!.root;
    const { root: after, sibling } = removePaneFromTree(root, 'p2');
    expect(after && layoutPanes(after).map((p) => p.paneId)).toEqual(['p1', 'p3']);
    expect(sibling && layoutPanes(sibling).map((p) => p.paneId)).toEqual(['p3']);
    expectValid({ tabs: [{ id: 't', root: after!, activePaneId: 'p3' }], activeTabId: 't' });

    const single = removePaneFromTree(makePane('x'), 'x');
    expect(single.root).toBeNull();
    const untouched = removePaneFromTree(root, 'nope');
    expect(untouched.root).toBe(root);
  });

  it('clamps ratios to SPLIT_RATIO bounds and leaves unknown paths unchanged', () => {
    expect(clampRatio(0)).toBe(SPLIT_RATIO_MIN);
    expect(clampRatio(1)).toBe(SPLIT_RATIO_MAX);
    expect(clampRatio(Number.NaN)).toBe(0.5);
    const state = tabWith(3);
    const root = state.tabs[0]!.root;
    const top = setRatioAtPath(root, [], 0.01);
    expect(top.type === 'split' && top.ratio).toBe(SPLIT_RATIO_MIN);
    const nested = setRatioAtPath(root, ['second'], 0.99);
    expect(nested.type === 'split' && nested.second.type === 'split' && nested.second.ratio).toBe(SPLIT_RATIO_MAX);
    expect(setRatioAtPath(root, ['first'], 0.3)).toBe(root); // 'first' is a pane
    expectValid({ tabs: [{ ...state.tabs[0]!, root: nested }], activeTabId: state.activeTabId });
  });

  it('finds a target anywhere in the workspace (empty never matches)', () => {
    const state: LayoutState = {
      tabs: [
        makeTab('t1', makePane('a', { kind: 'session', sessionId: S1 })),
        makeTab('t2', makePane('b', { kind: 'unlinked', tmuxName: 'termhub_x' })),
      ],
      activeTabId: 't1',
    };
    expect(findTargetPane(state, { kind: 'session', sessionId: S1 })?.pane.paneId).toBe('a');
    expect(findTargetPane(state, { kind: 'unlinked', tmuxName: 'termhub_x' })?.tab.id).toBe('t2');
    expect(findTargetPane(state, { kind: 'session', sessionId: S2 })).toBeNull();
    expect(findTargetPane(state, { kind: 'empty' })).toBeNull();
  });

  it('replaces a pane target', () => {
    const root = replacePaneTarget(tabWith(2).tabs[0]!.root, 'p2', { kind: 'session', sessionId: S2 });
    expect(layoutPanes(root)[1]!.target).toEqual({ kind: 'session', sessionId: S2 });
  });

  it('picks the next tab after closing (right, else left) and steps with wrap-around', () => {
    const tabs = ['a', 'b', 'c'].map((id) => makeTab(id, makePane(`p${id}`)));
    expect(tabAfterClose(tabs, 'b')).toBe('c');
    expect(tabAfterClose(tabs, 'c')).toBe('b');
    expect(tabAfterClose([tabs[0]!], 'a')).toBeNull();
    expect(steppedTabId({ tabs, activeTabId: 'c' }, 1)).toBe('a');
    expect(steppedTabId({ tabs, activeTabId: 'a' }, -1)).toBe('c');
    expect(steppedTabId({ tabs: [], activeTabId: null }, 1)).toBeNull();
  });

  it('limits tabs to MAX_WORKSPACE_TABS', () => {
    const tabs = Array.from({ length: MAX_WORKSPACE_TABS }, (_, i) => makeTab(`t${i}`, makePane(`p${i}`)));
    expect(canAddTab({ tabs, activeTabId: 't0' })).toBe(false);
    expect(canAddTab({ tabs: tabs.slice(1), activeTabId: 't1' })).toBe(true);
    expectValid({ tabs, activeTabId: 't0' });
  });

  it('serializes an empty workspace with activeTabId null', () => {
    expect(toSerializedLayout({ tabs: [], activeTabId: 'stale' })).toEqual({ version: 1, tabs: [], activeTabId: null });
    expectValid({ tabs: [], activeTabId: null });
  });

  it('normalizes a stored layout: duplicate targets emptied, active ids fixed', () => {
    const state = normalizeLayout({
      tabs: [
        makeTab('t1', makePane('a', { kind: 'session', sessionId: S1 })),
        { id: 't2', root: makePane('b', { kind: 'session', sessionId: S1 }), activePaneId: 'gone' },
      ],
      activeTabId: 'missing',
    });
    expect(state.activeTabId).toBe('t1');
    expect(state.tabs[1]!.activePaneId).toBe('b');
    expect(layoutPanes(state.tabs[1]!.root)[0]!.target).toEqual({ kind: 'empty' });
    expectValid(state);
  });

  it('reconciles targets with the listing (deleted -> empty, adopted -> session, gone unlinked)', () => {
    const state: LayoutState = {
      tabs: [
        {
          id: 't1',
          activePaneId: 'a',
          root: {
            type: 'split',
            direction: 'row',
            ratio: 0.5,
            first: makePane('a', { kind: 'session', sessionId: S1 }),
            second: makePane('b', { kind: 'unlinked', tmuxName: 'termhub_adopted' }),
          },
        },
        makeTab('t2', makePane('c', { kind: 'unlinked', tmuxName: 'termhub_gone' })),
        makeTab('t3', makePane('d', { kind: 'unlinked', tmuxName: 'termhub_seen' })),
      ],
      activeTabId: 't1',
    };
    const listing = {
      sessions: new Map([[S2, 'termhub_adopted']]),
      unlinked: new Set<string>(),
      databaseAvailable: true,
    };
    const next = reconcileTargets(state, listing, new Set(['d']));
    const targets = next.tabs.flatMap((t) => layoutPanes(t.root).map((p) => p.target));
    expect(targets).toEqual([
      { kind: 'empty' },
      { kind: 'session', sessionId: S2 },
      { kind: 'empty' },
      { kind: 'unlinked', tmuxName: 'termhub_seen' }, // tracked: shows "Session ended"
    ]);
    expectValid(next);

    // Database unavailable: records are not authoritative, nothing is emptied.
    const kept = reconcileTargets(state, { ...listing, sessions: new Map(), databaseAvailable: false }, new Set(['c', 'd']));
    expect(layoutPanes(kept.tabs[0]!.root)[0]!.target).toEqual({ kind: 'session', sessionId: S1 });
    // Unchanged -> same object (no store update / save).
    const stable = reconcileTargets(
      { tabs: [makeTab('t', makePane('x', { kind: 'session', sessionId: S3 }))], activeTabId: 't' },
      { sessions: new Map([[S3, 'termhub_s3']]), unlinked: new Set(), databaseAvailable: true },
      new Set(),
    );
    expect(stable.tabs[0]!.root.type).toBe('pane');
  });

  it('computes pane rectangles, dividers and directional neighbors', () => {
    // [ a | [ b / c ] ]
    const root: LayoutNode = {
      type: 'split',
      direction: 'row',
      ratio: 0.4,
      first: makePane('a'),
      second: { type: 'split', direction: 'column', ratio: 0.5, first: makePane('b'), second: makePane('c') },
    };
    const rects = paneRects(root);
    expect(rects.get('a')).toEqual({ x: 0, y: 0, w: 0.4, h: 1 });
    expect(rects.get('c')?.y).toBeCloseTo(0.5);
    expect(splitDividers(root).map((d) => [d.path.join('.'), d.direction])).toEqual([
      ['', 'row'],
      ['second', 'column'],
    ]);
    expect(neighborPane(root, 'a', 'right')).toBe('b');
    expect(neighborPane(root, 'c', 'left')).toBe('a');
    expect(neighborPane(root, 'b', 'down')).toBe('c');
    expect(neighborPane(root, 'c', 'up')).toBe('b');
    expect(neighborPane(root, 'a', 'left')).toBeNull();
    expect(neighborPane(root, 'b', 'up')).toBeNull();
  });
});

describe('pane state', () => {
  const listing = {
    sessions: [session(S1, 'termhub_live'), session(S2, 'termhub_dead', 'process_exited')],
    unlinked: [{ name: 'termhub_u', createdAt: 1, attachedClients: 0, windows: 1 }],
    loaded: true,
  };
  const client = (patch: Partial<PaneClientView>): PaneClientView => ({
    sessionName: 'termhub_live',
    client: null,
    status: 'idle',
    suspended: false,
    ...patch,
  });

  it('resolves targets against the listing', () => {
    expect(resolvePaneTarget({ kind: 'session', sessionId: S1 }, listing)).toMatchObject({ tmuxName: 'termhub_live', live: true });
    expect(resolvePaneTarget({ kind: 'session', sessionId: S2 }, listing).live).toBe(false);
    expect(resolvePaneTarget({ kind: 'session', sessionId: S3 }, listing)).toMatchObject({ tmuxName: null, live: false });
    expect(resolvePaneTarget({ kind: 'unlinked', tmuxName: 'termhub_u' }, listing).live).toBe(true);
    expect(resolvePaneTarget({ kind: 'unlinked', tmuxName: 'termhub_x' }, listing).live).toBe(false);
    expect(resolvePaneTarget({ kind: 'session', sessionId: S1 }, { ...listing, sessions: [], loaded: false }).live).toBeNull();
  });

  it('derives data-pane-state', () => {
    const live = { kind: 'session', sessionId: S1 } as const;
    const resolved = resolvePaneTarget(live, listing);
    expect(paneViewState({ kind: 'empty' }, resolvePaneTarget({ kind: 'empty' }, listing), undefined)).toBe('empty');
    expect(paneViewState(live, resolved, undefined)).toBe('detached');
    expect(paneViewState(live, resolved, client({ status: 'attaching' }))).toBe('attaching');
    expect(
      paneViewState(live, resolved, client({ status: 'attached', client: { clientId: 'c1', sessionName: 'termhub_live' } })),
    ).toBe('attached');
    expect(paneViewState(live, resolved, client({ status: 'exited' }))).toBe('exited');
    expect(paneViewState(live, resolved, client({ status: 'error' }))).toBe('error');
    expect(paneViewState(live, resolved, client({ status: 'ended' }))).toBe('ended');
    // Status of another tmux session does not leak into this one.
    expect(paneViewState(live, resolved, client({ status: 'error', sessionName: 'termhub_old' }))).toBe('detached');
    const dead = { kind: 'session', sessionId: S2 } as const;
    expect(paneViewState(dead, resolvePaneTarget(dead, listing), undefined)).toBe('ended');
  });

  it('never re-attaches automatically after a detach, an exit or a failure; force and hidden-tab resume do', () => {
    expect(shouldAttach(undefined, 'termhub_live', false)).toBe(true);
    expect(shouldAttach(client({ status: 'detached' }), 'termhub_live', false)).toBe(false);
    expect(shouldAttach(client({ status: 'exited' }), 'termhub_live', false)).toBe(false);
    expect(shouldAttach(client({ status: 'error' }), 'termhub_live', false)).toBe(false);
    expect(shouldAttach(client({ status: 'ended' }), 'termhub_live', false)).toBe(false);
    expect(shouldAttach(client({ status: 'detached', suspended: true }), 'termhub_live', false)).toBe(true);
    expect(shouldAttach(client({ status: 'detached' }), 'termhub_live', true)).toBe(true);
    // Restarted session: new tmux name.
    expect(shouldAttach(client({ status: 'ended' }), 'termhub_new', false)).toBe(true);
    // Already attached / attaching: never a second client.
    expect(shouldAttach(client({ status: 'attaching' }), 'termhub_live', true)).toBe(false);
    expect(
      shouldAttach(
        client({ status: 'attached', client: { clientId: 'c', sessionName: 'termhub_live' } }),
        'termhub_live',
        true,
      ),
    ).toBe(false);
  });
});

describe('session picker', () => {
  it('lists sessions not shown elsewhere, live first, then unlinked, then ended', () => {
    const sessions = [session(S1, 'termhub_a', 'process_exited'), session(S2, 'termhub_b'), session(S3, 'termhub_c')];
    const unlinked = [{ name: 'termhub_u', createdAt: 1, attachedClients: 0, windows: 1 }];
    const entries = pickerEntries(sessions, unlinked, new Set([`session:${S3}`]));
    expect(entries.map((e) => (e.kind === 'session' ? e.session.id : e.info.name))).toEqual([S2, 'termhub_u', S1]);
    expect(pickerEntries(sessions, unlinked, new Set(['tmux:termhub_u'])).some((e) => e.kind === 'unlinked')).toBe(false);
  });
});

describe('shortcuts', () => {
  const key = (code: string, mods: Partial<ShortcutEvent> = {}, k = ''): ShortcutEvent => ({
    code,
    key: k,
    metaKey: true,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    ...mods,
  });

  it('maps the Phase 6 shortcuts', () => {
    expect(matchShortcut(key('KeyK'))).toEqual({ type: 'palette' });
    expect(matchShortcut(key('KeyK', { shiftKey: true }))).toEqual({ type: 'clear-terminal' });
    expect(matchShortcut(key('KeyT'))).toEqual({ type: 'new-tab' });
    expect(matchShortcut(key('KeyD'))).toEqual({ type: 'split', direction: 'row' });
    expect(matchShortcut(key('KeyD', { shiftKey: true }))).toEqual({ type: 'split', direction: 'column' });
    expect(matchShortcut(key('KeyW'))).toEqual({ type: 'close-pane' });
    expect(matchShortcut(key('Digit3'))).toEqual({ type: 'nth', n: 3 });
    expect(matchShortcut(key('BracketLeft', { shiftKey: true }))).toEqual({ type: 'step-tab', delta: -1 });
    expect(matchShortcut(key('BracketRight', { shiftKey: true }))).toEqual({ type: 'step-tab', delta: 1 });
    expect(matchShortcut(key('ArrowLeft', { altKey: true }, 'ArrowLeft'))).toEqual({ type: 'focus-pane', direction: 'left' });
    expect(matchShortcut(key('KeyN'))).toEqual({ type: 'new-session' });
    expect(matchShortcut(key('KeyN', { shiftKey: true }))).toEqual({ type: 'new-project' });
    expect(matchShortcut(key('Comma', {}, ','))).toEqual({ type: 'settings' });
  });

  it('leaves terminal keys alone', () => {
    for (const code of ['KeyC', 'KeyV', 'KeyA', 'KeyF', 'KeyG', 'Digit0']) expect(matchShortcut(key(code))).toBeNull();
    expect(matchShortcut(key('KeyK', { metaKey: false, ctrlKey: true }))).toBeNull();
    expect(matchShortcut(key('KeyD', { metaKey: false }))).toBeNull();
    expect(matchShortcut(key('KeyW', { shiftKey: true }))).toBeNull(); // Close Window (menu role)
  });
});

describe('live tabs (most recently shown)', () => {
  const state = (ids: string[], active: string | null) =>
    ({ tabs: ids.map((id) => ({ id })), activeTabId: active }) as unknown as Parameters<typeof touchRecentTabs>[1];

  it('puts the active tab first, keeps the previous order, drops closed tabs', () => {
    expect(touchRecentTabs([], state(['a', 'b'], 'a'))).toEqual(['a']);
    expect(touchRecentTabs(['a'], state(['a', 'b'], 'b'))).toEqual(['b', 'a']);
    expect(touchRecentTabs(['b', 'a'], state(['a', 'b'], 'a'))).toEqual(['a', 'b']);
    expect(touchRecentTabs(['c', 'b', 'a'], state(['a', 'c'], 'c'))).toEqual(['c', 'a']);
    expect(touchRecentTabs(['a'], state([], null))).toEqual([]);
  });

  it('never makes a tab live that was never shown (restored layout)', () => {
    expect([...liveTabIds([], state(['a', 'b', 'c'], 'b'), 6)]).toEqual(['b']);
  });

  it('keeps the N most recent tabs, always including the active one', () => {
    const ids = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8'];
    let recent: string[] = [];
    for (const id of ids) recent = touchRecentTabs(recent, state(ids, id));
    expect([...liveTabIds(recent, state(ids, 't8'), 6)].sort()).toEqual(['t3', 't4', 't5', 't6', 't7', 't8']);
    // Showing t1 again evicts the least recently shown (t3).
    recent = touchRecentTabs(recent, state(ids, 't1'));
    expect([...liveTabIds(recent, state(ids, 't1'), 6)].sort()).toEqual(['t1', 't4', 't5', 't6', 't7', 't8']);
    expect([...liveTabIds(recent, state(ids, 't1'), 0)]).toEqual(['t1']);
  });
});
