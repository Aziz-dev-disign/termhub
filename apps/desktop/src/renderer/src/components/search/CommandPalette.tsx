import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Project, TermHubSession, TmuxSessionInfo } from '@termhub/shared';
import { Search, Settings as SettingsIcon, Sparkles, SquareTerminal } from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { useProjectExpansion } from '@renderer/components/projects/project-expansion';
import { ProjectAvatar } from '@renderer/components/projects/ProjectAvatar';
import { Dialog, DialogContent, DialogTitle } from '@renderer/components/ui/dialog';
import { Kbd } from '@renderer/components/ui/kbd';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { runAppAction } from '@renderer/hooks/use-global-shortcuts';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { PALETTE_ACTIONS } from '@renderer/lib/palette-action-list';
import { copyText } from '@renderer/lib/clipboard';
import { createPaletteLoader, PALETTE_COMMAND_AGENTS, sourceLine } from '@renderer/lib/palette-loading';
import { applyPaletteEffect, decidePaletteEffect } from '@renderer/lib/palette-run';
import { moveSelection, searchPalette, type PaletteEntry } from '@renderer/lib/palette-search';
import { parsePaletteQuery } from '@renderer/lib/palette-contract';
import { buildNewPaletteItems, skillEntriesOf, type NewPaletteItem } from '@renderer/lib/palette-sources';
import { scopeKeyOf } from '@renderer/lib/skills-display';
import { AGENT_LABEL, isLiveSession, SESSION_STATUS_META } from '@renderer/lib/session-status';
import { shortSessionId } from '@renderer/lib/tmux-names';
import { cn } from '@renderer/lib/utils';
import { isPaletteActionAvailable, type PaletteActionContext } from '@renderer/lib/palette-actions';
import { terminalActions } from '@renderer/lib/terminal-registry';
import { canAddTab, splitBlockedReason } from '@renderer/lib/workspace-layout';
import { openTargetPhrase } from '@renderer/lib/workspace-preferences';
import { useCommandsStore } from '@renderer/stores/commands-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSkillsStore } from '@renderer/stores/skills-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';
import type { Messages } from '@renderer/lib/i18n/messages';
import { getMessages, useLanguage, useMessages } from '@renderer/stores/language-store';

/** Palette actions (lib/palette-action-list.ts); names and keywords: `m.search.actions[id]`. */
const ACTIONS = PALETTE_ACTIONS;

type Item =
  | (PaletteEntry &
  (
    | { kind: 'session'; session: TermHubSession; project: Project | undefined }
    | { kind: 'unlinked'; tmux: TmuxSessionInfo }
    | { kind: 'project'; project: Project }
    | { kind: 'action'; action: (typeof ACTIONS)[number] }
  ))
  | NewPaletteItem;

function buildItems(
  projects: readonly Project[],
  sessions: readonly TermHubSession[],
  unlinked: readonly TmuxSessionInfo[],
  actionContext: PaletteActionContext,
  m: Messages,
): Item[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const items: Item[] = [];
  for (const session of sessions) {
    const project = byId.get(session.projectId);
    items.push({
      kind: 'session',
      id: session.id,
      name: session.name,
      fields: [
        session.workingDirectory,
        project?.name ?? '',
        project?.path ?? '',
        AGENT_LABEL[session.agentType],
        m.sessions.status[session.status].label,
        session.tmuxSessionName,
      ],
      live: isLiveSession(session),
      session,
      project,
    });
  }
  for (const tmux of unlinked) {
    items.push({ kind: 'unlinked', id: tmux.name, name: tmux.name, fields: m.search.unlinkedKeywords.split(', '), live: true, tmux });
  }
  for (const project of projects) {
    items.push({ kind: 'project', id: project.id, name: project.name, fields: [project.path], project });
  }
  for (const action of ACTIONS) {
    if (!isPaletteActionAvailable(action.id, actionContext)) continue;
    const text = m.search.actions[action.id];
    items.push({ kind: 'action', id: action.id, name: text.name, fields: text.keywords.split(', '), action });
  }
  return items;
}

