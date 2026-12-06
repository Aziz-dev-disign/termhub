import { describe, expect, it } from 'vitest';
import {
  MAX_PANES_PER_TAB,
  MAX_WORKSPACE_TABS,
  SaveWorkspaceLayoutRequestSchema,
  WorkspaceLayoutSchema,
  layoutPanes,
  paneTargetKey,
  type LayoutNode,
  type WorkspaceLayout,
} from '../../packages/shared/src';

const S1 = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';

const pane = (paneId: string, sessionId?: string): LayoutNode => ({
  type: 'pane',
  paneId,
  target: sessionId ? { kind: 'session', sessionId } : { kind: 'empty' },
});

const valid: WorkspaceLayout = {
  version: 1,
  tabs: [
    {
      id: 't1',
      activePaneId: 'p2',
      root: {
        type: 'split',
        direction: 'row',
        ratio: 0.5,
        first: pane('p1', S1),
        second: { type: 'pane', paneId: 'p2', target: { kind: 'unlinked', tmuxName: 'termhub_abc' } },
      },
    },
    { id: 't2', activePaneId: 'p3', root: pane('p3', S2) },
  ],
  activeTabId: 't2',
};

const issues = (layout: unknown): string[] => {
  const r = WorkspaceLayoutSchema.safeParse(layout);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe('WorkspaceLayoutSchema (Phase 6 contract)', () => {
  it('accepts a valid layout and the empty workspace', () => {
    expect(issues(valid)).toEqual([]);
    expect(issues({ version: 1, tabs: [], activeTabId: null })).toEqual([]);
    expect(SaveWorkspaceLayoutRequestSchema.safeParse({ layout: valid }).success).toBe(true);
  });

  it('refuses a wrong version, bad ids, ratios out of bounds and invalid targets', () => {
    expect(issues({ ...valid, version: 2 })).not.toEqual([]);
    expect(issues({ ...valid, activeTabId: 'bad id!' })).not.toEqual([]);
    const ratio = structuredClone(valid);
    (ratio.tabs[0]!.root as { ratio: number }).ratio = 0.95;
    expect(issues(ratio)).not.toEqual([]);
    const target = structuredClone(valid) as unknown as { tabs: { root: { target: unknown } }[] };
    target.tabs[1]!.root.target = { kind: 'session', sessionId: 'not-a-uuid' };
    expect(issues(target)).not.toEqual([]);
    const tmux = structuredClone(valid) as unknown as { tabs: { root: { target: unknown } }[] };
    tmux.tabs[1]!.root.target = { kind: 'unlinked', tmuxName: 'someone_else' };
    expect(issues(tmux)).not.toEqual([]);
  });

  it('enforces the invariants: unique ids, active pane/tab, one pane per session, limits', () => {
    expect(issues({ ...valid, activeTabId: 'nope' })).toContain('activeTabId must be null without tabs, else one of the tab ids');
    expect(issues({ ...valid, activeTabId: null })).not.toEqual([]);
    expect(issues({ version: 1, tabs: [], activeTabId: 't1' })).not.toEqual([]);
    expect(issues({ ...valid, tabs: [valid.tabs[0], { ...valid.tabs[1], activePaneId: 'p1' }] })).toContain(
      'activePaneId of tab t2 is not one of its panes',
    );
    expect(issues({ ...valid, tabs: [valid.tabs[0], { id: 't2', activePaneId: 'p1', root: pane('p1') }] })).toContain(
      'Duplicate id p1',
    );
    expect(issues({ ...valid, tabs: [valid.tabs[0], { id: 't2', activePaneId: 'p9', root: pane('p9', S1) }] })).toContain(
      'A session is shown in more than one pane',
    );
    // Empty panes are not duplicates.
    const empties: LayoutNode = { type: 'split', direction: 'column', ratio: 0.5, first: pane('e1'), second: pane('e2') };
    expect(issues({ ...valid, tabs: [valid.tabs[0], { id: 't2', activePaneId: 'e1', root: empties }] })).toEqual([]);

    let root: LayoutNode = pane('q0');
    for (let i = 1; i <= MAX_PANES_PER_TAB; i++) root = { type: 'split', direction: 'row', ratio: 0.5, first: root, second: pane(`q${i}`) };
    expect(issues({ version: 1, tabs: [{ id: 'tq', activePaneId: 'q0', root }], activeTabId: 'tq' })).toContain('Too many panes in tab tq');

    const tabs = Array.from({ length: MAX_WORKSPACE_TABS + 1 }, (_, i) => ({ id: `t${i}`, activePaneId: `p${i}`, root: pane(`p${i}`) }));
    expect(issues({ version: 1, tabs, activeTabId: 't0' })).not.toEqual([]);
  });

  it('helpers: layoutPanes order and paneTargetKey', () => {
    expect(layoutPanes(valid.tabs[0]!.root).map((p) => p.paneId)).toEqual(['p1', 'p2']);
    expect(paneTargetKey({ kind: 'session', sessionId: S1 })).toBe(`session:${S1}`);
    expect(paneTargetKey({ kind: 'unlinked', tmuxName: 'termhub_x' })).toBe('tmux:termhub_x');
    expect(paneTargetKey({ kind: 'empty' })).toBeNull();
  });
});
