import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CatalogAgent, CommandAgent, SkillEntry } from '@termhub/shared';
import { AlertTriangle, BookOpen, MousePointerClick, RotateCw, Sparkles } from 'lucide-react';

import { Banner } from '@renderer/components/changes/changes-ui';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { errorMessage } from '@renderer/lib/app-error';
import { copyText } from '@renderer/lib/clipboard';
import { driftText, formatCatalogDay, installationNotice, isCommandAgent } from '@renderer/lib/commands-display';
import { agentCommandView, findCommand, termhubCommandView, type CommandView } from '@renderer/lib/commands-filter';
import { formatDateTime } from '@renderer/lib/i18n/format';
import { scopeKeyOf } from '@renderer/lib/skills-display';
import { skillKeyOf } from '@renderer/lib/skills-filter';
import { buildTermHubActions } from '@renderer/lib/termhub-actions';
import { cn } from '@renderer/lib/utils';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { EMPTY_AGENT_COMMANDS, useCommandsStore } from '@renderer/stores/commands-store';
import { useSkillsStore } from '@renderer/stores/skills-store';
import { useUiStore } from '@renderer/stores/ui-store';

import { CommandDetail } from './CommandDetail';
import { CommandsList } from './CommandsList';
import { CommandsToolbar } from './CommandsToolbar';
import { useFeedback, SKILLS_LIST_INITIAL_WIDTH, Splitter } from './skills-ui';

const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit' };
const NO_SKILLS: readonly SkillEntry[] = [];

/**
 * Commands sub-view of Agents (Agent Intelligence phase 3): the READ-ONLY
 * Agent Command Center. Nothing here runs, inserts or opens a command: the
 * only actions are Refresh (re-reads the installed version and its help, as
 * Settings › Agents does) and copying text.
 */
export function CommandsView() {
  const m = useMessages();
  const language = useLanguage();
  const agent = useCommandsStore((s) => s.agent);
  const setAgent = useCommandsStore((s) => s.setAgent);
  const list = useCommandsStore((s) => s.list);
  const sourcesOpen = useCommandsStore((s) => s.sourcesOpen);
  const toggleSources = useCommandsStore((s) => s.toggleSources);
  const state = useCommandsStore((s) => (isCommandAgent(agent) ? s.listings[agent] : null)) ?? EMPTY_AGENT_COMMANDS;
  const data = isCommandAgent(agent) ? state.data : null;

  // Load the shown agent's catalog (a plain list reuses one already in flight).
  useEffect(() => {
    if (isCommandAgent(agent)) void list(agent);
  }, [agent, list]);

  // Skills Explorer cross-reference: the NORMAL global listing, never a second discovery.
  const skillsLoaded = useSkillsStore((s) => s.scopes[scopeKeyOf(null)]?.data !== null && s.scopes[scopeKeyOf(null)]?.data !== undefined);
  useEffect(() => {
    if (agent === 'claude-code' && !skillsLoaded) void useSkillsStore.getState().list(null);
  }, [agent, skillsLoaded]);

  const refresh = useCallback(() => {
    if (isCommandAgent(agent)) void list(agent, { refresh: true });
  }, [agent, list]);

  const termhubViews = useMemo(() => buildTermHubActions(m).map(termhubCommandView), [m]);
  const views = useMemo<CommandView[]>(
    () => (agent === 'termhub' ? termhubViews : (data?.entries ?? []).map((entry) => agentCommandView(entry, language))),
    [agent, termhubViews, data, language],
  );

  const total = agent === 'termhub' ? views.length : data ? views.length : null;

  return (
    <div data-testid="commands-view" data-agent={agent} data-status={state.status} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <CommandsToolbar
        agent={agent}
        onAgentChange={setAgent}
        data={data}
        status={state.status}
        total={total}
        sourcesOpen={sourcesOpen}
        onToggleSources={toggleSources}
        onRefresh={refresh}
      />
      <span className="sr-only" aria-live="polite" data-testid="commands-live">
        {state.status === 'loading' ? m.commands.toolbar.refreshing : state.status === 'ready' ? m.commands.toolbar.refreshed : ''}
      </span>
      <CommandsBody agent={agent} views={views} onRetry={refresh} />
    </div>
  );
}

