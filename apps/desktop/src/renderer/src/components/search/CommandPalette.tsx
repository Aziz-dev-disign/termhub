import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Project, TermHubSession, TmuxSessionInfo } from '@termhub/shared';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eraser,
  FolderPlus,
  Keyboard,
  Plus,
  Rows2,
  Search,
  Settings,
  SquarePlus,
  TextSearch,
  type LucideIcon,
} from 'lucide-react';

import { SessionAgent } from '@renderer/components/agents/AgentIcon';
import { useProjectExpansion } from '@renderer/components/projects/project-expansion';
import { ProjectAvatar } from '@renderer/components/projects/ProjectAvatar';
import { Dialog, DialogContent, DialogTitle } from '@renderer/components/ui/dialog';
import { Kbd } from '@renderer/components/ui/kbd';
import { StatusIndicator } from '@renderer/components/ui/status-indicator';
import { runAppAction } from '@renderer/hooks/use-global-shortcuts';
import type { AppAction } from '@renderer/lib/app-actions';
import { openInWorkspace } from '@renderer/lib/open-in-workspace';
import { moveSelection, rankEntries, type PaletteEntry } from '@renderer/lib/palette-search';
import { AGENT_LABEL, isLiveSession, SESSION_STATUS_META } from '@renderer/lib/session-status';
import { shortSessionId } from '@renderer/lib/tmux-names';
import { cn } from '@renderer/lib/utils';
import { isPaletteActionAvailable, type PaletteActionContext } from '@renderer/lib/palette-actions';
import { terminalActions } from '@renderer/lib/terminal-registry';
import { canAddTab, splitBlockedReason } from '@renderer/lib/workspace-layout';
import { openTargetPhrase } from '@renderer/lib/workspace-preferences';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useWorkspacePreferencesStore } from '@renderer/stores/workspace-preferences-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

interface PaletteAction {
  id: string;
  name: string;
  keywords: string[];
  shortcut: string;
  icon: LucideIcon;
  /** Run through `runAppAction`: the same code path as the shortcut. */
  action: AppAction;
}

const ACTIONS: readonly PaletteAction[] = [
  { id: 'new-session', name: 'New session…', keywords: ['create', 'terminal', 'agent'], shortcut: '⌘N', icon: SquarePlus, action: { type: 'new-session' } },
  { id: 'new-project', name: 'New project…', keywords: ['create', 'add', 'folder'], shortcut: '⇧⌘N', icon: FolderPlus, action: { type: 'new-project' } },
  { id: 'new-tab', name: 'New tab', keywords: ['workspace', 'open'], shortcut: '⌘T', icon: Plus, action: { type: 'new-tab' } },
  { id: 'split-right', name: 'Split right', keywords: ['pane', 'side by side', 'vertical', 'columns'], shortcut: '⌘D', icon: Columns2, action: { type: 'split', direction: 'row' } },
  { id: 'split-down', name: 'Split down', keywords: ['pane', 'top and bottom', 'horizontal', 'rows'], shortcut: '⇧⌘D', icon: Rows2, action: { type: 'split', direction: 'column' } },
  { id: 'next-tab', name: 'Next tab', keywords: ['switch', 'tabs'], shortcut: '⇧⌘]', icon: ChevronRight, action: { type: 'step-tab', delta: 1 } },
  { id: 'previous-tab', name: 'Previous tab', keywords: ['switch', 'tabs'], shortcut: '⇧⌘[', icon: ChevronLeft, action: { type: 'step-tab', delta: -1 } },
  { id: 'find', name: 'Find in terminal…', keywords: ['search', 'text'], shortcut: '⌘F', icon: TextSearch, action: { type: 'find' } },
  { id: 'clear-terminal', name: 'Clear terminal', keywords: ['erase', 'reset', 'screen'], shortcut: '⇧⌘K', icon: Eraser, action: { type: 'clear-terminal' } },
  { id: 'settings', name: 'Settings', keywords: ['preferences', 'options'], shortcut: '⌘,', icon: Settings, action: { type: 'settings' } },
  { id: 'keyboard-shortcuts', name: 'Keyboard shortcuts', keywords: ['keys', 'help', 'settings'], shortcut: '', icon: Keyboard, action: { type: 'keyboard-shortcuts' } },
];

