import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { InspectorSnapshot } from '@termhub/shared/inspector';
import { ChevronRight, FileDiff, Info, RefreshCw, ScanSearch, SquareSlash, Bot, X } from 'lucide-react';

import { Badge } from '@renderer/components/ui/badge';
import { Button } from '@renderer/components/ui/button';
import { EmptyState } from '@renderer/components/ui/empty-state';
import { IconButton } from '@renderer/components/ui/icon-button';
import type { PaneSession } from '@renderer/hooks/use-shown-session';
import { formatDateTime, formatRelative } from '@renderer/lib/i18n/format';
import { commandsAgentFor, loadedSkillsCount, sectionFields } from '@renderer/lib/inspector-display';
import { cn } from '@renderer/lib/utils';
import { useCommandsStore } from '@renderer/stores/commands-store';
import { useInspectorStore, watchInspector } from '@renderer/stores/inspector-store';
import { useLanguage, useMessages } from '@renderer/stores/language-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSkillsStore } from '@renderer/stores/skills-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

import { CopyButton, FieldRow, Provenance, Section, useNow } from './InspectorParts';

const FIELD_SPACING = 'font-mono';

/**
 * Agent Inspector (Agent Intelligence phase 4): READ-ONLY side panel of the
 * Workspace for the ACTIVE pane's session. Technical observations only, each
 * with its state, source and read time. No button here stops, restarts, sends,
 * inserts or runs anything; the links only navigate.
 */
export function InspectorPanel({ pane }: { pane: PaneSession | null }) {
  const m = useMessages().inspector;
  const record = pane?.record ?? null;
  const sessionId = record?.id ?? null;
  const closeInspector = useUiStore((s) => s.closeInspector);
  const requestFocus = useWorkspaceStore((s) => s.requestFocus);
  const panelRef = useRef<HTMLElement>(null);
  const now = useNow(5000);

  const snapshot = useInspectorStore((s) => s.snapshot);
  const status = useInspectorStore((s) => s.status);
  const lastError = useInspectorStore((s) => s.lastError);
  const notFound = useInspectorStore((s) => s.notFound);
  const request = useInspectorStore((s) => s.request);

  // Fetch now, then keep fresh while mounted (= panel visible); stops when it closes or the session changes.
  useEffect(() => (sessionId ? watchInspector(useInspectorStore, sessionId) : undefined), [sessionId]);
  useEffect(() => panelRef.current?.focus(), []);

  const close = (): void => {
    closeInspector();
    requestFocus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      close();
    }
  };

  // The store may still hold the previous session for one render.
  const current = snapshot && snapshot.sessionId === sessionId ? snapshot : null;
  const snapshotStale = current !== null && status === 'error';

  const body = (() => {
    if (!pane || (!record && !pane.unlinked)) {
      return (
        <EmptyState className="w-full" icon={<ScanSearch />} title={m.empty.noSession.title} description={m.empty.noSession.description} />
      );
    }
    if (!record) {
      return (
        <EmptyState className="w-full" icon={<ScanSearch />} title={m.empty.unlinked.title} description={m.empty.unlinked.description} />
      );
    }
    if (notFound) {
      return (
        <EmptyState
          className="w-full"
          icon={<ScanSearch />}
          tone="warning"
          title={m.empty.notFound.title}
          description={m.empty.notFound.description}
        />
      );
    }
    return (
      <>
        {lastError ? (
          <div
            role="alert"
            data-testid="inspector-error"
            className="border-b border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive"
          >
            {current ? m.error.banner(lastError.message) : m.error.bannerNoValues(lastError.message)}
          </div>
        ) : null}
        {!current ? (
          lastError ? null : (
            <p data-testid="inspector-loading" className="px-3 py-3 text-xs text-muted-foreground">
              {m.loading}
            </p>
          )
        ) : (
          <SnapshotView snapshot={current} now={now} stale={snapshotStale} />
        )}
        <LinksSection projectId={record.projectId} agentType={record.agentType} />
      </>
    );
  })();

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-testid="inspector-panel"
      data-session-id={sessionId ?? undefined}
      data-status={status}
      aria-label={m.label}
      onKeyDown={onKeyDown}
      className="flex w-[340px] max-w-[45%] min-w-[260px] shrink-0 flex-col border-l border-border-subtle bg-background outline-none"
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border-subtle px-3">
        <ScanSearch className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{m.title}</h2>
        {record ? (
          <Button
            size="sm"
            variant="outline"
            data-testid="inspector-refresh"
            title={m.refreshTitle}
            disabled={status === 'loading' && !current}
            onClick={() => void request('manual')}
          >
            <RefreshCw aria-hidden />
            {m.refresh}
          </Button>
        ) : null}
        <IconButton label={m.closeTitle} data-testid="inspector-close" onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <p className="border-b border-border-subtle px-3 py-1.5 text-2xs text-subtle-foreground">{m.readOnly}</p>
        {body}
      </div>
    </aside>
  );
}

