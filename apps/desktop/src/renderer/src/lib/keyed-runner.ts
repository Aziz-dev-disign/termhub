/**
 * One run in flight per key. A request made while a run is in flight is
 * coalesced into ONE follow-up run after it (forced if any coalesced request
 * was forced), so requests never stack.
 */
export interface KeyedRunner {
  /** Resolves when the in-flight run (and its follow-up, if any) is done. */
  request: (key: string, force: boolean, run: (force: boolean) => Promise<void>) => Promise<void>;
  isRunning: (key: string) => boolean;
}

export function createKeyedRunner(hooks?: { onStart?: (key: string) => void; onEnd?: (key: string) => void }): KeyedRunner {
  const inFlight = new Map<string, Promise<void>>();
  const followUp = new Map<string, boolean>();

  return {
    request: (key, force, run) => {
      const running = inFlight.get(key);
      if (running) {
        followUp.set(key, (followUp.get(key) ?? false) || force);
        return running;
      }
      hooks?.onStart?.(key);
      const promise = (async () => {
        let next: boolean | undefined = force;
        try {
          while (next !== undefined) {
            followUp.delete(key);
            await run(next);
            next = followUp.get(key);
          }
        } finally {
          followUp.delete(key);
          inFlight.delete(key);
          hooks?.onEnd?.(key);
        }
      })();
      inFlight.set(key, promise);
      return promise;
    },
    isRunning: (key) => inFlight.has(key),
  };
}
