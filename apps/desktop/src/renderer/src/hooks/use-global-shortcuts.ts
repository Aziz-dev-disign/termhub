import { OS } from '@renderer/lib/platform';
import { useEffect } from 'react';
import { isMenuCommand } from '@termhub/shared/constants';

import { menuCommandAction, type AppAction } from '@renderer/lib/app-actions';
import { matchShortcut } from '@renderer/lib/shortcuts';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { terminalActions } from '@renderer/lib/terminal-registry';
import { useChangesStore } from '@renderer/stores/changes-store';
import { useCommandsStore } from '@renderer/stores/commands-store';
import { useSkillsStore } from '@renderer/stores/skills-store';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { sidebarSessions, useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

/** A modal surface owns the keyboard: app shortcuts are ignored meanwhile. */
const anyDialogOpen = (): boolean =>
  useProjectsStore.getState().dialog !== null ||
  useSessionsStore.getState().dialog !== null ||
  useUiStore.getState().paletteOpen;

/**
 * An overlay with its own Escape handling is open (Settings dialogs and menus
 * keep their state locally, e.g. the theme editor): Escape closes it, not
 * Settings.
 */
const overlayOpen = (): boolean =>
  document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]',
  ) !== null;

/** Cmd+N: new session dialog, preselecting the selected project. */
function openNewSession(): void {
  const { projects, selectedProjectId } = useProjectsStore.getState();
  const sessions = useSessionsStore.getState();
  if (projects.length === 0 || !sessions.databaseAvailable) return;
  sessions.openDialog({ kind: 'new', projectId: selectedProjectId });
}

/** Cmd+1…9: the nth TAB; without any tab, the nth session of the sidebar list (Phase 4 behaviour). */
function selectNth(n: number): void {
  const workspace = useWorkspaceStore.getState();
  if (workspace.tabs.length > 0) {
    void workspace.activateNthTab(n);
    return;
  }
  const { projects, selectedProjectId } = useProjectsStore.getState();
  const { sessions, select } = useSessionsStore.getState();
  const target = sidebarSessions(
    sessions,
    selectedProjectId,
    projects.map((p) => p.id),
  )[n - 1];
  if (target) void select(target.id);
}

/**
 * Cmd+W reaches the renderer through the native menu (`menu:command
 * close-pane`) and possibly ALSO as a keydown for the same press (depending
 * on whether the menu accelerator consumes it). Deduplication is per
 * keypress, never by a time window across presses (a fast double Cmd+W must
 * close two panes):
 * - a keydown waits briefly for its menu event; the menu event then closes
 *   the pane and consumes that keydown;
 * - a keydown whose menu event did not come within KEYDOWN_FALLBACK_MS
 *   closes the pane itself (Playwright's synthetic keys never trigger the
 *   menu accelerator; when both paths fire for one real press, the menu event
 *   arrives in the same burst, well inside that delay);
 * - a new keydown first completes the previous pending one;
 * - a menu event with no keydown around (menu click) closes immediately.
 */
const KEYDOWN_FALLBACK_MS = 120;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

function closeActivePane(): void {
  if (anyDialogOpen()) return;
  if (useUiStore.getState().view !== 'workspace') return;
  void useWorkspaceStore.getState().closePane();
}

function runKeydownClose(): void {
  fallbackTimer = undefined;
  closeActivePane();
}

function closeFromKeydown(): void {
  if (fallbackTimer !== undefined) {
    // The previous press never got its menu event: complete it first.
    clearTimeout(fallbackTimer);
    runKeydownClose();
  }
  fallbackTimer = setTimeout(runKeydownClose, KEYDOWN_FALLBACK_MS);
}

function closeFromMenu(): void {
  if (fallbackTimer !== undefined) {
    // Same press as the pending keydown: one close.
    clearTimeout(fallbackTimer);
    fallbackTimer = undefined;
  }
  closeActivePane();
}

/** ⌘F / Find outside the Workspace: the search field of the Changes view or of the shown Agents sub-view. */
function focusViewSearch(view: string, agentsView: 'skills' | 'commands'): void {
  if (view === 'changes') useChangesStore.getState().requestSearchFocus();
  else if (view === 'agents') {
    if (agentsView === 'commands') useCommandsStore.getState().requestSearchFocus();
    else useSkillsStore.getState().requestSearchFocus();
  }
}

