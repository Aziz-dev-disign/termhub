import { describe, expect, it } from 'vitest';
import { RecoverDatabaseRequestSchema } from '../../packages/shared/src';

describe('RecoverDatabaseRequestSchema (Phase 8 contract)', () => {
  it('requires an explicit confirm: true and nothing else', () => {
    expect(RecoverDatabaseRequestSchema.safeParse({ confirm: true }).success).toBe(true);
    for (const bad of [{}, { confirm: false }, { confirm: 'true' }, { confirm: true, path: '/tmp/x' }, null]) {
      expect(RecoverDatabaseRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});

import { DeleteUnreadableRecordRequestSchema } from '../../packages/shared/src';

describe('DeleteUnreadableRecordRequestSchema (Phase 8 review fix)', () => {
  it('requires table, id and confirm: true; strict', () => {
    expect(DeleteUnreadableRecordRequestSchema.safeParse({ table: 'sessions', id: 'x', confirm: true }).success).toBe(true);
    expect(DeleteUnreadableRecordRequestSchema.safeParse({ table: 'projects', id: 'p', confirm: true }).success).toBe(true);
    for (const bad of [
      { table: 'sessions', id: 'x' },
      { table: 'sessions', id: 'x', confirm: false },
      { table: 'preferences', id: 'x', confirm: true },
      { table: 'sessions', id: '', confirm: true },
      { table: 'sessions', id: 'x', confirm: true, extra: 1 },
    ]) {
      expect(DeleteUnreadableRecordRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});

import { ImportDevDataRequestSchema } from '../../packages/shared/src';

describe('ImportDevDataRequestSchema (Phase 10)', () => {
  it('requires confirm: true only; never a path', () => {
    expect(ImportDevDataRequestSchema.safeParse({ confirm: true }).success).toBe(true);
    for (const bad of [{}, { confirm: false }, { confirm: true, path: '/tmp/x.db' }, null]) {
      expect(ImportDevDataRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});

import { SetUpdatesEnabledRequestSchema } from '../../packages/shared/src';

describe('SetUpdatesEnabledRequestSchema (post-MVP update notice)', () => {
  it('accepts only { enabled: boolean }', () => {
    expect(SetUpdatesEnabledRequestSchema.safeParse({ enabled: true }).success).toBe(true);
    expect(SetUpdatesEnabledRequestSchema.safeParse({ enabled: false }).success).toBe(true);
    for (const bad of [{}, { enabled: 'yes' }, { enabled: true, url: 'https://x' }, null]) {
      expect(SetUpdatesEnabledRequestSchema.safeParse(bad).success).toBe(false);
    }
  });
});
