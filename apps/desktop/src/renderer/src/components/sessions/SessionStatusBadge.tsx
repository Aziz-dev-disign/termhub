import type { SessionStatus } from '@termhub/shared';

import { Badge } from '@renderer/components/ui/badge';
import { SESSION_STATUS_META } from '@renderer/lib/session-status';
import { cn } from '@renderer/lib/utils';
import { useMessages } from '@renderer/stores/language-store';

interface SessionStatusBadgeProps {
  status: SessionStatus;
  /** Short label (sidebar) or full label. The full label is always the tooltip. */
  compact?: boolean;
  className?: string;
  testId?: string;
}

/** Reconciled session status, with a distinct color per status. */
export function SessionStatusBadge({ status, compact, className, testId = 'session-status' }: SessionStatusBadgeProps) {
  const meta = SESSION_STATUS_META[status];
  const text = useMessages().sessions.status[status];
  return (
    <Badge
      variant={meta.variant}
      data-testid={testId}
      data-status={status}
      title={`${text.label}: ${text.description}`}
      className={cn(compact && 'px-1 py-0 text-2xs', className)}
    >
      {compact ? text.short : text.label}
    </Badge>
  );
}
