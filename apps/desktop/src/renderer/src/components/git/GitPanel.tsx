import type { GitFileChange, GitStatus } from '@termhub/shared';
import { MAX_GIT_FILES } from '@termhub/shared/constants';
import { GitBranch, RefreshCw } from 'lucide-react';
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

type RepoStatus = Extract<GitStatus, { state: 'repository' }>;

/**
 * Project view Git panel (READ-ONLY): the project folder's repository state
 * and changed files. The only action is "Refresh" (forced re-read); there is
 * deliberately no button that acts on the repository.
 */
export function GitPanel({ projectId }: { projectId: string }) {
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
        description="Read-only repository status of the project folder."
        aside={
          <div className="flex items-center gap-2">
            {status ? <CheckedAt checkedAt={status.checkedAt} /> : null}
            <Button
              size="sm"
              variant="outline"
              data-testid="git-refresh-btn"
              onClick={() => void refresh(target, { force: true })}
            >
              <RefreshCw className={cn(loading && 'animate-spin')} />
              Refresh
            </Button>
          </div>
        }
      />
      <GitPanelBody status={status} error={error} />
    </Panel>
  );
}

function CheckedAt({ checkedAt }: { checkedAt: number }) {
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
      title={new Date(checkedAt).toLocaleString()}
      className="text-xs text-subtle-foreground tabular-nums"
    >
      checked {checkedAgo(checkedAt, now)}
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
  if (!status) {
    return error ? (
      <Message tone="destructive">Could not read the Git status: {error.message}</Message>
    ) : (
      <Message>Checking Git status…</Message>
    );
  }
  switch (status.state) {
    case 'not-repository':
      return <Message>Not a Git repository.</Message>;
    case 'missing':
      return <Message tone="warning">The project folder no longer exists.</Message>;
    case 'unavailable':
      return <Message tone="warning">Git unavailable: {status.reason}</Message>;
    case 'error':
      return <Message tone="destructive">Git status failed: {status.reason}</Message>;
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
  const { counts } = status;
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-border-subtle px-4 py-3 sm:grid-cols-4">
        <Field label="Branch">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono" title={branchLabel(status)}>
              {branchLabel(status)}
            </span>
            {status.clean ? (
              <Badge variant="success">Clean</Badge>
            ) : (
              <Badge variant="warning">Modified</Badge>
            )}
          </span>
        </Field>
        <Field label="Main branch" testId="git-main-branch">
          <span className="font-mono">{status.mainBranch ?? <span className="text-subtle-foreground">not detected</span>}</span>
        </Field>
        <Field label="Upstream">
          <span title={syncDescription(status)} className={cn('font-mono', status.sync.state !== 'tracking' && 'text-subtle-foreground')}>
            {status.sync.state === 'none' ? 'none' : status.sync.upstream} · {syncLabel(status)}
          </span>
        </Field>
        <Field label="Changes">
          <span className="font-mono tabular-nums">
            {counts.changed} changed · {counts.untracked} untracked
          </span>
        </Field>
      </dl>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle px-4 py-1.5 text-xs text-subtle-foreground">
        <span className="tabular-nums">
          {counts.staged} staged · {counts.unstaged} unstaged
          {counts.conflicted > 0 ? <span className="text-destructive"> · {counts.conflicted} conflicted</span> : null}
        </span>
        <span>{syncDescription(status)}</span>
        <span className="min-w-0 truncate font-mono" title={status.root}>
          {status.root}
        </span>
      </div>
      {status.files.length === 0 ? (
        <p data-testid="git-clean" className="px-4 py-3 text-sm text-muted-foreground">
          Working tree clean.
        </p>
      ) : (
        <ul aria-label="Changed files" className="scroll-area max-h-80 py-1">
          {status.files.map((file) => (
            <FileRow key={`${file.kind}:${file.originalPath ?? ''}:${file.path}`} file={file} />
          ))}
        </ul>
      )}
      {status.filesTruncated ? (
        <p data-testid="git-files-truncated" className="border-t border-border-subtle px-4 py-1.5 text-xs text-subtle-foreground">
          Showing the first {Math.min(status.files.length, MAX_GIT_FILES)} of{' '}
          {counts.changed + counts.untracked} changed files.
        </p>
      ) : null}
    </>
  );
}

function FileRow({ file }: { file: GitFileChange }) {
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
      <span title={meta.label} className={cn('w-3 shrink-0 text-center font-mono font-semibold', meta.tone)}>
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
            <Badge variant="success" title="Staged (index differs from HEAD)">
              staged
            </Badge>
          ) : null}
          {file.unstaged ? (
            <Badge variant="secondary" title="Unstaged (working tree differs from the index)">
              unstaged
            </Badge>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}