function currentActionContext(canCreateSession: boolean): PaletteActionContext {
  const workspace = useWorkspaceStore.getState();
  const activeTab = workspace.tabs.find((t) => t.id === workspace.activeTabId);
  return {
    canCreateSession,
    tabCount: workspace.tabs.length,
    canAddTab: canAddTab(workspace),
    canSplit: splitBlockedReason(activeTab, getMessages().workspace) === null,
    hasActiveTerminal: terminalActions(useTerminalStore.getState().activePaneId) !== undefined,
    inWorkspace: useUiStore.getState().view === 'workspace',
  };
}

/**
 * Global search (Cmd+K, CDC §14): projects, TermHub sessions, unlinked tmux
 * sessions and actions. Up/Down to move, Enter to open (a session opens where
 * Settings > Workspace & Sessions > Open sessions in says: a new tab by
 * default), Option+Enter to open it the other way, Esc to close. Opening only
 * shows / attaches: it never starts or restarts a session.
 */
export function CommandPalette() {
  const open = useUiStore((s) => s.paletteOpen);
  const closePalette = useUiStore((s) => s.closePalette);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : closePalette())}>
      {open ? <PaletteContent onDone={closePalette} /> : null}
    </Dialog>
  );
}

function PaletteContent({ onDone }: { onDone: () => void }) {
  const m = useMessages();
  const t = m.search.palette;
  const projects = useProjectsStore((s) => s.projects);
  const sessions = useSessionsStore((s) => s.sessions);
  const unlinked = useSessionsStore((s) => s.unlinked);
  const databaseAvailable = useSessionsStore((s) => s.databaseAvailable);
  const openSessionIn = useWorkspacePreferencesStore((s) => s.preferences.openSessionIn);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  /** An item was run: focus is then owned by what it opened, not restored. */
  const ranRef = useRef(false);

  // Read once when the palette opens: the state cannot change underneath it.
  const [actionContext] = useState(() => currentActionContext(databaseAvailable && projects.length > 0));
  const items = useMemo(
    () => buildItems(projects, sessions, unlinked, actionContext, m),
    [projects, sessions, unlinked, actionContext, m],
  );
  // Phase 5 sources: read from the stores (never from a request of their own), indexed once per
  // (listings, skills scope, language) and ranked on query change only.
  const language = useLanguage();
  const selectedProjectId = useProjectsStore((s) => s.selectedProjectId);
  const claudeListing = useCommandsStore((s) => s.listings['claude-code']);
  const codexListing = useCommandsStore((s) => s.listings.codex);
  const skillsScope = useSkillsStore((s) => s.scopes[scopeKeyOf(selectedProjectId)]);
  const loaderRef = useRef<ReturnType<typeof createPaletteLoader> | null>(null);
  if (loaderRef.current === null) {
    loaderRef.current = createPaletteLoader({
      commandsStatus: (agent) => useCommandsStore.getState().listings[agent].status,
      listCommands: (agent) => useCommandsStore.getState().list(agent),
      skillsStatus: (projectId) => useSkillsStore.getState().scopes[scopeKeyOf(projectId)]?.status ?? 'idle',
      listSkills: (projectId) => useSkillsStore.getState().list(projectId),
    });
  }
  useEffect(() => {
    loaderRef.current?.load(selectedProjectId);
  }, [selectedProjectId]);
  const claudeData = claudeListing.data;
  const codexData = codexListing.data;
  const skillsData = skillsScope?.data ?? null;
  const newItems = useMemo(
    () =>
      buildNewPaletteItems({
        listings: { 'claude-code': claudeData, codex: codexData },
        skills: skillEntriesOf({ [scopeKeyOf(selectedProjectId)]: { data: skillsData } }, selectedProjectId),
        language,
        m,
      }),
    [claudeData, codexData, skillsData, selectedProjectId, language, m],
  );
  const allItems = useMemo<Item[]>(() => [...items, ...newItems], [items, newItems]);
  const { results, hiddenCount } = useMemo(() => searchPalette(allItems, query), [allItems, query]);
  const parsed = parsePaletteQuery(query);
  const searching = query.trim().length > 0;
  const commandsLine = searching
      ? sourceLine(PALETTE_COMMAND_AGENTS.map((a) => (a === 'claude-code' ? claudeListing : codexListing).status))
      : null;
  const skillsLine = searching && parsed.scope !== 'options' ? sourceLine([skillsScope?.status ?? 'idle']) : null;
  const [copyFailed, setCopyFailed] = useState(false);
  const current = selected >= 0 && selected < results.length ? selected : results.length > 0 ? 0 : -1;

  const selectedKind = current >= 0 ? results[current]?.kind : undefined;

  useEffect(() => {
    if (current < 0) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const run = (item: Item, optionHeld: boolean): void => {
    const effect = decidePaletteEffect(item, optionHeld);
    if (effect.type === 'noop') return;
    if (effect.type !== 'existing') {
      // Phase 5 rows only navigate or copy: nothing is run, typed or opened.
      const apply = (): boolean =>
        applyPaletteEffect(effect, {
          commands: useCommandsStore.getState(),
          skills: {
            getScopeChoice: () => useSkillsStore.getState().scopeChoice,
            setScopeChoice: (choice) => useSkillsStore.getState().setScopeChoice(choice),
            clearFilters: () => useSkillsStore.getState().clearFilters(),
            setQuery: (value) => useSkillsStore.getState().setQuery(value),
            select: (projectId, key) => useSkillsStore.getState().select(projectId, key),
          },
          selectedProjectId: useProjectsStore.getState().selectedProjectId,
          ui: useUiStore.getState(),
          // Inside the dialog: its focus trap would otherwise empty the copy.
          copy: (text) => copyText(text, document, listRef.current),
        });
      if (effect.type === 'copy') {
        if (apply()) onDone();
        else setCopyFailed(true);
        return;
      }
      ranRef.current = true;
      onDone();
      apply();
      return;
    }
    ranRef.current = true;
    onDone();
    switch (item.kind) {
      case 'session':
        void openInWorkspace({ kind: 'session', sessionId: item.session.id }, optionHeld);
        return;
      case 'unlinked':
        void openInWorkspace({ kind: 'unlinked', tmuxName: item.tmux.name }, optionHeld);
        return;
      case 'project': {
        const projectsStore = useProjectsStore.getState();
        useUiStore.getState().navigate('project');
        useProjectExpansion.getState().expand(item.project.id);
        if (projectsStore.selectedProjectId !== item.project.id) void projectsStore.select(item.project.id);
        return;
      }
      case 'action':
        // The palette is closed first (onDone): the shortcut guards see no open dialog.
        runAppAction(item.action.action);
        return;
      default:
        return;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected(moveSelection(current, event.key === 'ArrowDown' ? 1 : -1, results.length));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = current >= 0 ? results[current] : undefined;
      if (item && !event.repeat) run(item, event.altKey);
    }
  };

  const activeId = current >= 0 ? `command-palette-option-${current}` : undefined;

  return (
    <DialogContent
      data-testid="command-palette"
      showCloseButton={false}
      aria-describedby={undefined}
      onCloseAutoFocus={(event) => {
        if (ranRef.current) event.preventDefault();
      }}
      className="top-[16%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
    >
      <DialogTitle className="sr-only">{t.title}</DialogTitle>
      <div className="flex h-11 items-center gap-2.5 border-b border-border px-3.5">
        <Search aria-hidden className="size-4 shrink-0 text-subtle-foreground" />
        <input
          autoFocus
          data-testid="command-palette-input"
          role="combobox"
          aria-expanded
          aria-controls="command-palette-list"
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-label={t.inputLabel}
          placeholder={t.placeholder}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
            setCopyFailed(false);
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none select-text placeholder:text-subtle-foreground"
        />
        <Kbd>esc</Kbd>
      </div>

      <div
        ref={listRef}
        id="command-palette-list"
        role="listbox"
        aria-label={t.results}
        className="max-h-[min(420px,55vh)] overflow-y-auto p-1.5"
      >
        {results.length === 0 ? (
          <p data-testid="command-palette-empty" className="px-3 py-6 text-center text-sm text-subtle-foreground">
            {query.trim().length > 0 ? t.noResults(query.trim()) : t.nothing}
          </p>
        ) : (
          results.map((item, index) => (
            <PaletteRow
              key={`${item.kind}:${item.id}`}
              item={item}
              index={index}
              selected={index === current}
              onHover={() => setSelected(index)}
              onRun={(optionHeld) => run(item, optionHeld)}
            />
          ))
        )}
        {hiddenCount > 0 ? (
          <p data-testid="command-palette-hidden-count" className="px-3 py-1.5 text-xs text-subtle-foreground">
            {t.hiddenMore(hiddenCount)}
          </p>
        ) : null}
        {/* Source status lines: not options (no role="option", outside the keyboard order). */}
        {(['commands', 'skills'] as const).map((source) => {
          const line = source === 'commands' ? commandsLine : skillsLine;
          if (line === null) return null;
          return (
            <p
              key={source}
              role="status"
              data-testid={`command-palette-${line}-${source}`}
              className="px-3 py-1.5 text-xs text-subtle-foreground"
            >
              {t[line][source]}
            </p>
          );
        })}
        {copyFailed ? (
          <p role="status" data-testid="command-palette-copy-failed" className="px-3 py-1.5 text-xs text-destructive">
            {t.copyFailed}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-0.5 border-t border-border px-3.5 py-1 text-2xs text-subtle-foreground">
        <div className="flex min-h-5 items-center gap-3">
          <span className="flex items-center gap-1">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {t.navigate}
          </span>
          <span className="flex items-center gap-1">
            <Kbd>↵</Kbd>
            <span data-testid="command-palette-hint-enter">
              {selectedKind === 'agent-command' || selectedKind === 'skill'
                ? t.hints.openSheet
                : selectedKind === 'settings-section'
                  ? t.hints.openSection
                  : t.open}
            </span>
          </span>
          {selectedKind === 'skill' || selectedKind === 'settings-section' ? null : (
            <span className="flex items-center gap-1">
              <Kbd>⌥↵</Kbd>
              {selectedKind === 'agent-command' ? (
                <span data-testid="command-palette-hint-alt">{t.hints.copySyntax}</span>
              ) : (
                <span data-testid="command-palette-hint-alt">
                  <span data-testid="command-palette-option-hint">{t.openTarget(openTargetPhrase(openSessionIn, true, m.workspace))}</span>
                </span>
              )}
            </span>
          )}
        </div>
        <span data-testid="command-palette-never-runs">{t.neverRuns}</span>
      </div>
    </DialogContent>
  );
}

interface PaletteRowProps {
  item: Item;
  index: number;
  selected: boolean;
  onHover: () => void;
  /** `optionHeld`: ⌥-click (opens the other way than the Open sessions in setting). */
  onRun: (optionHeld: boolean) => void;
}

function PaletteRow({ item, index, selected, onHover, onRun }: PaletteRowProps) {
  const m = useMessages();
  const t = m.search.palette;
  if (item.kind === 'agent-command' || item.kind === 'skill' || item.kind === 'settings-section') {
    return <NewKindRow item={item} index={index} selected={selected} onHover={onHover} onRun={onRun} />;
  }
  let leading: ReactNode;
  let detail: ReactNode = null;
  let trailing: ReactNode = (
    <span className="shrink-0 text-2xs text-subtle-foreground">{t.kind[item.kind]}</span>
  );
  let label: ReactNode = item.name;

  switch (item.kind) {
    case 'session': {
      const meta = SESSION_STATUS_META[item.session.status];
      const status = m.sessions.status[item.session.status];
      leading = (
        <span className="flex w-8 shrink-0 items-center gap-1.5">
          <StatusIndicator state={meta.indicator} label={status.label} />
          <SessionAgent agentType={item.session.agentType} />
        </span>
      );
      detail = `${item.project?.name ?? m.common.unknownProject} · ${AGENT_LABEL[item.session.agentType]} · ${status.short}`;
      break;
    }
    case 'unlinked': {
      const attached = item.tmux.attachedClients > 0;
      leading = (
        <span className="flex w-8 shrink-0 items-center">
          <StatusIndicator
            state={attached ? 'running' : 'detached'}
            label={attached ? t.clientAttached : t.noClientAttached}
          />
        </span>
      );
      label = <span className="font-mono text-sm">{shortSessionId(item.tmux.name)}</span>;
      detail = t.unlinkedDetail;
      break;
    }
    case 'project':
      leading = (
        <span className="flex w-8 shrink-0 items-center">
          <ProjectAvatar project={item.project} />
        </span>
      );
      detail = <span className="font-mono">{item.project.path}</span>;
      break;
    case 'action': {
      const Icon = item.action.icon;
      leading = (
        <span className="flex w-8 shrink-0 items-center text-muted-foreground [&_svg]:size-4">
          <Icon aria-hidden />
        </span>
      );
      trailing = item.action.shortcut ? <Kbd>{item.action.shortcut}</Kbd> : (
        <span className="shrink-0 text-2xs text-subtle-foreground">{t.kind[item.kind]}</span>
      );
      break;
    }
    default:
      break;
  }

  return (
    <div
      id={`command-palette-option-${index}`}
      role="option"
      aria-selected={selected}
      data-testid="command-palette-item"
      data-kind={item.kind}
      data-id={item.id}
      data-selected={selected ? 'true' : 'false'}
      data-index={index}
      onMouseMove={selected ? undefined : onHover}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onRun(event.altKey)}
      className={cn(
        'relative flex h-9 cursor-default items-center gap-2.5 rounded-md px-2.5',
        selected ? 'bg-primary/14 text-foreground' : 'text-foreground/85',
      )}
    >
      {selected ? <span aria-hidden className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-primary" /> : null}
      {leading}
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="shrink-0 truncate text-base max-w-[60%]">{label}</span>
        {detail !== null ? <span className="min-w-0 truncate text-xs text-subtle-foreground">{detail}</span> : null}
      </span>
      {trailing}
    </div>
  );
}

/**
 * Row of a Phase 5 result (agent command, skill, settings section): name,
 * detail, CATEGORY and SOURCE, and for an agent command a verification badge
 * with a TEXT label and its reason (never colour only). Plain text only.
 */
function NewKindRow({ item, index, selected, onHover, onRun }: PaletteRowProps & { item: NewPaletteItem }) {
  const t = useMessages().search.palette;
  const Icon = item.kind === 'agent-command' ? SquareTerminal : item.kind === 'skill' ? Sparkles : SettingsIcon;
  const verified = item.verification === 'verified';
  const badge = item.verification === 'not-applicable' || verified ? null : t.verification[item.verification];
  const reason = item.kind === 'agent-command' ? item.reason : '';
  const sourceLabel = t.source[item.source];
  const title = [item.name, item.category, sourceLabel, badge, reason].filter((part) => part).join(' · ');
  return (
    <div
      id={`command-palette-option-${index}`}
      role="option"
      aria-selected={selected}
      aria-label={title}
      title={title}
      data-testid="command-palette-item"
      data-kind={item.kind}
      data-id={item.id}
      data-verification={item.verification}
      data-source={item.source}
      data-selected={selected ? 'true' : 'false'}
      data-index={index}
      onMouseMove={selected ? undefined : onHover}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => onRun(event.altKey)}
      className={cn(
        'relative flex cursor-default items-start gap-2.5 rounded-md px-2.5 py-1.5',
        selected ? 'bg-primary/14 text-foreground' : 'text-foreground/85',
      )}
    >
      {selected ? <span aria-hidden className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-primary" /> : null}
      <span className="mt-0.5 flex w-8 shrink-0 items-center text-muted-foreground [&_svg]:size-4">
        <Icon aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 max-w-[60%] truncate font-mono text-sm" data-testid="command-palette-item-name">
            {item.name}
          </span>
          <span className="min-w-0 truncate text-xs text-subtle-foreground" data-testid="command-palette-item-detail">
            {item.detail}
            {item.sameNameNote ? ` · ${item.sameNameNote}` : ''}
          </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-2xs text-subtle-foreground">
          <span data-testid="command-palette-item-category">{item.category}</span>
          <span data-testid="command-palette-item-source">{sourceLabel}</span>
          {badge ? (
            <span data-testid="command-palette-item-verification" className="font-medium text-foreground/80">
              {badge}
            </span>
          ) : null}
          {item.kind === 'agent-command' && item.inSession ? <span>{t.inSessionHint}</span> : null}
          {reason && (badge || item.verification === 'verified') ? (
            <span data-testid="command-palette-item-reason" className="truncate">
              {reason}
            </span>
          ) : null}
        </span>
      </span>
    </div>
  );
}
