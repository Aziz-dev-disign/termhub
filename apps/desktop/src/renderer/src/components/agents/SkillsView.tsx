import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SkillsReady } from '@termhub/shared';
import type { Language } from '@termhub/shared/language';
import { AlertTriangle, BookOpen, MousePointerClick, RotateCw, Sparkles } from 'lucide-react';

import { Banner } from '@renderer/components/changes/changes-ui';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { errorMessage } from '@renderer/lib/app-error';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { scopeKeyOf } from '@renderer/lib/skills-display';
import { findSkill, type SkillKey } from '@renderer/lib/skills-filter';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import {
  EMPTY_SCOPE_SKILLS,
  SCAN_FAILED,
  effectiveProjectId,
  useSkillsStore,
  useSkillsWatch,
  type SkillsFetchError,
} from '@renderer/stores/skills-store';

import { SkillDetail } from './SkillDetail';
import { SkillsList } from './SkillsList';
import { SkillsLocations } from './SkillsLocations';
import { SkillsToolbar } from './SkillsToolbar';
import { SKILLS_LIST_INITIAL_WIDTH, Splitter } from './skills-ui';

const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit' };

/**
 * Skills sub-view of Agents (Agent Intelligence phase 2): READ-ONLY explorer
 * of the Claude Code and Codex skills of a scope. Mounted only while shown:
 * Main watches the skill locations only meanwhile (useSkillsWatch).
 */
export function SkillsView() {
  const projects = useProjectsStore((s) => s.projects);
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const scopeChoice = useSkillsStore((s) => s.scopeChoice);
  const setScopeChoice = useSkillsStore((s) => s.setScopeChoice);
  const locationsOpen = useSkillsStore((s) => s.locationsOpen);
  const toggleLocations = useSkillsStore((s) => s.toggleLocations);
  const list = useSkillsStore((s) => s.list);
  const projectId = effectiveProjectId(scopeChoice, selectedProjectId);
  const state = useSkillsStore((s) => s.scopes[scopeKeyOf(projectId)]) ?? EMPTY_SCOPE_SKILLS;
  const projectName = projects.find((p) => p.id === selectedProjectId)?.name ?? null;

  useSkillsWatch(projectId);

  const forceRefresh = useCallback(() => void list(projectId, { force: true }), [list, projectId]);

  return (
    <div data-testid="skills-view" data-status={state.status} data-project-id={projectId ?? ''} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <SkillsToolbar
        scopeChoice={scopeChoice}
        onScopeChange={setScopeChoice}
        projectName={projectName}
        data={state.data}
        status={state.status}
        locationsOpen={locationsOpen}
        onToggleLocations={toggleLocations}
        onRefresh={forceRefresh}
      />
      <RefreshAnnouncer status={state.status} />
      <SkillsBody projectId={projectId} noProject={scopeChoice === 'project' && selectedProjectId === null} onRetry={forceRefresh} />
    </div>
  );
}

function RefreshAnnouncer({ status }: { status: string }) {
  const t = useMessages().skills.toolbar;
  const text = status === 'loading' ? t.refreshing : status === 'ready' ? t.refreshed : '';
  return (
    <span className="sr-only" aria-live="polite" data-testid="skills-live">
      {text}
    </span>
  );
}

function StateView({ kind, icon, title, description, tone, actions }: { kind: string; icon: ReactNode; title: string; description?: ReactNode; tone?: 'default' | 'warning' | 'destructive'; actions?: ReactNode }) {
  return (
    <div data-testid="skills-state" data-kind={kind} className="flex min-h-0 flex-1">
      <EmptyState className="w-full" icon={icon} title={title} description={description} tone={tone} actions={actions} />
    </div>
  );
}

function failureText(error: SkillsFetchError, language: Language, m: ReturnType<typeof useMessages>['skills']): string {
  return error.code === SCAN_FAILED ? m.viewStates.error.description(error.message) : errorMessage(error, language);
}

