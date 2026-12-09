import { useRef, type ReactNode } from 'react';
import type { TermHubSession } from '@termhub/shared';
import { Palette, Pencil, RotateCcw, Square, Trash2 } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@renderer/components/ui/dropdown-menu';
import { isLiveSession } from '@renderer/lib/session-status';
import { useSessionsStore, type SessionDialogState } from '@renderer/stores/sessions-store';
import { useUiStore } from '@renderer/stores/ui-store';
import { useMessages } from '@renderer/stores/language-store';

interface SessionMenuProps {
  session: TermHubSession;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The "⋯" trigger button. */
  children: ReactNode;
}

/**
 * Per-session actions ("⋯" button or right click). Stop (kills processes)
 * and Delete (forgets the metadata) are distinct actions. Stop is always
 * confirmed; Delete too unless the session is stopped and the user turned
 * the confirmation off (Settings > General). Restart is offered only for a
 * session whose tmux session is gone.
 */
export function SessionMenu({ session, open, onOpenChange, children }: SessionMenuProps) {
  const openDialogNow = useSessionsStore((s) => s.openDialog);
  const requestDelete = useSessionsStore((s) => s.requestDelete);
  const live = isLiveSession(session);
  const m = useMessages();
  const t = m.sessions.menu;
  /**
   * The dialog opens once the menu has finished closing (Radix pattern for a
   * dialog launched from a menu item): the menu's focus restore must not run
   * against the dialog's focus trap, and the next menu open starts clean.
   */
  const pending = useRef<SessionDialogState | null>(null);
  const openDialog = (dialog: SessionDialogState): void => {
    pending.current = dialog;
  };

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="bottom"
        aria-label={t.ariaLabel(session.name)}
        onCloseAutoFocus={(event) => {
          const dialog = pending.current;
          if (!dialog) return;
          pending.current = null;
          event.preventDefault();
          // Delete goes through the single entry point (it may skip the
          // dialog for a stopped session, Settings > General).
          if (dialog.kind === 'delete') void requestDelete(dialog.sessionId);
          else openDialogNow(dialog);
        }}
      >
        <DropdownMenuItem
          data-testid="session-action-rename"
          onSelect={() => openDialog({ kind: 'rename', sessionId: session.id })}
        >
          <Pencil />
          {t.rename}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="session-action-appearance"
          onSelect={() => useUiStore.getState().openAppearanceSettings({ kind: 'session', sessionId: session.id })}
        >
          <Palette />
          {t.appearance}
        </DropdownMenuItem>
        {live ? (
          <DropdownMenuItem
            data-testid="session-action-stop"
            onSelect={() => openDialog({ kind: 'stop', sessionId: session.id })}
          >
            <Square />
            {t.stop}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            data-testid="session-action-restart"
            onSelect={() => openDialog({ kind: 'restart', sessionId: session.id })}
          >
            <RotateCcw />
            {t.restart}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          data-testid="session-action-delete"
          onSelect={() => openDialog({ kind: 'delete', sessionId: session.id })}
        >
          <Trash2 />
          {t.delete}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
