import type { GitFileChange, GitStatus } from '@termhub/shared';
import { MAX_GIT_FILES } from '@termhub/shared/constants';
import { FileDiff, GitBranch, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { Panel, PanelHeader } from '@renderer/components/ui/panel';
import {
  branchLabel,
  checkedAgo,
  FILE_KIND_META,
  gitDataAttributes,
  syncDescription,
  syncLabel,
  type GitFetchError,
} from '@renderer/lib/git-status';
import { cn } from '@renderer/lib/utils';
import { useGitStatus, useGitStore } from '@renderer/stores/git-store';
import { errorMessage } from '@renderer/lib/app-error';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useUiStore } from '@renderer/stores/ui-store';

type RepoStatus = Extract<GitStatus, { state: 'repository' }>;

/**
 * Project view Git panel (READ-ONLY): the project folder's repository state
 * and changed files. The only action is "Refresh" (forced re-read); there is
 * deliberately no button that acts on the repository.
 */
export function GitPanel({ projectId }: { projectId: string }) {
  const t = useMessages().git;
  const target = { kind: 'project', projectId } as const;
  const { status, error, loading } = useGitStatus(target);
  const refresh = useGitStore((s) => s.refresh);
  const revealPending = useGitStore((s) => s.revealPending);
  const consumeReveal = useGitStore((s) => s.consumeReveal);
  const ref = useRef<HTMLElement>(null);

  // Status bar click: bring the panel into view once.
  useEffect(() => {
    if (!revealPending) return;
    consumeReveal();
    ref.current?.scrollIntoView({ block: 'nearest' });
  }, [revealPending, consumeReveal]);

  return (
    <Panel ref={ref} data-testid="git-panel" {...gitDataAttributes(status, error, loading)}>
      <PanelHeader
        title={
          <span className="flex items-center gap-2">
            <GitBranch className="size-4 text-muted-foreground" aria-hidden />
            Git
          </span>
        }
        description={t.panel.description}
        aside={
          <div className="flex items-center gap-2">
            {status ? <CheckedAt checkedAt={status.checkedAt} /> : null}
            {status?.state === 'repository' ? <OpenChangesButton projectId={projectId} /> : null}
            <Button
              size="sm"
              variant="outline"
              data-testid="git-refresh-btn"
              onClick={() => void refresh(target, { force: true })}
            >
              <RefreshCw className={cn(loading && 'animate-spin')} />
              {t.panel.refresh}
            </Button>
          </div>
        }
      />
      <GitPanelBody status={status} error={error} />
    </Panel>
  );
}

/** Opens the READ-ONLY Changes view on this project (file list + diffs). */
function OpenChangesButton({ projectId }: { projectId: string }) {
  const t = useMessages().git;
  const open = (): void => {
    const projects = useProjectsStore.getState();
    if (projects.selectedProjectId !== projectId) void projects.select(projectId);
    useUiStore.getState().navigate('changes');
  };
  return (
    <Button size="sm" variant="ghost" data-testid="git-panel-open-changes" onClick={open}>
      <FileDiff />
      {t.panel.viewAllChanges}
    </Button>
  );
}

function CheckedAt({ checkedAt }: { checkedAt: number }) {
  const t = useMessages().git;
  const language = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [checkedAt]);
  return (
    <span
      data-testid="git-checked-at"
      data-checked-at={checkedAt}
      title={formatDateTime(language, checkedAt)}
      className="text-xs text-subtle-foreground tabular-nums"
    >
      {t.panel.checked(checkedAgo(checkedAt, now, t))}
    </span>
  );
}

