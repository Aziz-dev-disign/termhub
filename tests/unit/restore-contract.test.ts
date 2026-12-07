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
