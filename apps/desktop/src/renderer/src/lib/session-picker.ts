import type { TermHubSession, TmuxSessionInfo } from '@termhub/shared';
import { paneTargetKey } from '@termhub/shared/constants';

// Relative import: this module is unit-tested outside the renderer bundler.
import { isLiveSession } from './session-status';

export type PickerEntry =
  | { kind: 'session'; session: TermHubSession; live: boolean }
  | { kind: 'unlinked'; info: TmuxSessionInfo };

/** Existing sessions not shown in any pane (live first, then by recency). Pure. */
export function pickerEntries(
  sessions: readonly TermHubSession[],
  unlinked: readonly TmuxSessionInfo[],
  shownKeys: ReadonlySet<string>,
): PickerEntry[] {
  const records: PickerEntry[] = sessions
    .filter((s) => !shownKeys.has(paneTargetKey({ kind: 'session', sessionId: s.id }) ?? ''))
    .map((session) => ({ kind: 'session' as const, session, live: isLiveSession(session) }))
    .sort(
      (a, b) =>
        Number(b.live) - Number(a.live) ||
        (b.session.lastActiveAt ?? b.session.createdAt) - (a.session.lastActiveAt ?? a.session.createdAt),
    );
  const loose: PickerEntry[] = unlinked
    .filter((u) => !shownKeys.has(paneTargetKey({ kind: 'unlinked', tmuxName: u.name }) ?? ''))
    .map((info) => ({ kind: 'unlinked' as const, info }));
  const live = records.filter((e) => e.kind === 'session' && e.live);
  const dead = records.filter((e) => e.kind === 'session' && !e.live);
  return [...live, ...loose, ...dead];
}