function Message({ tone, children }: { tone?: 'warning' | 'destructive'; children: ReactNode }) {
  return (
    <p
      className={cn(
        'px-4 py-3 text-sm',
        tone === 'warning' ? 'text-warning' : tone === 'destructive' ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {children}
    </p>
  );
}

function GitPanelBody({ status, error }: { status: GitStatus | null; error: GitFetchError | null }) {
  const t = useMessages().git;
  const language = useLanguage();
  if (!status) {
    return error ? (
      <Message tone="destructive">{t.panel.readFailed(errorMessage(error, language))}</Message>
    ) : (
      <Message>{t.panel.checking}</Message>
    );
  }
  switch (status.state) {
    case 'not-repository':
      return <Message>{t.panel.notRepository}</Message>;
    case 'missing':
      return <Message tone="warning">{t.panel.missing}</Message>;
    case 'unavailable':
      return <Message tone="warning">{t.panel.unavailable(status.reason)}</Message>;
    case 'error':
      return <Message tone="destructive">{t.panel.failed(status.reason)}</Message>;
    case 'repository':
      return <RepositoryDetails status={status} />;
  }
}

function Field({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <dt className="text-xs text-subtle-foreground">{label}</dt>
      <dd className="mt-0.5 min-w-0 truncate text-sm">{children}</dd>
    </div>
  );
}

function RepositoryDetails({ status }: { status: RepoStatus }) {
  const t = useMessages().git;
  const { counts } = status;
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-border-subtle px-4 py-3 sm:grid-cols-4">
        <Field label={t.panel.branch}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono" title={branchLabel(status, t)}>
              {branchLabel(status, t)}
            </span>
            {status.clean ? (
              <Badge variant="success">{t.panel.clean}</Badge>
            ) : (
              <Badge variant="warning">{t.panel.modified}</Badge>
            )}
          </span>
        </Field>
        <Field label={t.panel.mainBranch} testId="git-main-branch">
          <span className="font-mono">{status.mainBranch ?? <span className="text-subtle-foreground">{t.panel.notDetected}</span>}</span>
        </Field>
        <Field label={t.panel.upstream}>
          <span title={syncDescription(status, t)} className={cn('font-mono', status.sync.state !== 'tracking' && 'text-subtle-foreground')}>
            {status.sync.state === 'none' ? t.panel.upstreamNone : status.sync.upstream} · {syncLabel(status, t)}
          </span>
        </Field>
        <Field label={t.panel.changes}>
          <span className="font-mono tabular-nums">
            {t.changed(counts.changed)} · {t.untracked(counts.untracked)}
          </span>
        </Field>
      </dl>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-4 py-1.5 text-xs text-subtle-foreground">
        <span className="tabular-nums">
          {t.staged(counts.staged)} · {t.unstaged(counts.unstaged)}
          {counts.conflicted > 0 ? <span className="text-destructive"> · {t.conflicted(counts.conflicted)}</span> : null}
        </span>
        <span>{syncDescription(status, t)}</span>
        <span className="min-w-0 truncate font-mono" title={status.root}>
          {status.root}
        </span>
      </div>
      {status.files.length === 0 ? (
        <p data-testid="git-clean" className="px-4 py-3 text-sm text-muted-foreground">
          {t.panel.workingTreeClean}
        </p>
      ) : (
        <ul aria-label={t.panel.changedFiles} className="scroll-area max-h-80 py-1">
          {status.files.map((file) => (
            <FileRow key={`${file.kind}:${file.originalPath ?? ''}:${file.path}`} file={file} />
          ))}
        </ul>
      )}
      {status.filesTruncated ? (
        <p data-testid="git-files-truncated" className="border-t border-border-subtle px-4 py-1.5 text-xs text-subtle-foreground">
          {t.panel.truncated(Math.min(status.files.length, MAX_GIT_FILES), counts.changed + counts.untracked)}
        </p>
      ) : null}
    </>
  );
}

function FileRow({ file }: { file: GitFileChange }) {
  const t = useMessages().git;
  const meta = FILE_KIND_META[file.kind];
  return (
    <li
      data-testid="git-file"
      data-path={file.path}
      data-kind={file.kind}
      data-staged={String(file.staged)}
      data-unstaged={String(file.unstaged)}
      className="flex min-w-0 items-center gap-2 px-4 py-0.5 text-xs hover:bg-surface-2"
    >
      <span title={t.fileKind[file.kind]} className={cn('w-3 shrink-0 text-center font-mono font-semibold', meta.tone)}>
        {meta.letter}
      </span>
      <span className="min-w-0 flex-1 truncate font-mono select-text" title={file.originalPath ? `${file.originalPath} → ${file.path}` : file.path}>
        {file.originalPath ? (
          <>
            <span className="text-muted-foreground">{file.originalPath}</span>
            <span className="text-subtle-foreground"> → </span>
          </>
        ) : null}
        {file.path}
      </span>
      {file.kind !== 'untracked' ? (
        <span className="flex shrink-0 gap-1">
          {file.staged ? (
            <Badge variant="success" title={t.panel.stagedTitle}>
              {t.panel.stagedBadge}
            </Badge>
          ) : null}
          {file.unstaged ? (
            <Badge variant="secondary" title={t.panel.unstagedTitle}>
              {t.panel.unstagedBadge}
            </Badge>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}