function SkillsBody({ projectId, noProject, onRetry }: { projectId: string | null; noProject: boolean; onRetry: () => void }) {
  const m = useMessages().skills;
  const language = useLanguage();
  const state = useSkillsStore((s) => s.scopes[scopeKeyOf(projectId)]) ?? EMPTY_SCOPE_SKILLS;
  const locationsOpen = useSkillsStore((s) => s.locationsOpen);
  const toggleLocations = useSkillsStore((s) => s.toggleLocations);
  const retry = (
    <Button size="sm" variant="outline" onClick={onRetry} data-testid="skills-retry">
      <RotateCw aria-hidden />
      {m.viewStates.retry}
    </Button>
  );

  const data = state.data;
  if (!data) {
    if (state.status === 'error' && state.lastError) {
      return (
        <StateView
          kind="error"
          tone="destructive"
          icon={<AlertTriangle />}
          title={m.viewStates.error.title}
          description={<span className="select-text">{failureText(state.lastError, language, m)}</span>}
          actions={retry}
        />
      );
    }
    return <StateView kind="loading" icon={<BookOpen />} title={m.viewStates.loading} />;
  }

  const notCurrent = state.status === 'error';
  return (
    <>
      {noProject ? (
        <Banner tone="info" testId="skills-no-project">
          {m.viewStates.noProjectHint}
        </Banner>
      ) : null}
      {notCurrent && state.lastError ? (
        <Banner
          tone="warning"
          role="alert"
          testId="skills-error-banner"
          actions={
            <Button size="sm" variant="ghost" onClick={onRetry}>
              {m.banners.retry}
            </Button>
          }
        >
          <span className="font-medium" data-failed-at={state.lastError.at} data-checked-at={data.checkedAt}>
            {m.banners.refreshFailed(formatDateTime(language, state.lastError.at, TIME), formatDateTime(language, data.checkedAt, TIME))}
          </span>{' '}
          <span className="text-muted-foreground select-text">{failureText(state.lastError, language, m)}</span>
        </Banner>
      ) : null}
      {data.truncated ? (
        <div data-testid="skills-state" data-kind="truncated">
          <Banner tone="info" testId="skills-truncated-banner">
            {m.viewStates.truncated(data.entries.length)}
          </Banner>
        </div>
      ) : null}
      {locationsOpen ? <SkillsLocations data={data} onClose={toggleLocations} /> : null}
      {data.entries.length === 0 && data.removed.length === 0 ? (
        <StateView kind="empty" icon={<Sparkles />} title={m.viewStates.empty.title} description={m.viewStates.empty.description} />
      ) : (
        <SkillsExplorer projectId={projectId} data={data} notCurrent={notCurrent} />
      )}
    </>
  );
}

function SkillsExplorer({ projectId, data, notCurrent }: { projectId: string | null; data: SkillsReady; notCurrent: boolean }) {
  const m = useMessages().skills;
  const sk = scopeKeyOf(projectId);
  const selected = useSkillsStore((s) => s.scopes[sk]?.selected ?? null);
  const selectionGone = useSkillsStore((s) => s.scopes[sk]?.selectionGone ?? false);
  const detail = useSkillsStore((s) => s.scopes[sk]?.detail ?? EMPTY_SCOPE_SKILLS.detail);
  const select = useSkillsStore((s) => s.select);
  const dismissGone = useSkillsStore((s) => s.dismissSelectionGone);
  const listRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState<number>(SKILLS_LIST_INITIAL_WIDTH);

  const entry = findSkill(data.entries, selected);
  const onSelect = (key: SkillKey): void => select(projectId, key);

  // Focus moves to the list when the view opens.
  useEffect(() => {
    if (document.activeElement === document.body) listRef.current?.focus();
  }, []);

  return (
    <>
      {selectionGone ? (
        <Banner
          tone="info"
          testId="skills-selection-gone"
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
          <SkillsList
            entries={data.entries}
            removed={data.removed}
            indexedBefore={data.indexedBefore}
            selected={selected}
            onSelect={onSelect}
            onOpenDetail={() => viewerRef.current?.focus()}
            listRef={listRef}
            notCurrent={notCurrent}
          />
        </div>
        <Splitter containerRef={containerRef} width={listWidth} onResize={setListWidth} />
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', notCurrent && 'opacity-80')}>
          {entry ? (
            <SkillDetail
              projectId={projectId}
              data={data}
              entry={entry}
              detail={detail}
              viewerRef={viewerRef}
              onBackToList={() => listRef.current?.focus()}
              onSelect={onSelect}
            />
          ) : (
            <div data-testid="skill-detail-empty" className="flex min-h-0 flex-1">
              <EmptyState className="w-full" icon={<MousePointerClick />} title={m.detail.noSelection.title} description={m.detail.noSelection.description} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
