import { create } from 'zustand';
import type { ImportDevDataResult, IpcResult, TermHubApi, Unsubscribe } from '@termhub/shared';

import { fromThrown, preloadMissing, toAppError, type AppError } from '@renderer/lib/app-error';
import { offerFromCandidate, type ImportCounts, type TmuxRecheckState } from '@renderer/lib/onboarding';
import { getTermHubApi } from '@renderer/lib/termhub-api';
import { useProjectsStore } from '@renderer/stores/projects-store';
import { useRecoveryStore } from '@renderer/stores/recovery-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';
import { useSystemStore } from '@renderer/stores/system-store';
import { useUnreadableRecordsStore } from '@renderer/stores/unreadable-records-store';
import { useWorkspaceStore } from '@renderer/stores/workspace-store';

/**
 * Phase 10 — onboarding of the packaged app:
 * - tmux prerequisite: "Check again" re-detects tmux in Main (no relaunch);
 * - one-time offer to import the development build's data into this app's
 *   empty database. Main decides whether it is possible; skipping is
 *   remembered for this launch only.
 */

export type ImportOfferState =
  | { phase: 'hidden' }
  | { phase: 'offer'; counts: ImportCounts }
  | { phase: 'running'; counts: ImportCounts }
  | { phase: 'error'; counts: ImportCounts; error: AppError }
  | { phase: 'done'; imported: ImportCounts };

interface OnboardingState {
  tmuxRecheck: TmuxRecheckState;
  /** The success notice after a recheck was dismissed. */
  tmuxFoundNoticeDismissed: boolean;
  importOffer: ImportOfferState;
  /** Skipped or completed during this launch: never offered again until relaunch. */
  importHandled: boolean;

  /** Asks Main for an import candidate once; hides the offer when a project appears. Returns the cleanup. */
  init: () => Unsubscribe;
  recheckTmux: () => Promise<void>;
  dismissTmuxFoundNotice: () => void;
  skipImport: () => void;
  confirmImport: () => Promise<void>;
  closeImportResult: () => void;
}

async function invoke<T>(
  run: (api: TermHubApi) => Promise<IpcResult<T>>,
): Promise<{ ok: true; data: T } | { ok: false; error: AppError }> {
  const api = getTermHubApi();
  if (!api) return { ok: false, error: preloadMissing('system') };
  try {
    const result = await run(api);
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: toAppError('system', result) };
  } catch (cause) {
    return { ok: false, error: fromThrown('system', cause) };
  }
}

export const useOnboardingStore = create<OnboardingState>()((set, get) => ({
  tmuxRecheck: { phase: 'idle' },
  tmuxFoundNoticeDismissed: false,
  importOffer: { phase: 'hidden' },
  importHandled: false,

  init: () => {
    let disposed = false;
    void (async () => {
      const result = await invoke((api) => api.system.getImportCandidate());
      if (disposed || get().importHandled || get().importOffer.phase !== 'hidden') return;
      if (!result.ok) {
        // Not offering is the only safe outcome; nothing was changed.
        console.warn(`[onboarding] import candidate unavailable: ${result.error.code}`);
        return;
      }
      const counts = offerFromCandidate(result.data);
      // The user may have created a project meanwhile: Main's answer is stale then.
      if (counts && useProjectsStore.getState().projects.length === 0) {
        set({ importOffer: { phase: 'offer', counts } });
      }
    })();
    // Once a project exists, this app's database is no longer empty: Main
    // would refuse the import, so the pending offer disappears by itself.
    const unsubscribe = useProjectsStore.subscribe((s) => {
      if (s.projects.length > 0 && get().importOffer.phase === 'offer') {
        set({ importOffer: { phase: 'hidden' }, importHandled: true });
      }
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  },

  recheckTmux: async () => {
    if (get().tmuxRecheck.phase === 'running') return;
    set({ tmuxRecheck: { phase: 'running' }, tmuxFoundNoticeDismissed: false });
    const result = await invoke((api) => api.system.recheckTmux());
    if (!result.ok) {
      set({ tmuxRecheck: { phase: 'error', error: result.error } });
      return;
    }
    const info = result.data;
    useSystemStore.setState({ info, error: null });
    set({ tmuxRecheck: { phase: 'done', info } });
    if (!info.tmux.available) return;
    // Main started the engine and reconciled: reload what depends on tmux.
    // Visible panes attach through the sessions listing (workspace store).
    await Promise.all([
      useProjectsStore.getState().load(),
      useSessionsStore.getState().load(),
      useUnreadableRecordsStore.getState().load(),
    ]);
  },

  dismissTmuxFoundNotice: () => set({ tmuxFoundNoticeDismissed: true }),

  skipImport: () => {
    if (get().importOffer.phase === 'running') return;
    set({ importOffer: { phase: 'hidden' }, importHandled: true });
  },

  confirmImport: async () => {
    const offer = get().importOffer;
    if (offer.phase !== 'offer' && offer.phase !== 'error') return;
    const { counts } = offer;
    set({ importOffer: { phase: 'running', counts } });
    const result = await invoke<ImportDevDataResult>((api) => api.system.importDevData({ confirm: true }));
    if (!result.ok) {
      set({ importOffer: { phase: 'error', counts, error: result.error } });
      return;
    }
    set({ importOffer: { phase: 'done', imported: result.data.imported }, importHandled: true });
    const { database } = result.data;
    useSystemStore.setState((s) => (s.info ? { info: { ...s.info, database } } : {}));
    // The imported sessions get the once-per-launch interrupted-sessions check.
    useRecoveryStore.setState({ autoChecked: false });
    await Promise.all([
      useSystemStore.getState().load(),
      // init: list + restore the imported selected project.
      useProjectsStore.getState().init({ explicit: true }),
      useSessionsStore.getState().load(),
      useUnreadableRecordsStore.getState().load(),
    ]);
    // The imported tabs and panes (the current workspace wins if it has tabs).
    await useWorkspaceStore.getState().reloadSaved();
  },

  closeImportResult: () => {
    if (get().importOffer.phase !== 'done') return;
    set({ importOffer: { phase: 'hidden' } });
  },
}));
