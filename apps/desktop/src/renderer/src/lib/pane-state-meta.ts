import type { IndicatorState } from '@renderer/components/ui/status-indicator';
import type { PaneViewState } from '@renderer/lib/pane-state';

/** Display metadata of a pane state (tab bar, pane header, info bar). Labels: `m.workspace.paneState`. */
export const PANE_STATE_META: Record<
  PaneViewState,
  { indicator: IndicatorState; variant: 'success' | 'default' | 'secondary' | 'warning' | 'destructive' }
> = {
  empty: { indicator: 'neutral', variant: 'secondary' },
  attaching: { indicator: 'pending', variant: 'default' },
  attached: { indicator: 'running', variant: 'success' },
  detached: { indicator: 'detached', variant: 'secondary' },
  exited: { indicator: 'detached', variant: 'warning' },
  ended: { indicator: 'neutral', variant: 'secondary' },
  error: { indicator: 'error', variant: 'destructive' },
};
