import type { SkillsReady } from '@termhub/shared';
import { MapPin, RefreshCw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { NativeSelect } from '@renderer/components/ui/select';
import { checkedAgo } from '@renderer/lib/git-status';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import type { ScopeChoice, SkillsStatus } from '@renderer/stores/skills-store';

import { useNow } from '@renderer/components/changes/changes-ui';

interface SkillsToolbarProps {
  scopeChoice: ScopeChoice;
  onScopeChange: (choice: ScopeChoice) => void;
  /** Name of the selected project (null: none selected). */
  projectName: string | null;
  data: SkillsReady | null;
  status: SkillsStatus;
  locationsOpen: boolean;
  onToggleLocations: () => void;
  onRefresh: () => void;
}

/** Scope selector (B8), totals, freshness, Locations toggle and the forced Refresh. Nothing here acts on a skill. */
export function SkillsToolbar({
  scopeChoice,
  onScopeChange,
  projectName,
  data,
  status,
  locationsOpen,
  onToggleLocations,
  onRefresh,
}: SkillsToolbarProps) {
  const t = useMessages().skills.toolbar;
  const busy = status === 'loading';
  return (
    <div
      data-testid="skills-toolbar"
      role="toolbar"
      aria-label={t.label}
      className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border-subtle px-3 py-1.5"
    >
      <label className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">{t.scope}</span>
        <NativeSelect
          data-testid="skills-scope"
          // Without a selected project the effective scope is global: show it as such.
          value={projectName === null ? 'global' : scopeChoice}
          onChange={(event) => onScopeChange(event.target.value === 'global' ? 'global' : 'project')}
          className="h-6 max-w-64 text-sm"
        >
          <option value="project" disabled={projectName === null}>
            {projectName !== null ? t.scopeProject(projectName) : t.scopeProjectNone}
          </option>
          <option value="global">{t.scopeGlobal}</option>
        </NativeSelect>
      </label>

      <div className="ml-auto flex items-center gap-3">
        {data ? (
          <span data-testid="skills-totals" data-count={data.entries.length} className="text-xs text-muted-foreground tabular-nums">
            {t.totals(data.entries.length)}
          </span>
        ) : null}
        {data ? <CheckedAt checkedAt={data.checkedAt} /> : null}
        <Button
          size="sm"
          variant={locationsOpen ? 'secondary' : 'ghost'}
          data-testid="skills-locations-toggle"
          aria-pressed={locationsOpen}
          aria-expanded={locationsOpen}
          title={t.locationsTitle}
          onClick={onToggleLocations}
        >
          <MapPin aria-hidden />
          {t.locations}
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-testid="skills-refresh"
          data-busy={busy ? 'true' : 'false'}
          title={t.refreshTitle}
          onClick={onRefresh}
        >
          <RefreshCw className={cn(busy && 'animate-spin')} aria-hidden />
          {t.refresh}
        </Button>
      </div>
    </div>
  );
}

function CheckedAt({ checkedAt }: { checkedAt: number }) {
  const m = useMessages();
  const language = useLanguage();
  const now = useNow();
  return (
    <span
      data-testid="skills-checked"
      data-checked-at={checkedAt}
      title={formatDateTime(language, checkedAt, { dateStyle: 'medium', timeStyle: 'medium' })}
      className="text-xs text-subtle-foreground tabular-nums"
    >
      {m.git.panel.checked(checkedAgo(checkedAt, now, m.git))}
    </span>
  );
}
