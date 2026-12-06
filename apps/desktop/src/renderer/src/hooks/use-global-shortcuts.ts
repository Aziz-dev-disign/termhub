import { useEffect } from 'react';

import { useProjectsStore } from '@renderer/stores/projects-store';
import { sidebarSessions, useSessionsStore } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';

const anyDialogOpen = (): boolean =>
  useProjectsStore.getState().dialog !== null || useSessionsStore.getState().dialog !== null;

/** Cmd+N: new session dialog, preselecting the selected project. */
function openNewSession(): void {
  if (anyDialogOpen()) return;
  const { projects, selectedProjectId } = useProjectsStore.getState();
  const sessions = useSessionsStore.getState();
  if (projects.length === 0 || !sessions.databaseAvailable) return;
  sessions.openDialog({ kind: 'new', projectId: selectedProjectId });
}

/** Cmd+1…9: the nth session of the sidebar list. */
function selectNthSession(n: number): void {
  if (anyDialogOpen()) return;
  const { projects, selectedProjectId } = useProjectsStore.getState();
  const { sessions, select } = useSessionsStore.getState();
  const target = sidebarSessions(
    sessions,
    selectedProjectId,
    projects.map((p) => p.id),
  )[n - 1];
  if (target) void select(target.id);
}

/** Digit1…Digit9 → 1…9 (by physical key: `key` varies with the layout). */
export function sessionShortcutIndex(event: Pick<KeyboardEvent, 'code'>): number | null {
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : null;
}

/**
 * App-wide keyboard shortcuts (CDC §14), handled in the capture phase on
 * `window` so they run before xterm's textarea listener: the event is
 * stopped there and never reaches the terminal (no input is sent to the PTY).
 *
 * - Cmd+,        open Settings
 * - Cmd+Shift+N  new project (native folder picker, then the project dialog)
 * - Cmd+N        new session (dialog; preselects the selected project)
 * - Cmd+1…9      show the nth session of the sidebar list
 * - Escape       leave Settings (only while Settings is shown; the terminal is
 *                hidden then, so Escape is not stolen from it). Ignored while a
 *                dialog is open or a text field has focus: they own Escape.
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const { view, navigate } = useUiStore.getState();

      const isCmdComma =
        event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && event.key === ',';
      if (isCmdComma) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) navigate('settings');
        return;
      }

      // `code`, not `key`: with Shift held, `key` is "N" (or a layout-specific glyph).
      const isCmdShiftN =
        event.metaKey && event.shiftKey && !event.ctrlKey && !event.altKey && event.code === 'KeyN';
      if (isCmdShiftN) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) void useProjectsStore.getState().startCreate();
        return;
      }

      const plainCmd = event.metaKey && !event.shiftKey && !event.ctrlKey && !event.altKey;
      if (plainCmd && event.code === 'KeyN') {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) openNewSession();
        return;
      }
      const index = plainCmd ? sessionShortcutIndex(event) : null;
      if (index !== null) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) selectNthSession(index);
        return;
      }

      if (
        event.key === 'Escape' &&
        view === 'settings' &&
        !event.defaultPrevented &&
        !anyDialogOpen() &&
        !(event.target instanceof HTMLInputElement)
      ) {
        event.preventDefault();
        navigate('workspace');
      }
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, []);
}