function StateView({ kind, icon, title, description, tone, actions }: { kind: string; icon: ReactNode; title: string; description?: ReactNode; tone?: 'default' | 'warning' | 'destructive'; actions?: ReactNode }) {
  return (
    <div data-testid="commands-state" data-kind={kind} className="flex min-h-0 flex-1">
      <EmptyState className="w-full" icon={icon} title={title} description={description} tone={tone} actions={actions} />
    </div>
  );
}

/** Documentation pages the catalog was written from, with their dates, gaps and the local help it was compared with. */
function SourcesPanel({ agent, onClose }: { agent: CatalogAgent; onClose: () => void }) {
  const m = useMessages().commands;
  const s = m.sources;
  const language = useLanguage();
  const [feedback, showFeedback] = useFeedback();
  const data = useCommandsStore((st) => (isCommandAgent(agent) ? st.listings[agent].data : null));
  return (
    <section data-testid="commands-sources" aria-label={s.title} className="max-h-[40%] shrink-0 overflow-y-auto border-b border-border-subtle bg-surface-1 px-3 py-2">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{s.title}</h3>
        {feedback ? <span className={cn('text-2xs', feedback.kind === 'ok' ? 'text-success' : 'text-destructive')}>{feedback.text}</span> : null}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>
          {s.close}
        </Button>
      </div>
      {data ? (
        <>
          <ul className="flex flex-col gap-1.5">
            {data.meta.docs.map((doc) => (
              <li key={doc.url} data-testid="commands-source-doc" className="text-sm">
                <span className="font-medium">{doc.title}</span>{' '}
                <span className="text-xs text-muted-foreground">
                  {s.readOn(formatCatalogDay(language, doc.verifiedOn))} · {doc.docVersion ? s.docVersion(doc.docVersion) : s.noDocVersion}
                </span>
                <code className="block font-mono text-xs break-all select-text">{doc.url}</code>
                {doc.gaps.length > 0 ? (
                  <span className="block text-xs text-warning">
                    {s.gaps} {doc.gaps.map((gap) => gap[language]).join(' ')}
                  </span>
                ) : null}
                <Button size="sm" variant="outline" className="mt-0.5" onClick={() => showFeedback(copyText(doc.url) ? { kind: 'ok', text: m.detail.copied } : { kind: 'error', text: m.detail.copyFailed })}>
                  {s.copyUrl}
                </Button>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {data.meta.localVersionAtVerification ? s.localAtVerification(data.meta.localVersionAtVerification) : s.localAtVerificationNone}
          </p>
          <p data-testid="commands-help-state" data-state={data.help.state} className="text-xs text-muted-foreground">
            {data.help.state === 'ok' || data.help.state === 'truncated'
              ? s.help[data.help.state](data.help.options, data.help.subcommands)
              : s.help[data.help.state]}
          </p>
        </>
      ) : agent === 'termhub' ? (
        <p className="text-sm text-muted-foreground">{s.termhub}</p>
      ) : null}
      <p className="mt-1 text-2xs text-subtle-foreground">{s.linksNote}</p>
    </section>
  );
}

function CommandsBody({ agent, views, onRetry }: { agent: CatalogAgent; views: readonly CommandView[]; onRetry: () => void }) {
  const m = useMessages().commands;
  const language = useLanguage();
  const state = useCommandsStore((s) => (isCommandAgent(agent) ? s.listings[agent] : null)) ?? EMPTY_AGENT_COMMANDS;
  const sourcesOpen = useCommandsStore((s) => s.sourcesOpen);
  const toggleSources = useCommandsStore((s) => s.toggleSources);
  const data = isCommandAgent(agent) ? state.data : null;
  const agentLabel = m.agents[agent];
  const retry = (
    <Button size="sm" variant="outline" onClick={onRetry} data-testid="commands-retry">
      <RotateCw aria-hidden />
      {m.viewStates.retry}
    </Button>
  );

  if (isCommandAgent(agent) && !data) {
    if (state.status === 'error' && state.lastError) {
      return (
        <StateView
          kind="error"
          tone="destructive"
          icon={<AlertTriangle />}
          title={m.viewStates.error.title}
          description={<span className="select-text">{errorMessage(state.lastError, language)}</span>}
          actions={retry}
        />
      );
    }
    return <StateView kind="loading" icon={<BookOpen />} title={m.viewStates.loading} />;
  }

  const notCurrent = state.status === 'error';
  const notice = data ? installationNotice(data.installation, agentLabel, m) : null;
  return (
    <>
      {notice ? (
        <Banner tone="info" testId="commands-install-banner">
          {notice}
        </Banner>
      ) : null}
      {data && data.installation.status === 'available' && (data.help.state === 'unavailable' || data.help.state === 'unparsed') ? (
        <Banner tone="info" testId="commands-help-banner">
          {m.banners.helpUnreadable(agentLabel)}
        </Banner>
      ) : null}
      {data && data.versionDrift && data.installation.status === 'available' ? (
        <Banner tone="warning" testId="commands-drift">
          {driftText(data, m)}
        </Banner>
      ) : null}
      {notCurrent && state.lastError && data ? (
        <Banner
          tone="warning"
          role="alert"
          testId="commands-error-banner"
          actions={
            <Button size="sm" variant="ghost" onClick={onRetry}>
              {m.banners.retry}
            </Button>
          }
        >
          {m.banners.refreshFailed(formatDateTime(language, state.lastError.at, TIME), formatDateTime(language, data.checkedAt, TIME))}{' '}
          <span className="text-muted-foreground select-text">{errorMessage(state.lastError, language)}</span>
        </Banner>
      ) : null}
      {sourcesOpen ? <SourcesPanel agent={agent} onClose={toggleSources} /> : null}
      {views.length === 0 ? (
        <StateView kind="empty" icon={<Sparkles />} title={m.viewStates.empty.title} description={m.viewStates.empty.description} />
      ) : (
        <CommandsExplorer agent={agent} views={views} notCurrent={notCurrent} />
      )}
    </>
  );
}

function CommandsExplorer({ agent, views, notCurrent }: { agent: CatalogAgent; views: readonly CommandView[]; notCurrent: boolean }) {
  const m = useMessages().commands;
  const selected = useCommandsStore((s) => s.selected[agent]);
  const selectionGone = useCommandsStore((s) => s.selectionGone[agent]);
  const select = useCommandsStore((s) => s.select);
  const dismissGone = useCommandsStore((s) => s.dismissSelectionGone);
  const reconcile = useCommandsStore((s) => s.reconcileSelection);
  const listing = useCommandsStore((s) => (isCommandAgent(agent) ? s.listings[agent].data : null));
  const skills = useSkillsStore((s) => s.scopes[scopeKeyOf(null)]?.data?.entries) ?? NO_SKILLS;
  const listRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [listWidth, setListWidth] = useState<number>(SKILLS_LIST_INITIAL_WIDTH);

  const view = findCommand(views, selected);

  // TermHub actions are computed here (a language change can rename them): drop a selection that is gone.
  useEffect(() => {
    reconcile(agent, new Set(views.map((v) => v.id)));
  }, [agent, views, reconcile]);

  useEffect(() => {
    if (document.activeElement === document.body) listRef.current?.focus();
  }, []);

  const openSkill = (skill: SkillEntry): void => {
    const skillsStore = useSkillsStore.getState();
    skillsStore.setQuery(skill.name);
    skillsStore.select(null, skillKeyOf(skill));
    useUiStore.getState().setAgentsView('skills');
  };

  return (
    <>
      {selectionGone ? (
        <Banner
          tone="info"
          testId="commands-selection-gone"
          actions={
            <Button size="sm" variant="ghost" onClick={() => dismissGone(agent)}>
              {m.banners.dismiss}
            </Button>
          }
        >
          {m.banners.selectionGone}
        </Banner>
      ) : null}
      <div ref={containerRef} className="flex min-h-0 flex-1">
        <div className="flex min-h-0 shrink-0 flex-col border-r border-border-subtle" style={{ width: listWidth }}>
          <CommandsList
            agent={agent}
            views={views}
            selected={selected}
            onSelect={(id) => select(agent, id)}
            onOpenDetail={() => viewerRef.current?.focus()}
            listRef={listRef}
            notCurrent={notCurrent}
          />
        </div>
        <Splitter containerRef={containerRef} width={listWidth} onResize={setListWidth} />
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', notCurrent && 'opacity-80')}>
          {view ? (
            <CommandDetail
              view={view}
              listing={listing}
              views={views}
              skills={skills}
              viewerRef={viewerRef}
              onBackToList={() => listRef.current?.focus()}
              onSelect={(id) => select(agent, id)}
              onOpenSkill={openSkill}
            />
          ) : (
            <div data-testid="commands-detail-empty" className="flex min-h-0 flex-1">
              <EmptyState className="w-full" icon={<MousePointerClick />} title={m.detail.noSelection.title} description={m.detail.noSelection.description} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}
