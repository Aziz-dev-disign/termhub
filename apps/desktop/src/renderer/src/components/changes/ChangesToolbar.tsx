import type { ChangesListing, ChangesRepository, Project } from '@termhub/shared';
import { GitBranch, RefreshCw } from 'lucide-react';

import { Button } from '@renderer/components/ui/button';
import { NativeSelect } from '@renderer/components/ui/select';
import { checkedAgo, shortOid } from '@renderer/lib/git-status';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { cn } from '@renderer/lib/utils';
import type { ListingStatus } from '@renderer/stores/changes-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

import { LineCounts, useNow } from './changes-ui';

interface ChangesToolbarProps {
  projects: readonly Project[];
  projectId: string | null;
  onProjectChange: (projectId: string) => void;
  listing: ChangesListing | null;
  status: ListingStatus;
  onRefresh: () => void;
}

/**
 * Project selector, repository position (branch / detached / initial, HEAD),
 * totals and freshness, and the forced Refresh. Nothing here acts on the
 * repository.
 */
export function ChangesToolbar({ projects, projectId, onProjectChange, listing, status, onRefresh }: ChangesToolbarProps) {
  const m = useMessages();
  const t = m.changes.toolbar;
  const busy = status === 'loading' || status === 'refreshing';
  const repo = listing?.state === 'repository' ? listing : null;
  return (
    <div
      data-testid="changes-toolbar"
      role="toolbar"
      aria-label={t.label}
      className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border-subtle px-3 py-1.5"
    >
      <label className="flex items-center gap-2">
        <span className="sr-only">{t.project}</span>
        <NativeSelect
          data-testid="changes-project-select"
          value={projectId ?? ''}
          onChange={(event) => onProjectChange(event.target.value)}
          disabled={projects.length === 0}
          className="h-6 max-w-56 text-sm"
        >
          {projectId === null ? <option value="">—</option> : null}
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </NativeSelect>
      </label>

      {repo ? <RepositoryPosition repo={repo} /> : null}

      <div className="ml-auto flex items-center gap-3">
        {repo ? <Totals repo={repo} /> : null}
        {listing ? <CheckedAt checkedAt={listing.checkedAt} /> : null}
        <Button
          size="sm"
          variant="outline"
          data-testid="changes-refresh"
          data-busy={busy ? 'true' : 'false'}
          title={t.refreshTitle}
          disabled={projectId === null}
          onClick={onRefresh}
        >
          <RefreshCw className={cn(busy && 'animate-spin')} aria-hidden />
          {t.refresh}
        </Button>
      </div>
    </div>
  );
}

function RepositoryPosition({ repo }: { repo: ChangesRepository }) {
  const t = useMessages().changes.toolbar;
  const oid = shortOid(repo.headOid);
  let label: string;
  if (repo.detached || repo.branch === null) label = oid ? t.detachedAt(oid) : t.detached;
  else label = repo.branch;
  return (
    <span
      data-testid="changes-branch"
      data-branch={repo.branch ?? ''}
      data-detached={String(repo.detached)}
      data-initial={String(repo.initial)}
      className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"
    >
      <GitBranch aria-hidden className="size-3.5 shrink-0" />
      <span className="max-w-48 truncate font-mono text-foreground" title={label}>
        {label}
      </span>
      {repo.initial ? <span className="text-xs text-subtle-foreground">· {t.initial}</span> : null}
      {oid && !repo.detached ? (
        <span className="font-mono text-xs text-subtle-foreground" title={t.head}>
          · {oid}
        </span>
      ) : null}
    </span>
  );
}

function Totals({ repo }: { repo: ChangesRepository }) {
  const t = useMessages().changes.toolbar;
  // A file changed both in the index and in the worktree is two entries but one
  // file. Distinct paths are exact when every entry is listed; a truncated
  // listing falls back to the (complete) per-area counts.
  const files = repo.truncated
    ? repo.counts.conflicted + repo.counts.staged + repo.counts.unstaged + repo.counts.untracked
    : new Set(repo.entries.map((entry) => entry.path)).size;
  return (
    <span
      data-testid="changes-totals"
      data-files={files}
      data-added={repo.totals.added}
      data-deleted={repo.totals.deleted}
      data-line-counts={repo.lineCounts}
      className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
    >
      <span>{t.files(files)}</span>
      {repo.lineCounts === 'unavailable' ? (
        <span className="text-subtle-foreground">· {t.linesUnavailable}</span>
      ) : (
        <LineCounts lines={repo.totals} className="text-xs" />
      )}
      {repo.lineCounts === 'partial' ? (
        <span data-testid="changes-partial" title={t.partialTitle} className="rounded-xs border border-border px-1 text-2xs text-subtle-foreground">
          {t.partial}
        </span>
      ) : null}
    </span>
  );
}

function CheckedAt({ checkedAt }: { checkedAt: number }) {
  const m = useMessages();
  const language = useLanguage();
  const now = useNow();
  return (
    <span
      data-testid="changes-checked-at"
      data-checked-at={checkedAt}
      title={formatDateTime(language, checkedAt, { dateStyle: 'medium', timeStyle: 'medium' })}
      className="text-xs text-subtle-foreground tabular-nums"
    >
      {m.git.panel.checked(checkedAgo(checkedAt, now, m.git))}
    </span>
  );
}
