import type { UpdateStatus } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import {
  describeUpdateError,
  describeUpdateState,
  DISMISSED_UPDATE_VERSION_KEY,
  formatUpdateTime,
  readDismissedVersion,
  shouldShowUpdatePill,
  writeDismissedVersion,
} from './update-notice';
import { MESSAGES } from './i18n/messages';

const m = MESSAGES.en.updates;

function status(over: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    enabled: true,
    state: 'available',
    currentVersion: '0.1.1',
    latest: { version: '0.2.0', url: 'https://github.com/Aziz-dev-disign/termhub/releases/tag/v0.2.0', publishedAt: null },
    checkedAt: '2026-12-08T12:00:00.000Z',
    errorCode: null,
    upgradeCommand: 'brew upgrade --cask termhub',
    ...over,
  };
}

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('update pill visibility', () => {
  it('shown only for an available, not dismissed version', () => {
    expect(shouldShowUpdatePill(status(), null)).toBe(true);
    expect(shouldShowUpdatePill(status(), '0.1.9')).toBe(true);
    expect(shouldShowUpdatePill(status(), '0.2.0')).toBe(false);
    expect(shouldShowUpdatePill(null, null)).toBe(false);
    for (const state of ['up-to-date', 'error', 'disabled', 'unsupported', 'idle', 'checking'] as const) {
      expect(shouldShowUpdatePill(status({ state }), null), state).toBe(false);
    }
    expect(shouldShowUpdatePill(status({ latest: null }), null)).toBe(false);
  });
});

describe('dismissed version (localStorage)', () => {
  it('round-trips a version; ignores garbage and storage failures', () => {
    const storage = memoryStorage();
    expect(readDismissedVersion(storage)).toBeNull();
    expect(writeDismissedVersion(storage, '0.2.0')).toBe(true);
    expect(storage.data.get(DISMISSED_UPDATE_VERSION_KEY)).toBe('0.2.0');
    expect(readDismissedVersion(storage)).toBe('0.2.0');
    expect(readDismissedVersion(memoryStorage({ [DISMISSED_UPDATE_VERSION_KEY]: '<script>' }))).toBeNull();
    expect(writeDismissedVersion(storage, 'not-a-version')).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readDismissedVersion(throwing)).toBeNull();
    expect(writeDismissedVersion(throwing, '0.2.0')).toBe(false);
    expect(readDismissedVersion(null)).toBeNull();
  });
});

describe('wording', () => {
  it('error codes map to stable, honest texts', () => {
    expect(describeUpdateError('NETWORK', m)).toMatch(/could not be reached/);
    expect(describeUpdateError('TIMEOUT', m)).toMatch(/did not answer in time/);
    expect(describeUpdateError('INVALID_RESPONSE', m)).toMatch(/could not be read/);
    expect(describeUpdateError('HTTP_403', m)).toMatch(/HTTP 403.*rate limit/);
    expect(describeUpdateError('HTTP_500', m)).toMatch(/500/);
    expect(describeUpdateError('HTTP_500', m)).toBe('GitHub answered with an error (HTTP 500).');
    expect(describeUpdateError('WHATEVER', m)).toBe('The update check failed.');
    expect(describeUpdateError(null, m)).toBe('The update check failed.');
  });

  it('every state has a sentence', () => {
    expect(describeUpdateState(status(), m)).toBe('TermHub 0.2.0 is available (you have 0.1.1).');
    expect(describeUpdateState(status({ state: 'up-to-date', latest: null }), m)).toBe('TermHub 0.1.1 is the latest version.');
    expect(describeUpdateState(status({ state: 'disabled' }), m)).toMatch(/turned off/);
    expect(describeUpdateState(status({ state: 'unsupported' }), m)).toMatch(/development build/);
    expect(describeUpdateState(status({ state: 'error', errorCode: 'TIMEOUT' }), m)).toMatch(/did not answer/);
    expect(describeUpdateState(status({ state: 'idle' }), m)).toMatch(/Not checked yet/);
    expect(describeUpdateState(status({ state: 'checking' }), m)).toMatch(/Checking/);
    expect(describeUpdateState(status(), MESSAGES.fr.updates)).toBe('TermHub 0.2.0 est disponible (vous avez la 0.1.1).');
  });

  it('formatUpdateTime: null for missing or invalid timestamps', () => {
    expect(formatUpdateTime(null)).toBeNull();
    expect(formatUpdateTime('nope')).toBeNull();
    expect(formatUpdateTime('2026-12-08T12:00:00.000Z', 'en-US')).toMatch(/2026/);
  });
});
