import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import type { ChangesListing } from '@termhub/shared';
import {
  AlertTriangle,
  CircleCheck,
  FileDiff,
  FolderGit2,
  FolderX,
  LayoutGrid,
  MousePointerClick,
  RotateCw,
} from 'lucide-react';

import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { errorMessage } from '@renderer/lib/app-error';
import {
  buildRows,
  entryKeyOf,
  filterEntries,
  findEntry,
  groupEntries,
  keyboardOrder,
  moveSelection,
  type EntryKey,
} from '@renderer/lib/changes-filter';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { cn } from '@renderer/lib/utils';
import { EMPTY_PROJECT_CHANGES, useChangesStore, useChangesWatch } from '@renderer/stores/changes-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';

import { Banner } from './changes-ui';
import { ChangesList } from './ChangesList';
import { ChangesToolbar } from './ChangesToolbar';
import { DiffViewer } from './DiffViewer';

const LIST_WIDTH = { initial: 340, min: 220, maxRatio: 0.6 } as const;

/**
 * Changes view (Agent Intelligence phase 1): READ-ONLY explorer of the
 * selected project's Git changes. Two columns: grouped file list | unified
 * diff of the selected entry. Mounted only while shown, so its refresh
 * policy (useChangesWatch) runs only while the view is visible.
 */
export function ChangesView() {
  const m = useMessages().changes;
  const projects = useProjectsStore((s) => s.projects);
  const projectsLoaded = useProjectsStore((s) => s.loaded);
  const projectId = useProjectsStore((s) => s.selectedProjectId);
  const selectProject = useProjectsStore((s) => s.select);
  const state = useChangesStore((s) => (projectId ? s.projects[projectId] : undefined)) ?? EMPTY_PROJECT_CHANGES;
  const refresh = useChangesStore((s) => s.refresh);

  useChangesWatch(projectId);

  const forceRefresh = useCallback(() => {
    if (projectId) void refresh(projectId, { force: true });
  }, [projectId, refresh]);

  return (
    <section
      data-testid="changes-view"
      data-project-id={projectId ?? ''}
      data-status={state.status}
      aria-label={m.label}
      // No font ligatures: a diff must show the exact characters (`=>` is not `⇒`).
      className="flex min-h-0 min-w-0 flex-1 flex-col [font-variant-ligatures:none]"
    >
      <header className="app-drag flex h-titlebar shrink-0 items-center gap-2 border-b border-border-subtle pr-2.5 pl-4">
        <h1 className="text-base font-semibold tracking-tight">{m.title}</h1>
        <Badge variant="secondary" title={m.readOnlyTitle}>
          {m.readOnly}
        </Badge>
      </header>
      <ChangesToolbar
        projects={projects}
        projectId={projectId}
        onProjectChange={(id) => void selectProject(id)}
        listing={state.data}
        status={state.status}
        onRefresh={forceRefresh}
      />
      <RefreshAnnouncer status={state.status} />
      <ChangesBody projectId={projectId} hasProjects={projects.length > 0} projectsLoaded={projectsLoaded} onRetry={forceRefresh} />
    </section>
  );
}

/** Polite announcement of refresh outcomes for screen readers. */
function RefreshAnnouncer({ status }: { status: string }) {
  const m = useMessages().changes;
  const text = status === 'refreshing' || status === 'loading' ? m.toolbar.refreshing : status === 'ready' ? m.toolbar.refreshed : '';
  return (
    <span className="sr-only" aria-live="polite" data-testid="changes-live">
      {text}
    </span>
  );
}

function StateView({
  state,
  icon,
  title,
  description,
  tone,
  actions,
}: {
  state: string;
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  tone?: 'default' | 'warning' | 'destructive';
  actions?: ReactNode;
}) {
  return (
    <div data-testid="changes-state" data-state={state} className="flex min-h-0 flex-1">
      <EmptyState icon={icon} title={title} description={description} tone={tone} actions={actions} />
    </div>
  );
}

interface ChangesBodyProps {
  projectId: string | null;
  hasProjects: boolean;
  projectsLoaded: boolean;
  onRetry: () => void;
}

