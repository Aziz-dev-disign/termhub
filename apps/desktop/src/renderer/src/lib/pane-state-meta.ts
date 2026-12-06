import type { IndicatorState } from '@renderer/components/ui/status-indicator';
import type { PaneViewState } from '@renderer/lib/pane-state';

/** Display metadata of a pane state (tab bar, pane header, info bar). */
export const PANE_STATE_META: Record<
  PaneViewState,
  { label: string; indicator: IndicatorState; variant: 'success' | 'default' | 'secondary' | 'warning' | 'destructive' }
> = {
  empty: { label: 'No session', indicator: 'neutral', variant: 'secondary' },
  attaching: { label: 'Attaching', indicator: 'pending', variant: 'default' },
  attached: { label: 'Attached', indicator: 'running', variant: 'success' },
  detached: { label: 'Detached', indicator: 'detached', variant: 'secondary' },
  exited: { label: 'Disconnected', indicator: 'detached', variant: 'warning' },
  ended: { label: 'Session ended', indicator: 'neutral', variant: 'secondary' },
  error: { label: 'Error', indicator: 'error', variant: 'destructive' },
};
