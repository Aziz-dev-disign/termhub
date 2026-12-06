import type { TermHubSession, TmuxSessionInfo } from '@termhub/shared';

import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useTerminalStore } from '@renderer/stores/terminal-store';

export interface ShownSession {
  /** The TermHub session on screen, if the shown tmux session has a record. */
  record: TermHubSession | null;
  /** The unlinked managed tmux session on screen, if any. */
  unlinked: TmuxSessionInfo | null;
  /** tmux name of what the Workspace shows (attached, being attached, or last shown). */
  tmuxName: string | null;
}

/**
 * What the Workspace is about. While a client is attached (or attaching), the
 * tmux name decides; otherwise the selected TermHub session, then the last
 * shown tmux session (e.g. an unlinked one after Detach).
 */
export function useShownSession(): ShownSession {
  const liveName = useTerminalStore((s) => s.targetSessionName ?? s.currentClient?.sessionName ?? null);
  const lastSessionName = useTerminalStore((s) => s.lastSessionName);
  const activeSessionId = useSessionsStore((s) => s.activeSessionId);
  const sessions = useSessionsStore((s) => s.sessions);
  const unlinkedList = useSessionsStore((s) => s.unlinked);

  if (liveName !== null) {
    const record = sessions.find((x) => x.tmuxSessionName === liveName) ?? null;
    const unlinked = record ? null : (unlinkedList.find((x) => x.name === liveName) ?? null);
    return { record, unlinked, tmuxName: liveName };
  }
  const active = activeSessionId !== null ? sessions.find((x) => x.id === activeSessionId) : undefined;
  if (active) return { record: active, unlinked: null, tmuxName: active.tmuxSessionName };
  if (lastSessionName !== null) {
    const record = sessions.find((x) => x.tmuxSessionName === lastSessionName) ?? null;
    const unlinked = record ? null : (unlinkedList.find((x) => x.name === lastSessionName) ?? null);
    return { record, unlinked, tmuxName: lastSessionName };
  }
  return { record: null, unlinked: null, tmuxName: null };
}