function SnapshotView({ snapshot, now, stale }: { snapshot: InspectorSnapshot; now: number; stale: boolean }) {
  const m = useMessages().inspector;
  const language = useLanguage();
  const v = m.values;
  const date = (at: number): string => formatDateTime(language, at);
  const rel = (at: number): string => formatRelative(language, at - now);
  const common = { now, snapshotStale: stale };
  const { session, tmux, agent, git, usage, history } = snapshot;

  return (
    <>
      <Section id="session" title={m.sections.session} fields={sectionFields(snapshot, 'session')} {...common}>
        {(p) => (
          <>
            <FieldRow id="session-name" label={m.fields.name} field={session.name} showProvenance={p} {...common} render={(x) => x} />
            <FieldRow
              id="session-agent"
              label={m.fields.agent}
              field={session.agentType}
              showProvenance={p}
              {...common}
              render={(x) => v.agentTypes[x]}
            />
            <FieldRow
              id="session-status"
              label={m.fields.status}
              field={session.status}
              showProvenance={p}
              {...common}
              render={(x) => v.status[x]}
            />
            <FieldRow
              id="session-directory"
              label={m.fields.directory}
              field={session.workingDirectory}
              showProvenance={p}
              {...common}
              render={(x) => <span className={cn(FIELD_SPACING, 'break-all')}>{x}</span>}
              actions={(x) => <CopyButton text={x} label={m.copy.directory} testId="inspector-copy-directory" />}
            />
            <FieldRow
              id="session-startup"
              label={m.fields.startup}
              field={session.startupMode}
              showProvenance={p}
              {...common}
              render={(x) => v.startup[x]}
            />
            <FieldRow
              id="session-created"
              label={m.fields.created}
              field={session.createdAt}
              showProvenance={p}
              {...common}
              render={date}
            />
            <FieldRow
              id="session-updated"
              label={m.fields.updated}
              field={session.updatedAt}
              showProvenance={p}
              {...common}
              render={date}
            />
            <FieldRow
              id="session-last-active"
              label={m.fields.lastActive}
              field={session.lastActiveAt}
              showProvenance={p}
              {...common}
              render={date}
            />
            <FieldRow
              id="session-conversation"
              label={m.fields.conversation}
              field={session.conversationIdTail}
              showProvenance={p}
              {...common}
              render={(x) => (
                <span className="font-mono" title={v.conversationTailTitle}>
                  {v.conversationTail(x)}
                </span>
              )}
            />
            <FieldRow
              id="session-tmux-name"
              label={m.fields.tmuxName}
              field={session.tmuxSessionName}
              showProvenance={p}
              {...common}
              render={(x) => <span className={cn(FIELD_SPACING, 'break-all')}>{x}</span>}
              actions={(x) => <CopyButton text={x} label={m.copy.tmuxName} testId="inspector-copy-tmux-name" />}
            />
          </>
        )}
      </Section>

      <Section id="process" title={m.sections.process} fields={sectionFields(snapshot, 'process')} {...common}>
        {(p) => (
          <>
            <FieldRow
              id="process-presence"
              label={m.fields.presence}
              field={tmux.presence}
              showProvenance={p}
              {...common}
              render={(x) => v.presence[x]}
            />
            <FieldRow
              id="process-pane"
              label={m.fields.pane}
              field={tmux.pane}
              showProvenance={p}
              {...common}
              render={(x) => (
                <span data-pane-exited={x.exited ? 'true' : 'false'}>
                  {x.exited ? <Badge variant="warning">{v.pane.exited}</Badge> : null}
                  <span className="block font-mono">{v.pane.foreground(x.foregroundCommand)}</span>
                  <span className="block font-mono">{v.pane.pid(x.pid)}</span>
                  <span className="block text-2xs text-subtle-foreground">{v.pane.observation}</span>
                </span>
              )}
            />
            <FieldRow
              id="process-activity"
              label={m.fields.activity}
              field={tmux.activityAt}
              showProvenance={p}
              {...common}
              render={(x) => (
                <span title={date(x)}>
                  {rel(x)} <span className="text-subtle-foreground">({date(x)})</span>
                </span>
              )}
            />
            <FieldRow
              id="process-clients"
              label={m.fields.clients}
              field={tmux.attachedClients}
              showProvenance={p}
              {...common}
              render={v.clients}
            />
            <FieldRow
              id="process-size"
              label={m.fields.size}
              field={tmux.size}
              showProvenance={p}
              {...common}
              render={(x) => v.size(x.width, x.height)}
            />
          </>
        )}
      </Section>

      <Section id="agent" title={m.sections.agent} fields={sectionFields(snapshot, 'agent')} {...common}>
        {(p) => (
          <FieldRow
            id="agent-installation"
            label={m.fields.installation}
            field={agent.installation}
            showProvenance={p}
            {...common}
            render={(x) => (
              <span>
                <span className="block">{v.installation.status[x.status]}</span>
                <span className="block">{x.version ? v.installation.version(x.version) : v.installation.versionUnknown}</span>
                {x.path ? <span className="block font-mono break-all">{v.installation.path(x.path)}</span> : null}
              </span>
            )}
          />
        )}
      </Section>

      <Section id="git" title={m.sections.git} fields={sectionFields(snapshot, 'git')} {...common}>
        {(p) => (
          <FieldRow
            id="git-status"
            label={m.fields.git}
            field={git.status}
            showProvenance={p}
            {...common}
            render={(x) => (
              <span>
                <span className="block font-mono">{x.detached ? v.git.detached : x.branch ? v.git.branch(x.branch) : v.git.noBranch}</span>
                <span className="block">{x.clean ? v.git.clean : v.git.modified(x.counts.changed)}</span>
                {!x.clean ? (
                  <span className="block text-2xs text-subtle-foreground">
                    {v.git.counts(x.counts.staged, x.counts.unstaged, x.counts.untracked, x.counts.conflicted)}
                  </span>
                ) : null}
              </span>
            )}
          />
        )}
      </Section>

      <Section id="usage" title={m.sections.usage} fields={sectionFields(snapshot, 'usage')} {...common}>
        {(p) => (
          <>
            <FieldRow
              id="usage-tokens"
              label={m.fields.usedTokens}
              field={usage.usedTokens}
              showProvenance={p}
              {...common}
              render={(x) => v.tokens(x)}
            />
            <FieldRow
              id="usage-limit"
              label={m.fields.contextLimit}
              field={usage.contextLimit}
              showProvenance={p}
              {...common}
              render={(x) => v.limit(x)}
            />
          </>
        )}
      </Section>

      <Section id="history" title={m.sections.history} fields={sectionFields(snapshot, 'history')} {...common}>
        {(p) => (
          <FieldRow
            id="history-events"
            label={m.fields.events}
            field={history}
            showProvenance={p}
            {...common}
            render={(events) =>
              events.length === 0 ? (
                <span className="text-muted-foreground">{v.events.none}</span>
              ) : (
                <ul data-testid="inspector-events" className="space-y-0.5">
                  {events.map((event, i) => (
                    <li key={`${event.at}-${i}`} className="flex justify-between gap-2">
                      <span>{v.events.types[event.type]}</span>
                      <span className="text-subtle-foreground" title={date(event.at)}>
                        {rel(event.at)}
                      </span>
                    </li>
                  ))}
                </ul>
              )
            }
          />
        )}
      </Section>

      {snapshot.notices.length > 0 ? (
        <details data-testid="inspector-notices" className="group border-b border-border-subtle px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground select-none [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-3 transition-transform group-open:rotate-90" aria-hidden />
            <Info className="size-3" aria-hidden />
            {m.notices.title}
          </summary>
          <ul className="mt-1.5 space-y-1.5 text-2xs text-muted-foreground">
            {snapshot.notices.map((notice) => (
              <li key={notice} data-notice={notice}>
                {m.notices.items[notice]}
              </li>
            ))}
          </ul>
          <div className="mt-1.5">
            <Provenance sources={['database']} checkedAt={snapshot.checkedAt} now={now} />
          </div>
        </details>
      ) : null}
    </>
  );
}

