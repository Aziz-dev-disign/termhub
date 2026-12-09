import type { CSSProperties } from 'react';
import { AlertTriangle, Clock, Sparkles, Star } from 'lucide-react';

import { Badge } from '@renderer/components/ui/badge';
import type { ProjectOverview } from '@renderer/lib/home-overview';
import { PROJECT_ICON_COMPONENTS, projectColorOf } from '@renderer/lib/project-appearance';
import { AGENT_LABEL } from '@renderer/lib/session-status';
import { cn } from '@renderer/lib/utils';
import { useClaudeUsage } from '@renderer/stores/claude-usage-store';
import type { Language } from '@termhub/shared/language';
import { formatDateTime, formatNumber } from '@renderer/lib/i18n/format';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

function formatLastActive(language: Language, epochMs: number | null, noActivity: string): string {
  if (epochMs === null) return noActivity;
  return formatDateTime(language, epochMs, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}


/**
 * Elegant, compact context-usage bar for the project's most recently active
 * Claude Code session (replaces the Git branch row here, per explicit user
 * request 2026-12-08 — accepted-risk feature: see ClaudeUsageService).
 */
function ClaudeUsageBar({ sessionId }: { sessionId: string | null }) {
  const t = useMessages().home.card;
  const language = useLanguage();
  const usage = useClaudeUsage(sessionId);

  if (!sessionId) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 opacity-60">
        <Sparkles className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{t.noClaudeSession}</span>
      </span>
    );
  }

  if (!usage.status) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 opacity-60">
        <Sparkles className="size-3 shrink-0" aria-hidden />
        <span className="truncate">…</span>
      </span>
    );
  }

  if (!usage.status.available) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 opacity-60">
        <Sparkles className="size-3 shrink-0" aria-hidden />
        <span className="truncate">{t.usage[usage.status.reason] ?? t.usageUnavailable}</span>
      </span>
    );
  }

  const { percent } = usage.status;
  const barColor = percent >= 90 ? 'bg-destructive' : percent >= 70 ? 'bg-warning' : 'bg-accent';

  return (
    <span className="flex min-w-0 flex-1 items-center gap-2" title={t.tokens(formatNumber(language, usage.status.usedTokens), formatNumber(language, usage.status.contextWindow))}>
      <Sparkles className="size-3 shrink-0" aria-hidden />
      <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-3">
        <span
          className={cn('absolute inset-y-0 left-0 rounded-full transition-[width]', barColor)}
          style={{ width: `${Math.max(2, percent)}%` }}
        />
      </span>
      <span className="shrink-0 font-mono tabular-nums">{percent}%</span>
    </span>
  );
}

/** One project's summary card on the Home overview (Phase 11): real TermHub data only (no phases/todos). */
export function ProjectOverviewCard({ overview, onOpen }: { overview: ProjectOverview; onOpen: () => void }) {
  const t = useMessages().home.card;
  const language = useLanguage();
  const { project, sessionsByStatus, activeAgents, lastActiveAt, primaryClaudeSessionId } = overview;
  const Icon = PROJECT_ICON_COMPONENTS[project.icon ?? 'folder'];
  const liveTotal = sessionsByStatus.running + sessionsByStatus.detached;
  const recoveryCount = sessionsByStatus.recovery_required;
  const errorCount = sessionsByStatus.error;

  return (
    <button
      type="button"
      data-testid="home-project-card"
      data-project-id={project.id}
      onClick={onOpen}
      className="flex w-full flex-col gap-3 overflow-hidden rounded-lg border border-border bg-surface p-4 text-left outline-none transition-colors hover:bg-surface-3/50 focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <div className="flex items-start gap-2.5">
        <span
          className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md"
          style={{ backgroundColor: `color-mix(in srgb, ${projectColorOf(project.color)} 18%, transparent)` }}
        >
          <Icon
            className="th-project-ink size-3.5"
            style={{ '--th-project-color': projectColorOf(project.color) } as CSSProperties}
          />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate font-medium">{project.name}</h3>
            {project.isFavorite ? <Star className="size-3 shrink-0 fill-warning text-warning" aria-hidden /> : null}
          </div>
          <p className="truncate text-xs text-muted-foreground">{project.path}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {liveTotal > 0 ? (
          <Badge variant="success" data-testid="home-card-live-count">
            {t.live(liveTotal)}
          </Badge>
        ) : (
          <Badge variant="secondary">{t.noActiveSession}</Badge>
        )}
        {recoveryCount > 0 ? (
          <Badge variant="warning" data-testid="home-card-recovery-count">
            <AlertTriangle />
            {t.toRecover(recoveryCount)}
          </Badge>
        ) : null}
        {errorCount > 0 ? <Badge variant="destructive">{t.errors(errorCount)}</Badge> : null}
        {activeAgents.map((agent) => (
          <Badge key={agent} variant="outline">
            {AGENT_LABEL[agent]}
          </Badge>
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <ClaudeUsageBar sessionId={primaryClaudeSessionId} />
        <span className="flex shrink-0 items-center gap-1">
          <Clock className="size-3 shrink-0" aria-hidden />
          {formatLastActive(language, lastActiveAt, t.noActivity)}
        </span>
      </div>
    </button>
  );
}
