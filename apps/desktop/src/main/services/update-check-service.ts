import type { UpdateRelease, UpdateStatus } from '@termhub/shared';
import { createLogger, type Logger } from '../logger';
import { requireDatabase, type DatabaseProvider } from './project-service';
import { evaluateLatestRelease, UPGRADE_COMMAND } from './update-release';

/** Preference row (JSON boolean). Missing or unreadable -> default ON. */
export const UPDATES_ENABLED_PREFERENCE_KEY = 'updates.checkEnabled';
export const UPDATE_CHECK_INITIAL_DELAY_MS = 10_000;
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const UPDATE_CHECK_TIMEOUT_MS = 10_000;
/** A GitHub release answer is a few KB (tens with many assets). */
export const MAX_UPDATE_RESPONSE_BYTES = 1024 * 1024;

/** Request headers: nothing about the user or the machine. */
export const UPDATE_REQUEST_HEADERS: Readonly<Record<string, string>> = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'TermHub',
};

export type UpdateErrorCode = 'NETWORK' | 'TIMEOUT' | 'INVALID_RESPONSE' | `HTTP_${number}`;

/** The subset of `fetch` used (Electron `net.fetch` in the app, a fake in unit tests). */
export type UpdateFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<Response>;

export interface UpdatePreferenceStore {
  /** null when not stored, unreadable or the database is unavailable. */
  read(): boolean | null;
  /** Throws DatabaseUnavailableError when the database is not open. */
  write(enabled: boolean): void;
}

/** `updates.checkEnabled` in the `preferences` table. */
export function createUpdatePreferenceStore(database: DatabaseProvider): UpdatePreferenceStore {
  return {
    read: () => {
      const db = database.database;
      if (!db) return null;
      try {
        const value = db.preferences.get(UPDATES_ENABLED_PREFERENCE_KEY)?.value;
        return typeof value === 'boolean' ? value : null;
      } catch {
        return null;
      }
    },
    write: (enabled) => {
      requireDatabase(database).preferences.set(UPDATES_ENABLED_PREFERENCE_KEY, enabled);
    },
  };
}

export interface UpdateCheckServiceDeps {
  currentVersion: string;
  /** Default process.platform: the Homebrew command is only offered on macOS. */
  platform?: NodeJS.Platform;
  /**
   * Checks happen only when true: the packaged app, or a development build
   * given the TERMHUB_UPDATE_URL test hook. Otherwise the state is
   * 'unsupported' and nothing is ever fetched.
   */
  supported: boolean;
  /** GITHUB_LATEST_RELEASE_URL, or the loopback test hook URL. */
  endpoint: string;
  fetch: UpdateFetch;
  preferences: UpdatePreferenceStore;
  /** `updates:changed` to every window. */
  broadcast: (status: UpdateStatus) => void;
  logger?: Logger;
  initialDelayMs?: number;
  intervalMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

type Phase = 'idle' | 'checking' | 'up-to-date' | 'available' | 'error';
type Outcome =
  | { kind: 'up-to-date'; reason: string }
  | { kind: 'available'; release: UpdateRelease }
  | { kind: 'error'; errorCode: UpdateErrorCode }
  | { kind: 'cancelled' };

class ResponseTooLargeError extends Error {
  override readonly name = 'ResponseTooLargeError';
}

/**
 * "New version available" notice (post-MVP). TermHub never downloads nor
 * installs anything: it asks GitHub for the latest release of the TermHub
 * repository and tells the user, who updates with Homebrew or the DMG.
 *
 * - Only when `supported` and enabled (preference, default ON): disabled
 *   means no network request at all (re-checked right before each fetch).
 * - Schedule: `initialDelayMs` after start(), then every `intervalMs`; an
 *   explicit checkNow() restarts the period. Checks are serialized (one
 *   request at a time; concurrent callers share it).
 * - Failures become state 'error' + a stable errorCode (NETWORK, TIMEOUT,
 *   INVALID_RESPONSE, HTTP_<status>); logs never contain the URL or the body.
 */
export class UpdateCheckService {
  private readonly log: Logger;
  private readonly initialDelayMs: number;
  private readonly intervalMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  private phase: Phase = 'idle';
  private latest: UpdateRelease | null = null;
  private checkedAt: string | null = null;
  private errorCode: UpdateErrorCode | null = null;
  private inFlight: Promise<void> | null = null;
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private disposed = false;

  constructor(private readonly deps: UpdateCheckServiceDeps) {
    this.log = deps.logger ?? createLogger('updates');
    this.initialDelayMs = deps.initialDelayMs ?? UPDATE_CHECK_INITIAL_DELAY_MS;
    this.intervalMs = deps.intervalMs ?? UPDATE_CHECK_INTERVAL_MS;
    this.timeoutMs = deps.timeoutMs ?? UPDATE_CHECK_TIMEOUT_MS;
    this.now = deps.now ?? Date.now;
  }

  /** Starts the schedule (first check after `initialDelayMs`). Idempotent. */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.schedule(this.initialDelayMs);
  }

