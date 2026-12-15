import type { CatalogAgent, CommandsListing } from '@termhub/shared';
import { CATALOG_AGENTS } from '@termhub/shared/commands';
import { BookOpen, RefreshCw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { formatCatalogDay, versionLabel } from '@renderer/lib/commands-display';
import type { BadgeTone } from '@renderer/lib/skills-display';
import { handleRadioGroupKeyDown } from '@renderer/lib/roving-radio';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import type { CommandsStatus } from '@renderer/stores/commands-store';

import { Chip } from './skills-ui';

interface CommandsToolbarProps {
  agent: CatalogAgent;
  onAgentChange: (agent: CatalogAgent) => void;
  /** Listing of a Main-served agent (null: TermHub, or not loaded yet). */
  data: CommandsListing | null;
  status: CommandsStatus;
  /** Number of entries of the shown catalog (null: not loaded). */
  total: number | null;
  sourcesOpen: boolean;
  onToggleSources: () => void;
  onRefresh: () => void;
}

const INSTALL_TONE: Record<CommandsListing['installation']['status'], BadgeTone> = {
  available: 'success',
  missing: 'neutral',
  unsupported: 'warning',
  error: 'destructive',
};

/**
 * Agent selector (Claude Code | Codex | TermHub), installation and version,
 * catalog verification day, Sources toggle and Refresh. Nothing here acts on
 * a command: Refresh only re-reads the installed version and its help.
 */
export function CommandsToolbar({ agent, onAgentChange, data, status, total, sourcesOpen, onToggleSources, onRefresh }: CommandsToolbarProps) {
  const m = useMessages().commands;
  const t = m.toolbar;
  const language = useLanguage();
  const busy = status === 'loading';
  const installation = data?.installation ?? null;

  return (
    <div
      data-testid="commands-toolbar"
      role="toolbar"
      aria-label={t.label}
      className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border-subtle px-3 py-1.5"
    >
      <div className="flex items-center gap-2">
        <span id="commands-agent-label" className="text-xs text-muted-foreground">
          {t.agent}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="commands-agent-label"
          onKeyDown={handleRadioGroupKeyDown}
          className="app-no-drag flex items-center gap-0.5 rounded-md border border-border p-0.5"
        >
          {CATALOG_AGENTS.map((value) => {
            const checked = value === agent;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                data-testid={`commands-agent-${value}`}
                data-active={checked ? 'true' : 'false'}
                onClick={() => onAgentChange(value)}
                className={cn(
                  'h-5 rounded-sm px-2 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                  checked ? 'bg-primary/15 text-foreground' : 'text-muted-foreground hover:bg-surface-3 hover:text-foreground',
                )}
              >
                {m.agents[value]}
              </button>
            );
          })}
        </div>
      </div>

      {agent !== 'termhub' && installation ? (
        <span
          data-testid="commands-version"
          data-status={installation.status}
          data-version={installation.version ?? ''}
          title={installation.path ?? undefined}
          className="flex items-center gap-1.5"
        >
          <Chip tone={INSTALL_TONE[installation.status]}>
            {installation.status === 'available'
              ? installation.version
                ? t.installed(versionLabel(installation.version))
                : t.installedNoVersion
              : t.status[installation.status]}
          </Chip>
        </span>
      ) : null}

      <div className="ml-auto flex items-center gap-3">
        {total !== null ? (
          <span data-testid="commands-totals" data-count={total} className="text-xs text-muted-foreground tabular-nums">
            {t.totals(total)}
          </span>
        ) : null}
        {agent === 'termhub' ? (
          <span data-testid="commands-verified" data-verified-on="" className="text-xs text-subtle-foreground">
            {t.termhubVerified}
          </span>
        ) : data ? (
          <span
            data-testid="commands-verified"
            data-verified-on={data.meta.verifiedOn}
            title={t.verifiedTitle}
            className="text-xs text-subtle-foreground tabular-nums"
          >
            {t.verified(formatCatalogDay(language, data.meta.verifiedOn))}
          </span>
        ) : null}
        <Button
          size="sm"
          variant={sourcesOpen ? 'secondary' : 'ghost'}
          data-testid="commands-sources-toggle"
          aria-pressed={sourcesOpen}
          aria-expanded={sourcesOpen}
          title={t.sourcesTitle}
          onClick={onToggleSources}
        >
          <BookOpen aria-hidden />
          {t.sources}
        </Button>
        {agent !== 'termhub' ? (
          <Button
            size="sm"
            variant="outline"
            data-testid="commands-refresh"
            data-busy={busy ? 'true' : 'false'}
            title={t.refreshTitle}
            onClick={onRefresh}
          >
            <RefreshCw className={cn(busy && 'animate-spin')} aria-hidden />
            {t.refresh}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
