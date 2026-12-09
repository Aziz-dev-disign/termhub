import { GitBranch } from 'lucide-react';

import { useActivePaneSession } from '@renderer/hooks/use-shown-session';
import { branchLabel, countsLabel, gitDataAttributes, gitTooltip, syncLabel, type GitTarget } from '@renderer/lib/git-status';
import { cn } from '@renderer/lib/utils';
import { useGitStatus, useGitStore } from '@renderer/stores/git-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { errorMessage } from '@renderer/lib/app-error';
import { useLanguage, useMessages } from '@renderer/stores/language-store';

/**
 * Status bar "Git state" segment (CDC §8.2), READ-ONLY. About the ACTIVE
 * pane's TermHub session (its working directory), else the selected project.
 * Click: opens the project view on its Git panel.
 */
export function GitStatusSegment() {
  const t = useMessages().git;
  const language = useLanguage();
  const pane = useActivePaneSession();
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const selectProject = useProjectsStore((s) => s.select);
  const navigate = useUiStore((s) => s.navigate);
  const revealPanel = useGitStore((s) => s.revealPanel);

  const record = pane?.record ?? null;
  const target: GitTarget | null = record
    ? { kind: 'session', sessionId: record.id }
    : selectedProjectId
      ? { kind: 'project', projectId: selectedProjectId }
      : null;
  const projectId = record?.projectId ?? selectedProjectId;
  const { status, error, loading } = useGitStatus(target);

  if (!target) return null;

  const open = (): void => {
    if (!projectId) return;
    if (projectId !== selectedProjectId) void selectProject(projectId);
    navigate('project');
    revealPanel();
  };

  let content;
  if (!status) {
    content = error ? (
      <span className="text-destructive">{t.segment.error}</span>
    ) : (
      <span className="text-subtle-foreground">{t.segment.loading}</span>
    );
  } else if (status.state === 'repository') {
    content = (
      <>
        <span className="max-w-[24ch] truncate font-mono text-foreground/90">{branchLabel(status, t)}</span>
        {!status.clean ? (
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" data-testid="statusbar-git-dirty" />
        ) : null}
        <span
          className={cn(
            'font-mono tabular-nums',
            status.sync.state === 'tracking' ? 'text-foreground/80' : 'text-subtle-foreground',
          )}
        >
          {syncLabel(status, t)}
        </span>
        <span className="text-subtle-foreground">· {countsLabel(status, t)}</span>
      </>
    );
  } else if (status.state === 'not-repository') {
    content = <span className="text-subtle-foreground">{t.segment.notRepository}</span>;
  } else if (status.state === 'missing') {
    content = <span className="text-warning">{t.segment.missing}</span>;
  } else if (status.state === 'unavailable') {
    content = <span className="text-subtle-foreground">{t.segment.unavailable}</span>;
  } else {
    content = <span className="text-destructive">{t.segment.error}</span>;
  }

  return (
    <button
      type="button"
      data-testid="statusbar-git"
      data-target={target.kind}
      {...gitDataAttributes(status, error, loading)}
      title={gitTooltip(status, error && { ...error, message: errorMessage(error, language) }, t)}
      onClick={open}
      className={cn(
        'flex h-[18px] min-w-0 items-center gap-1.5 rounded-xs px-1.5 whitespace-nowrap outline-none',
        'hover:bg-surface-3 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60',
      )}
    >
      <GitBranch className={cn('size-3 shrink-0', loading && 'animate-pulse text-primary')} aria-hidden />
      {content}
    </button>
  );
}