  /** Stops timers and cancels a request in flight (shutdown). */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
    this.cancelInFlight();
  }

  status(): UpdateStatus {
    const enabled = this.isEnabled();
    const base = { enabled, currentVersion: this.deps.currentVersion, upgradeCommand: (this.deps.platform ?? process.platform) === 'darwin' ? UPGRADE_COMMAND : null };
    if (!this.deps.supported) {
      return { ...base, state: 'unsupported', latest: null, checkedAt: null, errorCode: null };
    }
    if (!enabled) return { ...base, state: 'disabled', latest: null, checkedAt: this.checkedAt, errorCode: null };
    return {
      ...base,
      state: this.phase,
      latest: this.phase === 'available' ? this.latest : null,
      checkedAt: this.checkedAt,
      errorCode: this.phase === 'error' ? this.errorCode : null,
    };
  }

  /** Explicit "Check now". Unsupported or disabled: no request, status unchanged. */
  async checkNow(): Promise<UpdateStatus> {
    if (this.deps.supported && !this.disposed && this.isEnabled()) {
      const check = this.runCheck();
      if (this.started) this.schedule(this.intervalMs);
      await check;
    }
    return this.status();
  }

  /**
   * Persists the preference (throws DatabaseUnavailableError, nothing changed,
   * when the database is not open). Disabling cancels a request in flight and
   * forgets the last result; enabling checks right away (when supported).
   */
  setEnabled(enabled: boolean): UpdateStatus {
    const was = this.isEnabled();
    this.deps.preferences.write(enabled);
    this.log.info('update checks preference changed', { enabled });
    if (!enabled) {
      this.cancelInFlight();
      this.phase = 'idle';
      this.latest = null;
      this.errorCode = null;
      this.notify();
      return this.status();
    }
    if (!was && this.deps.supported && !this.disposed) {
      void this.runCheck();
      if (this.started) this.schedule(this.intervalMs);
    }
    this.notify();
    return this.status();
  }

  // -------------------------------------------------------------------------

  private isEnabled(): boolean {
    return this.deps.preferences.read() ?? true;
  }

  private notify(): void {
    try {
      this.deps.broadcast(this.status());
    } catch (err) {
      this.log.warn('could not broadcast the update status', { error: err instanceof Error ? err.name : 'unknown' });
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(delayMs: number): void {
    this.clearTimer();
    if (!this.deps.supported || this.disposed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runCheck().finally(() => {
        // An explicit check meanwhile may already have rescheduled.
        if (this.timer === null) this.schedule(this.intervalMs);
      });
    }, delayMs);
  }

  private cancelInFlight(): void {
    const controller = this.controller;
    this.controller = null;
    controller?.abort();
  }

  private runCheck(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    const check = this.performCheck().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = check;
    return check;
  }

  private async performCheck(): Promise<void> {
    // Re-checked here: a disabled check never reaches the network.
    if (!this.deps.supported || this.disposed || !this.isEnabled()) return;
    const controller = new AbortController();
    this.controller = controller;
    this.phase = 'checking';
    this.notify();

    const outcome = await this.fetchOutcome(controller);
    // Disabled or disposed while in flight: the result is dropped.
    if (this.controller !== controller || outcome.kind === 'cancelled') return;
    this.controller = null;

    this.checkedAt = new Date(this.now()).toISOString();
    if (outcome.kind === 'available') {
      this.phase = 'available';
      this.latest = outcome.release;
      this.errorCode = null;
      this.log.info('update available', { version: outcome.release.version });
    } else if (outcome.kind === 'up-to-date') {
      this.phase = 'up-to-date';
      this.latest = null;
      this.errorCode = null;
      this.log.info('update check done: no newer release', { reason: outcome.reason });
    } else {
      this.phase = 'error';
      this.latest = null;
      this.errorCode = outcome.errorCode;
      this.log.warn('update check failed', { errorCode: outcome.errorCode });
    }
    this.notify();
  }

  private async fetchOutcome(controller: AbortController): Promise<Outcome> {
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    try {
      const response = await this.deps.fetch(this.deps.endpoint, {
        headers: { ...UPDATE_REQUEST_HEADERS },
        signal: controller.signal,
      });
      if (response.status === 404) {
        // No published release yet (GitHub answers 404 for /releases/latest):
        // nothing newer to tell the user, not an error.
        void response.body?.cancel().catch(() => undefined);
        return { kind: 'up-to-date', reason: 'no-release' };
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        const status = Number.isInteger(response.status) && response.status > 0 ? response.status : 0;
        return { kind: 'error', errorCode: `HTTP_${status}` };
      }
      const text = await readBodyCapped(response, MAX_UPDATE_RESPONSE_BYTES);
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return { kind: 'error', errorCode: 'INVALID_RESPONSE' };
      }
      const evaluation = evaluateLatestRelease(body, this.deps.currentVersion);
      if (evaluation.kind === 'invalid') return { kind: 'error', errorCode: 'INVALID_RESPONSE' };
      return evaluation.kind === 'available'
        ? { kind: 'available', release: evaluation.release }
        : { kind: 'up-to-date', reason: evaluation.reason };
    } catch (err) {
      if (timedOut) return { kind: 'error', errorCode: 'TIMEOUT' };
      if (controller.signal.aborted) return { kind: 'cancelled' };
      if (err instanceof ResponseTooLargeError) return { kind: 'error', errorCode: 'INVALID_RESPONSE' };
      return { kind: 'error', errorCode: 'NETWORK' };
    } finally {
      clearTimeout(timeout);
    }
  }
}

/** Reads the body as UTF-8, refusing more than `maxBytes` (announced or actual). */
export async function readBodyCapped(response: Response, maxBytes: number): Promise<string> {
  const announced = Number(response.headers.get('content-length'));
  if (Number.isFinite(announced) && announced > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw new ResponseTooLargeError();
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLargeError();
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