type Item = PaletteEntry &
  (
    | { kind: 'session'; session: TermHubSession; project: Project | undefined }
    | { kind: 'unlinked'; tmux: TmuxSessionInfo }
    | { kind: 'project'; project: Project }
    | { kind: 'action'; action: (typeof ACTIONS)[number] }
  );

function buildItems(
  projects: readonly Project[],
  sessions: readonly TermHubSession[],
  unlinked: readonly TmuxSessionInfo[],
  actionContext: PaletteActionContext,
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
        SESSION_STATUS_META[session.status].label,
        session.tmuxSessionName,
      ],
      live: isLiveSession(session),
      session,
      project,
    });
  }
  for (const tmux of unlinked) {
    items.push({ kind: 'unlinked', id: tmux.name, name: tmux.name, fields: ['unlinked', 'tmux'], live: true, tmux });
  }
  for (const project of projects) {
    items.push({ kind: 'project', id: project.id, name: project.name, fields: [project.path], project });
  }
  for (const action of ACTIONS) {
    if (!isPaletteActionAvailable(action.id, actionContext)) continue;
    items.push({ kind: 'action', id: action.id, name: action.name, fields: action.keywords, action });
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
    canSplit: splitBlockedReason(activeTab) === null,
    hasActiveTerminal: terminalActions(useTerminalStore.getState().activePaneId) !== undefined,
    inWorkspace: useUiStore.getState().view === 'workspace',
  };
}

const KIND_LABEL: Record<Item['kind'], string> = {
  session: 'Session',
  unlinked: 'Unlinked',
  project: 'Project',
  action: 'Action',
};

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
    () => buildItems(projects, sessions, unlinked, actionContext),
    [projects, sessions, unlinked, actionContext],
  );
  const results = useMemo(() => rankEntries(items, query).map((r) => r.entry), [items, query]);
  const current = selected >= 0 && selected < results.length ? selected : results.length > 0 ? 0 : -1;

  useEffect(() => {
    if (current < 0) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const run = (item: Item, optionHeld: boolean): void => {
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
      <DialogTitle className="sr-only">Search</DialogTitle>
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
          aria-label="Search projects, sessions and actions"
          placeholder="Search projects, sessions and actions…"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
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
        aria-label="Results"
        className="max-h-[min(420px,55vh)] overflow-y-auto p-1.5"
      >
        {results.length === 0 ? (
          <p data-testid="command-palette-empty" className="px-3 py-6 text-center text-sm text-subtle-foreground">
            {query.trim().length > 0 ? `No results for “${query.trim()}”.` : 'Nothing to search yet.'}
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
      </div>

      <div className="flex h-7 items-center gap-3 border-t border-border px-3.5 text-2xs text-subtle-foreground">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          navigate
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd>
          open
        </span>
        <span className="flex items-center gap-1">
          <Kbd>⌥↵</Kbd>
          <span data-testid="command-palette-option-hint">open {openTargetPhrase(openSessionIn, true)}</span>
        </span>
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
  let leading: ReactNode;
  let detail: ReactNode = null;
  let trailing: ReactNode = (
    <span className="shrink-0 text-2xs text-subtle-foreground">{KIND_LABEL[item.kind]}</span>
  );
  let label: ReactNode = item.name;

  switch (item.kind) {
    case 'session': {
      const meta = SESSION_STATUS_META[item.session.status];
      leading = (
        <span className="flex w-8 shrink-0 items-center gap-1.5">
          <StatusIndicator state={meta.indicator} label={meta.label} />
          <SessionAgent agentType={item.session.agentType} />
        </span>
      );
      detail = `${item.project?.name ?? 'Unknown project'} · ${AGENT_LABEL[item.session.agentType]} · ${meta.short}`;
      break;
    }
    case 'unlinked': {
      const attached = item.tmux.attachedClients > 0;
      leading = (
        <span className="flex w-8 shrink-0 items-center">
          <StatusIndicator
            state={attached ? 'running' : 'detached'}
            label={attached ? 'Client attached' : 'No client attached'}
          />
        </span>
      );
      label = <span className="font-mono text-sm">{shortSessionId(item.tmux.name)}</span>;
      detail = 'Unlinked tmux session';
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
        <span className="shrink-0 text-2xs text-subtle-foreground">{KIND_LABEL[item.kind]}</span>
      );
      break;
    }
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
