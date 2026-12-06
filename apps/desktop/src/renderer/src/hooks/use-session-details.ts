import { useEffect, useState } from 'react';
import type { TmuxSessionDetails } from '@termhub/shared';

import { fromThrown, toAppError, type AppError } from '@renderer/lib/app-error';
import { getTermHubApi } from '@renderer/lib/termhub-api';

const POLL_INTERVAL_MS = 5_000;

export interface SessionDetailsState {
  details: TmuxSessionDetails | null;
  error: AppError | null;
}

const isActiveWindow = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

/**
 * Live details of the attached session (`terminal.getSessionInfo`).
 * Fetched when `clientId` changes (attach), then every 5 s while the window
 * is visible and focused. Polling stops when the window is hidden/blurred,
 * when `clientId` becomes null and on unmount; it refreshes immediately when
 * the window comes back.
 */
export function useSessionDetails(sessionName: string | null, clientId: string | null): SessionDetailsState {
  const [state, setState] = useState<SessionDetailsState>({ details: null, error: null });

  useEffect(() => {
    setState({ details: null, error: null });
    const api = getTermHubApi();
    if (!api || !sessionName || !clientId) return;

    let disposed = false;
    let inFlight = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    const fetchOnce = async (): Promise<void> => {
      if (inFlight) return;
      inFlight = true;
      try {
        const result = await api.terminal.getSessionInfo({ sessionName });
        if (disposed) return;
        if (result.ok) setState({ details: result.data, error: null });
        else setState((prev) => ({ details: prev.details, error: toAppError('session-info', result) }));
      } catch (cause) {
        if (!disposed) setState((prev) => ({ details: prev.details, error: fromThrown('session-info', cause) }));
      } finally {
        inFlight = false;
      }
    };

    const stop = (): void => {
      clearInterval(timer);
      timer = undefined;
    };
    const start = (): void => {
      if (timer !== undefined || !isActiveWindow()) return;
      timer = setInterval(() => void fetchOnce(), POLL_INTERVAL_MS);
    };
    const onActivityChange = (): void => {
      if (isActiveWindow()) {
        void fetchOnce();
        start();
      } else {
        stop();
      }
    };

    void fetchOnce();
    start();
    document.addEventListener('visibilitychange', onActivityChange);
    window.addEventListener('focus', onActivityChange);
    window.addEventListener('blur', onActivityChange);

    return () => {
      disposed = true;
      stop();
      document.removeEventListener('visibilitychange', onActivityChange);
      window.removeEventListener('focus', onActivityChange);
      window.removeEventListener('blur', onActivityChange);
    };
  }, [sessionName, clientId]);

  return state;
}