function ChangesBody({ projectId, hasProjects, projectsLoaded, onRetry }: ChangesBodyProps) {
  const m = useMessages().changes;
  const language = useLanguage();
  const state = useChangesStore((s) => (projectId ? s.projects[projectId] : undefined)) ?? EMPTY_PROJECT_CHANGES;
  const retry = (
    <Button size="sm" variant="outline" onClick={onRetry} data-testid="changes-retry">
      <RotateCw aria-hidden />
      {m.states.retry}
    </Button>
  );

  if (!projectsLoaded) return <StateView state="loading" icon={<FileDiff />} title={m.states.loading} />;
  if (!hasProjects) {
    return <StateView state="no-projects" icon={<LayoutGrid />} title={m.states.noProjects.title} description={m.states.noProjects.description} />;
  }
  if (!projectId) {
    return <StateView state="no-project" icon={<MousePointerClick />} title={m.states.noProject.title} description={m.states.noProject.description} />;
  }

  const listing = state.data;
  if (!listing) {
    if (state.status === 'error' && state.lastError) {
      return (
        <StateView
          state="error"
          tone="destructive"
          icon={<AlertTriangle />}
          title={m.states.error.title}
          description={<span className="select-text">{errorMessage(state.lastError, language)}</span>}
          actions={retry}
        />
      );
    }
    return <StateView state="loading" icon={<FileDiff />} title={m.states.loading} />;
  }

  const staleBanner =
    state.status === 'error' && state.lastError ? (
      <Banner
        tone="warning"
        role="alert"
        testId="changes-stale-banner"
        actions={
          <Button size="sm" variant="ghost" onClick={onRetry}>
            {m.banners.retry}
          </Button>
        }
      >
        <span className="font-medium">
          {m.banners.refreshFailed(
            formatDateTime(language, listing.checkedAt, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
          )}
        </span>{' '}
        <span className="text-muted-foreground select-text">
          {m.banners.refreshFailedDetail(errorMessage(state.lastError, language))}
        </span>
      </Banner>
    ) : null;

  return (
    <>
      {staleBanner}
      <ListingBody projectId={projectId} listing={listing} retry={retry} />
    </>
  );
}

function ListingBody({ projectId, listing, retry }: { projectId: string; listing: ChangesListing; retry: ReactNode }) {
  const m = useMessages().changes;
  switch (listing.state) {
    case 'not-repository':
      return <StateView state="not-repository" icon={<FolderGit2 />} title={m.states.notRepository.title} description={m.states.notRepository.description} />;
    case 'missing':
      return (
        <StateView state="missing" tone="warning" icon={<FolderX />} title={m.states.missing.title} description={m.states.missing.description} actions={retry} />
      );
    case 'unavailable':
      return (
        <StateView
          state="unavailable"
          tone="warning"
          icon={<AlertTriangle />}
          title={m.states.unavailable.title}
          description={<span className="select-text">{m.states.unavailable.description(listing.reason)}</span>}
          actions={retry}
        />
      );
    case 'error':
      return (
        <StateView
          state="error"
          tone="destructive"
          icon={<AlertTriangle />}
          title={m.states.error.title}
          description={<span className="select-text">{m.states.error.description(listing.reason)}</span>}
          actions={retry}
        />
      );
    case 'repository':
      if (listing.entries.length === 0 && !listing.truncated) {
        return <StateView state="clean" icon={<CircleCheck />} title={m.states.clean.title} description={m.states.clean.description} />;
      }
      return <RepositoryExplorer projectId={projectId} />;
  }
}

function RepositoryExplorer({ projectId }: { projectId: string }) {
  const m = useMessages().changes;
  const state = useChangesStore((s) => s.projects[projectId]) ?? EMPTY_PROJECT_CHANGES;
  const select = useChangesStore((s) => s.select);
  const dismissGone = useChangesStore((s) => s.dismissSelectionGone);
  const query = useChangesStore((s) => s.query);
  const kinds = useChangesStore((s) => s.kinds);
  const collapsed = useChangesStore((s) => s.collapsed);
  const listRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState<number>(LIST_WIDTH.initial);

  const repo = state.data?.state === 'repository' ? state.data : null;
  const entries = useMemo(() => repo?.entries ?? [], [repo]);
  const entry = repo ? findEntry(repo.entries, state.selected) : null;
  const notCurrent = state.status === 'error';

  // Keyboard order of what the list shows (prev / next file buttons, ⌥↑/⌥↓).
  const order = useMemo(
    () => keyboardOrder(buildRows(groupEntries(filterEntries(entries, { query, kinds: new Set(kinds) })), new Set(collapsed))),
    [entries, query, kinds, collapsed],
  );
  const position = entry ? order.findIndex((e) => e.area === entry.area && e.path === entry.path) : -1;

  const onSelect = (key: EntryKey): void => select(projectId, key);
  const step = (delta: 1 | -1): void => {
    const next = moveSelection(order, state.selected, delta);
    if (next) onSelect(entryKeyOf(next));
  };

  // Focus moves to the list when the view opens on a repository with changes.
  useEffect(() => {
    if (document.activeElement === document.body) listRef.current?.focus();
  }, []);

  if (!repo) return null;
  const total = repo.counts.conflicted + repo.counts.staged + repo.counts.unstaged + repo.counts.untracked;

  return (
    <>
      {repo.truncated ? (
        <Banner tone="info" testId="changes-truncated-banner">
          <span data-total={total} data-shown={repo.entries.length}>
            {m.banners.truncated(repo.entries.length, total)}
          </span>
        </Banner>
      ) : null}
      {state.selectionGone ? (
        <Banner
          tone="info"
          testId="changes-selection-gone"
          actions={
            <Button size="sm" variant="ghost" onClick={() => dismissGone(projectId)}>
              {m.banners.dismiss}
            </Button>
          }
        >
          {m.banners.selectionGone}
        </Banner>
      ) : null}
      <div ref={containerRef} className="flex min-h-0 flex-1">
        <div className="flex min-h-0 shrink-0 flex-col border-r border-border-subtle" style={{ width: listWidth }}>
          <ChangesList
            entries={entries}
            selected={state.selected}
            onSelect={onSelect}
            onOpenDiff={() => {
              // The diff's scroll area when there is one (arrow keys / PageDown scroll it), else the viewer.
              const target = viewerRef.current?.querySelector<HTMLElement>('[data-testid="diff-scroll"]') ?? viewerRef.current;
              target?.focus();
            }}
            listRef={listRef}
            notCurrent={notCurrent}
          />
        </div>
        <Splitter containerRef={containerRef} width={listWidth} onResize={setListWidth} />
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', notCurrent && 'opacity-80')}>
          {entry ? (
            <DiffViewer
              projectId={projectId}
              repo={repo}
              entry={entry}
              diffState={state.diff}
              viewerRef={viewerRef}
              onBackToList={() => listRef.current?.focus()}
              onStep={step}
              hasPrevious={position > 0 || (position < 0 && order.length > 0)}
              hasNext={position >= 0 ? position < order.length - 1 : order.length > 0}
            />
          ) : (
            <div data-testid="diff-viewer-empty" className="flex min-h-0 flex-1">
              <EmptyState icon={<FileDiff />} title={m.diff.noSelection.title} description={m.diff.noSelection.description} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/** Vertical splitter between the list and the diff: drag, or ←/→ when focused. */
function Splitter({
  containerRef,
  width,
  onResize,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  width: number;
  onResize: (width: number) => void;
}) {
  const clamp = (value: number): number => {
    const total = containerRef.current?.clientWidth ?? 1000;
    return Math.round(Math.min(Math.max(value, LIST_WIDTH.min), Math.max(LIST_WIDTH.min, total * LIST_WIDTH.maxRatio)));
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent): void => onResize(clamp(startWidth + e.clientX - startX));
    const up = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      onResize(clamp(width + (event.key === 'ArrowRight' ? 24 : -24)));
    }
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className="app-no-drag -ml-px w-1 shrink-0 cursor-col-resize bg-transparent outline-none hover:bg-primary/30 focus-visible:bg-primary/40"
    />
  );
}
