import { describe, expect, it } from 'vitest';
import { GitStatusRequestSchema } from '../../packages/shared/src';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';

describe('GitStatusRequestSchema (Phase 7 contract)', () => {
  it('accepts exactly one of projectId / sessionId, optional force', () => {
    expect(GitStatusRequestSchema.safeParse({ projectId: PID }).success).toBe(true);
    expect(GitStatusRequestSchema.safeParse({ sessionId: PID, force: true }).success).toBe(true);
  });

  it('refuses none, both, bad ids, and any path-like or extra field', () => {
    expect(GitStatusRequestSchema.safeParse({}).success).toBe(false);
    expect(GitStatusRequestSchema.safeParse({ projectId: PID, sessionId: PID }).success).toBe(false);
    expect(GitStatusRequestSchema.safeParse({ projectId: '../etc' }).success).toBe(false);
    expect(GitStatusRequestSchema.safeParse({ projectId: PID, directory: '/etc' }).success).toBe(false);
    expect(GitStatusRequestSchema.safeParse({ projectId: PID, force: 'yes' }).success).toBe(false);
  });
});
