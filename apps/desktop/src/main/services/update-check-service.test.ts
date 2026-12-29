import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '@termhub/database';
import type { UpdateStatus } from '@termhub/shared';
import type { Logger } from '../logger';
import { DatabaseService } from './database-service';
import { DatabaseUnavailableError } from './errors';
import {
  createUpdatePreferenceStore,
  MAX_UPDATE_RESPONSE_BYTES,
  UPDATES_ENABLED_PREFERENCE_KEY,
  UpdateCheckService,
  type UpdateFetch,
  type UpdatePreferenceStore,
} from './update-check-service';
import { RELEASE_PAGE_PREFIX, UPGRADE_COMMAND } from './update-release';

const MIGRATIONS = resolve(__dirname, '../../../../../packages/database/drizzle');
const ENDPOINT = 'https://api.github.com/repos/Aziz-dev-disign/termhub/releases/latest';
const DAY = 24 * 60 * 60 * 1000;

const logger = (): Logger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function releaseBody(tag: string): string {
  return JSON.stringify({
    tag_name: tag,
    html_url: `${RELEASE_PAGE_PREFIX}tag/${tag}`,
    published_at: '2026-12-01T10:00:00Z',
    draft: false,
    prerelease: false,
  });
}

function memoryPreferences(initial: boolean | null = null): UpdatePreferenceStore & { value: boolean | null } {
  const store = {
    value: initial,
    read: () => store.value,
    write: (enabled: boolean) => {
      store.value = enabled;
    },
  };
  return store;
}

function setup(options: { supported?: boolean; enabled?: boolean | null; fetch?: UpdateFetch; currentVersion?: string } = {}) {
  const fetch = vi.fn<UpdateFetch>(options.fetch ?? (async () => new Response(releaseBody('v0.2.0'))));
  const preferences = memoryPreferences(options.enabled ?? null);
  const broadcasts: UpdateStatus[] = [];
  const log = logger();
  const service = new UpdateCheckService({
    currentVersion: options.currentVersion ?? '0.1.1',
    platform: 'darwin',
    supported: options.supported ?? true,
    endpoint: ENDPOINT,
    fetch,
    preferences,
    broadcast: (status) => broadcasts.push(status),
    logger: log,
    now: () => Date.parse('2026-12-08T12:00:00Z'),
  });
  return { service, fetch, preferences, broadcasts, log };
}

