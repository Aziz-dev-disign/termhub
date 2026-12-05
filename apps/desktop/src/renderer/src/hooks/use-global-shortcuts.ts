import { useEffect } from 'react';

import { useProjectsStore } from '@renderer/stores/projects-store';
import { useUiStore } from '@renderer/stores/ui-store';

/**
 * App-wide keyboard shortcuts (CDC §14), handled in the capture phase on
 * `window` so they run before xterm's textarea listener: the event is
 * stopped there and never reaches the terminal (no input is sent to the PTY).
 *
 * - Cmd+,        open Settings
 * - Cmd+Shift+N  new project (native folder picker, then the project dialog)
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

      if (
        event.key === 'Escape' &&
        view === 'settings' &&
        !event.defaultPrevented &&
        useProjectsStore.getState().dialog === null &&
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