function run(action: AppAction): void {
  const ui = useUiStore.getState();
  const workspace = useWorkspaceStore.getState();
  switch (action.type) {
    case 'settings':
      ui.navigate('settings');
      return;
    case 'keyboard-shortcuts':
      ui.openSettings('shortcuts');
      return;
    case 'new-project':
      void useProjectsStore.getState().startCreate();
      return;
    case 'new-session':
      openNewSession();
      return;
    case 'palette':
      ui.openPalette();
      return;
    case 'new-tab':
      void workspace.newTab();
      return;
    case 'split':
      void workspace.split(action.direction);
      return;
    case 'nth':
      selectNth(action.n);
      return;
    case 'step-tab':
      void workspace.stepTab(action.delta);
      return;
    case 'focus-pane':
      if (ui.view === 'workspace') workspace.focusNeighborPane(action.direction);
      return;
    case 'clear-terminal':
      terminalActions(useTerminalStore.getState().activePaneId)?.clear();
      return;
    case 'find':
      // ⌘F itself is handled by the focused terminal; elsewhere (menu,
      // palette, context menu) it targets the active pane of the shown Workspace,
      // or the file search of the Changes view, or the search of Agents › Skills / Commands.
      if (ui.view === 'workspace') terminalActions(useTerminalStore.getState().activePaneId)?.find();
      else focusViewSearch(ui.view, ui.agentsView);
      return;
    case 'open-changes':
      ui.navigate('changes');
      return;
    case 'open-skills':
      ui.openAgents('skills');
      return;
    case 'open-commands':
      // Navigation only: Agents › Commands never runs or inserts a command.
      ui.openAgents('commands');
      return;
    case 'inspect-session':
      // Navigation only: shows the Workspace with the read-only Inspector open.
      ui.navigate('workspace');
      ui.openInspector();
      return;
    case 'close-pane':
      closeActivePane();
      return;
  }
}

/**
 * Runs an app action from a visible surface (terminal context menu, tab bar,
 * command palette, native menu): the same code path and guards as its
 * keyboard shortcut. Ignored while a dialog or the palette is open, like the
 * shortcuts (the palette closes itself before running an entry).
 */
export function runAppAction(action: AppAction): void {
  if (anyDialogOpen()) return;
  run(action);
}

/**
 * App-wide keyboard shortcuts (CDC §14), handled in the capture phase on
 * `window` so they run before xterm's textarea listener: the event is
 * stopped there and never reaches the terminal (no input is sent to the PTY).
 *
 * - Cmd+K            global search palette
 * - Cmd+,            Settings
 * - Cmd+Shift+N      new project (native folder picker, then the project dialog)
 * - Cmd+N            new session (dialog; preselects the selected project)
 * - Cmd+T            new tab (empty pane: session picker)
 * - Cmd+D / Cmd+Shift+D  split the active pane side by side / stacked
 * - Cmd+W            close the active pane (detach only; native menu, keydown fallback)
 * - Cmd+1…9          nth tab (without tabs: nth session of the sidebar)
 * - Cmd+Shift+[ / ]  previous / next tab
 * - Cmd+Option+Arrow move the active pane
 * - Cmd+Shift+K      clear the active terminal (local xterm only)
 * - Cmd+Shift+C      open the Changes view (READ-ONLY File Changes Explorer)
 * - Cmd+Shift+A      open Agents › Skills (READ-ONLY Skills Explorer; Shift
 *                    required: Cmd+A stays the terminal's select-all)
 * - Cmd+F            in the Changes / Agents (Skills, Commands) views only: focus their search
 *                    (no terminal is shown there; in the Workspace the focused
 *                    terminal handles Cmd+F itself)
 * - Escape           leave Settings (only while Settings is shown; ignored
 *                    while a dialog is open or a text field has focus).
 *
 * While a dialog or the palette is open, app shortcuts are ignored (but
 * still kept away from the terminal).
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const action = matchShortcut(event);
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        // Cmd+W: dedup with the menu even while a dialog is open (it is a no-op then).
        if (action.type === 'close-pane') {
          closeFromKeydown();
          return;
        }
        if (anyDialogOpen()) return;
        run(action);
        return;
      }

      const { view, navigate } = useUiStore.getState();
      if (
        (view === 'changes' || view === 'agents') &&
        event.code === 'KeyF' &&
        (OS === 'mac'
          ? event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey
          : event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey) &&
        !anyDialogOpen() &&
        !overlayOpen()
      ) {
        event.preventDefault();
        focusViewSearch(view, useUiStore.getState().agentsView);
        return;
      }
      if (
        event.key === 'Escape' &&
        view === 'settings' &&
        !event.defaultPrevented &&
        !anyDialogOpen() &&
        !overlayOpen() &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLSelectElement)
      ) {
        event.preventDefault();
        navigate('workspace');
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });

    const api = getTermHubApi();
    // Native menu items (Main -> renderer). Close Pane owns ⌘W (dedup with
    // the keydown above); the others have no accelerator, so a menu click is
    // the only event of its action (never doubled with a keydown).
    const unsubscribeMenu = api?.menu?.onCommand((event) => {
      const command: unknown = event?.command;
      if (!isMenuCommand(command)) return;
      if (command === 'close-pane') closeFromMenu();
      else runAppAction(menuCommandAction(command));
    });

    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      unsubscribeMenu?.();
      clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    };
  }, []);
}