describe('UpdateCheckService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('initial status: enabled by default, idle, the brew command, nothing fetched', () => {
    const { service, fetch } = setup();
    expect(service.status()).toEqual({
      enabled: true,
      state: 'idle',
      currentVersion: '0.1.1',
      latest: null,
      checkedAt: null,
      errorCode: null,
      upgradeCommand: UPGRADE_COMMAND,
    });
    expect(UPGRADE_COMMAND).toBe('brew upgrade --cask termhub');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('Windows / Linux: no Homebrew command, the release page is the way', () => {
    const base = setup().service;
    base.dispose();
    for (const platform of ['win32', 'linux'] as const) {
      const service = new UpdateCheckService({
        currentVersion: '0.1.1',
        platform,
        supported: true,
        endpoint: ENDPOINT,
        fetch: vi.fn<UpdateFetch>(),
        preferences: memoryPreferences(null),
        broadcast: () => undefined,
        logger: logger(),
      });
      expect(service.status().upgradeCommand).toBeNull();
      service.dispose();
    }
  });

  it('newer release -> available (fixed endpoint, generic headers only)', async () => {
    const { service, fetch, broadcasts, log } = setup();
    const status = await service.checkNow();
    expect(status).toMatchObject({
      state: 'available',
      latest: { version: '0.2.0', url: `${RELEASE_PAGE_PREFIX}tag/v0.2.0`, publishedAt: '2026-12-01T10:00:00.000Z' },
      checkedAt: '2026-12-08T12:00:00.000Z',
      errorCode: null,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(ENDPOINT);
    expect(init.headers).toEqual({ Accept: 'application/vnd.github+json', 'User-Agent': 'TermHub' });
    expect(broadcasts.map((s) => s.state)).toEqual(['checking', 'available']);
    expect(log.info).toHaveBeenCalledWith('update available', { version: '0.2.0' });
  });

  it('404 (no published release yet) -> up-to-date, not an error', async () => {
    const { service } = setup({ fetch: async () => new Response('{"message":"Not Found"}', { status: 404 }) });
    await expect(service.checkNow()).resolves.toMatchObject({ state: 'up-to-date', latest: null, errorCode: null });
  });

  it('same version -> up-to-date', async () => {
    const { service } = setup({ fetch: async () => new Response(releaseBody('v0.1.1')) });
    await expect(service.checkNow()).resolves.toMatchObject({ state: 'up-to-date', latest: null, errorCode: null });
  });

  it('errors map to stable codes; logs never contain the URL or the body', async () => {
    const cases: Array<[UpdateFetch, string]> = [
      [async () => new Response('rate limited https://secret.example', { status: 403 }), 'HTTP_403'],
      [async () => new Response('server error', { status: 500 }), 'HTTP_500'],
      [async () => new Response('<html>not json'), 'INVALID_RESPONSE'],
      [async () => new Response(JSON.stringify({ tag_name: 1 })), 'INVALID_RESPONSE'],
      [async () => Promise.reject(new TypeError(`fetch failed ${ENDPOINT}`)), 'NETWORK'],
      [
        async () => new Response('x'.repeat(MAX_UPDATE_RESPONSE_BYTES + 1), { headers: { 'content-length': '' } }),
        'INVALID_RESPONSE',
      ],
      [
        async () => new Response('{}', { headers: { 'content-length': String(MAX_UPDATE_RESPONSE_BYTES + 1) } }),
        'INVALID_RESPONSE',
      ],
    ];
    for (const [fetch, code] of cases) {
      const { service, log } = setup({ fetch });
      await expect(service.checkNow()).resolves.toMatchObject({ state: 'error', errorCode: code, latest: null });
      const logged = JSON.stringify([...vi.mocked(log.warn).mock.calls, ...vi.mocked(log.info).mock.calls]);
      expect(logged).not.toContain('github.com');
      expect(logged).not.toContain('secret');
      expect(logged).toContain(code);
    }
  });

  it('a request that does not answer in 10 s -> TIMEOUT', async () => {
    const hanging: UpdateFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const { service } = setup({ fetch: hanging });
    const pending = service.checkNow();
    expect(service.status().state).toBe('checking');
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toMatchObject({ state: 'error', errorCode: 'TIMEOUT' });
  });

  it('checks are serialized: concurrent callers share one request', async () => {
    let release!: (r: Response) => void;
    const { service, fetch } = setup({ fetch: () => new Promise((r) => (release = r)) });
    const a = service.checkNow();
    const b = service.checkNow();
    release(new Response(releaseBody('v0.2.0')));
    const [sa, sb] = await Promise.all([a, b]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sa.state).toBe('available');
    expect(sb.state).toBe('available');
  });

  it('schedule: first check 10 s after start, then every 24 h', async () => {
    const { service, fetch } = setup();
    service.start();
    service.start(); // idempotent
    await vi.advanceTimersByTimeAsync(9_999);
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DAY - 1);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(DAY);
    expect(fetch).toHaveBeenCalledTimes(3);
    service.dispose();
    await vi.advanceTimersByTimeAsync(3 * DAY);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('an explicit check restarts the 24 h period', async () => {
    const { service, fetch } = setup();
    service.start();
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(12 * 60 * 60 * 1000);
    await service.checkNow();
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(DAY - 1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    service.dispose();
  });

  it('disabled: no request at all (schedule nor checkNow), state disabled', async () => {
    const { service, fetch } = setup({ enabled: false });
    service.start();
    await vi.advanceTimersByTimeAsync(3 * DAY);
    await expect(service.checkNow()).resolves.toMatchObject({ enabled: false, state: 'disabled', latest: null });
    expect(fetch).not.toHaveBeenCalled();
    service.dispose();
  });

  it('unsupported (development build): no request, enabled flag still reported and stored', async () => {
    const { service, fetch, preferences } = setup({ supported: false });
    service.start();
    await vi.advanceTimersByTimeAsync(3 * DAY);
    await expect(service.checkNow()).resolves.toMatchObject({ enabled: true, state: 'unsupported' });
    expect(service.setEnabled(false)).toMatchObject({ enabled: false, state: 'unsupported' });
    expect(preferences.value).toBe(false);
    expect(service.setEnabled(true)).toMatchObject({ enabled: true, state: 'unsupported' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('setEnabled(false) persists, cancels the request in flight and drops its result', async () => {
    let release!: (r: Response) => void;
    const { service, preferences, broadcasts } = setup({ fetch: () => new Promise((r) => (release = r)) });
    const pending = service.checkNow();
    expect(service.setEnabled(false)).toMatchObject({ enabled: false, state: 'disabled', latest: null });
    expect(preferences.value).toBe(false);
    release(new Response(releaseBody('v0.2.0')));
    await expect(pending).resolves.toMatchObject({ state: 'disabled', latest: null });
    expect(broadcasts.at(-1)).toMatchObject({ state: 'disabled' });
  });

  it('setEnabled(true) after disabled checks right away', async () => {
    const { service, fetch, preferences } = setup({ enabled: false });
    expect(service.setEnabled(true)).toMatchObject({ enabled: true, state: 'checking' });
    expect(preferences.value).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(service.status()).toMatchObject({ state: 'available' });
  });

  it('setEnabled throws (nothing changed) when the preference cannot be stored', async () => {
    const { service, preferences, fetch } = setup();
    preferences.write = () => {
      throw new DatabaseUnavailableError();
    };
    expect(() => service.setEnabled(false)).toThrow(DatabaseUnavailableError);
    expect(service.status()).toMatchObject({ enabled: true, state: 'idle' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('update check preference (preferences table)', () => {
  let root: string;
  let database: DatabaseService;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'termhub-updates-'));
    database = new DatabaseService({
      filePath: join(root, 'termhub.db'),
      migrationsFolder: MIGRATIONS,
      openDatabase,
      logger: logger(),
    });
  });
  afterEach(() => {
    database.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('missing -> null (default ON); stored as a JSON boolean under updates.checkEnabled; survives a reopen', () => {
    database.open();
    const store = createUpdatePreferenceStore(database);
    expect(store.read()).toBeNull();
    store.write(false);
    expect(database.database!.preferences.get(UPDATES_ENABLED_PREFERENCE_KEY)?.value).toBe(false);
    database.close();
    database.open();
    expect(createUpdatePreferenceStore(database).read()).toBe(false);
  });

  it('a non-boolean value is ignored (default ON)', () => {
    database.open();
    database.database!.preferences.set(UPDATES_ENABLED_PREFERENCE_KEY, 'no');
    expect(createUpdatePreferenceStore(database).read()).toBeNull();
  });

  it('database unavailable: read -> null, write -> DatabaseUnavailableError', () => {
    const store = createUpdatePreferenceStore(database);
    expect(store.read()).toBeNull();
    expect(() => store.write(false)).toThrow(DatabaseUnavailableError);
  });
});
