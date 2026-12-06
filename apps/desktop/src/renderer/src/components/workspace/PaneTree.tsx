import { useMemo, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { layoutPanes, type LayoutNode } from '@termhub/shared/constants';

import { paneRects, splitDividers, type PaneRect, type SplitDivider } from '@renderer/lib/workspace-layout';
import { cn } from '@renderer/lib/utils';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { PaneView } from './PaneView';

interface PaneTreeProps {
  tabId: string;
  root: LayoutNode;
  activePaneId: string;
  visible: boolean;
}

const pct = (n: number): string => `${(n * 100).toFixed(4)}%`;

function rectStyle(rect: PaneRect): CSSProperties {
  return { left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h) };
}

/**
 * Divider of one split node. Pointer drag sets the split ratio (clamped to
 * SPLIT_RATIO bounds by the store); each pane's TerminalView refits and
 * resizes its own tmux client.
 */
function PaneDivider({ tabId, divider }: { tabId: string; divider: SplitDivider }) {
  const { direction, ratio, rect, path } = divider;
  const row = direction === 'row';
  const style: CSSProperties = row
    ? { left: pct(rect.x + rect.w * ratio), top: pct(rect.y), height: pct(rect.h) }
    : { top: pct(rect.y + rect.h * ratio), left: pct(rect.x), width: pct(rect.w) };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    const container = event.currentTarget.parentElement;
    if (!container) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const box = container.getBoundingClientRect();
    const move = (e: PointerEvent): void => {
      const next = row
        ? (e.clientX - box.left - rect.x * box.width) / (rect.w * box.width)
        : (e.clientY - box.top - rect.y * box.height) / (rect.h * box.height);
      useWorkspaceStore.getState().setRatio(tabId, path, next);
    };
    const stop = (e: PointerEvent): void => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
      useWorkspaceStore.getState().commitRatio();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  };

  return (
    <div
      role="separator"
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(ratio * 100)}
      data-testid="pane-divider"
      data-direction={direction}
      data-ratio={ratio.toFixed(3)}
      onPointerDown={onPointerDown}
      style={style}
      className={cn(
        'absolute z-20 bg-border transition-colors hover:bg-primary/60 active:bg-primary/80',
        row ? '-ml-px w-px cursor-col-resize' : '-mt-px h-px cursor-row-resize',
        // Wider invisible hit area.
        row
          ? 'before:absolute before:inset-y-0 before:-right-1 before:-left-1'
          : 'before:absolute before:inset-x-0 before:-top-1 before:-bottom-1',
      )}
    />
  );
}

/**
 * Renders a tab's split tree. Panes are siblings positioned from the tree's
 * geometry (not nested boxes): splitting, closing or resizing a pane never
 * remounts another pane's TerminalView, so its xterm keeps its screen and
 * its client is never re-created.
 */
export function PaneTree({ tabId, root, activePaneId, visible }: PaneTreeProps) {
  const panes = layoutPanes(root);
  const rects = useMemo(() => paneRects(root), [root]);
  const dividers = useMemo(() => splitDividers(root), [root]);
  const split = panes.length > 1;

  return (
    <div data-testid="pane-tree" className="relative min-h-0 flex-1">
      {panes.map((pane) => {
        const rect = rects.get(pane.paneId);
        return rect ? (
          <div key={pane.paneId} className="absolute flex" style={rectStyle(rect)}>
            <PaneView
              paneId={pane.paneId}
              target={pane.target}
              active={pane.paneId === activePaneId}
              split={split}
              visible={visible}
            />
          </div>
        ) : null;
      })}
      {dividers.map((divider) => (
        <PaneDivider key={divider.path.join('.') || 'root'} tabId={tabId} divider={divider} />
      ))}
    </div>
  );
}