/** Navigation only: nothing here runs, scans or opens a link. */
function LinksSection({ projectId, agentType }: { projectId: string; agentType: 'claude-code' | 'codex' | 'shell' }) {
  const m = useMessages().inspector;
  const skillsCount = useSkillsStore((s) => loadedSkillsCount(s.scopes, projectId));
  const navigate = useUiStore((s) => s.navigate);
  const openAgents = useUiStore((s) => s.openAgents);
  const catalog = commandsAgentFor(agentType);

  const openChanges = async (): Promise<void> => {
    await useProjectsStore.getState().select(projectId);
    navigate('changes');
  };
  const openSkills = async (): Promise<void> => {
    await useProjectsStore.getState().select(projectId);
    openAgents('skills');
  };
  const openCommands = (): void => {
    if (catalog) useCommandsStore.getState().setAgent(catalog);
    openAgents('commands');
  };

  return (
    <section data-testid="inspector-section-links" className="px-3 py-2">
      <h3 className="mb-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{m.sections.links}</h3>
      <div className="flex flex-col gap-1">
        <Button
          size="sm"
          variant="outline"
          className="justify-start"
          data-testid="inspector-link-changes"
          title={m.links.changesHint}
          onClick={() => void openChanges()}
        >
          <FileDiff aria-hidden />
          {m.links.changes}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="justify-start"
          data-testid="inspector-link-skills"
          title={m.links.skillsHint}
          onClick={() => void openSkills()}
        >
          <Bot aria-hidden />
          {m.links.skills}
          <span data-testid="inspector-skills-count" className="ml-auto text-2xs text-subtle-foreground">
            {skillsCount === null ? m.links.skillsNotLoaded : m.links.skillsCount(skillsCount)}
          </span>
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="justify-start"
          data-testid="inspector-link-commands"
          title={m.links.commandsHint}
          onClick={openCommands}
        >
          <SquareSlash aria-hidden />
          {m.links.commands}
        </Button>
      </div>
    </section>
  );
}
