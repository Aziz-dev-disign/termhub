import { describe, expect, it } from 'vitest';
import {
  CHANGE_AREAS,
  ChangeEntryIdSchema,
  ChangesDiffRequestSchema,
  ChangesListRequestSchema,
  ChangesRevealRequestSchema,
  InvokeChannel,
} from '@termhub/shared';
import { MENU_COMMANDS } from '@termhub/shared/constants';

const PROJECT = '3f0b7a52-8a8f-4c55-9a4a-0d1b2a3c4d5e';
const SCAN = '6f1c2b3a-4d5e-4f60-8a1b-2c3d4e5f6a7b';

describe('Agent Intelligence phase 1 — changes contract', () => {
  it('channels are declared', () => {
    expect(InvokeChannel.ChangesList).toBe('changes:list');
    expect(InvokeChannel.ChangesDiff).toBe('changes:diff');
    expect(InvokeChannel.ChangesReveal).toBe('changes:reveal');
  });

  it('list takes a project id only (never a path)', () => {
    expect(ChangesListRequestSchema.safeParse({ projectId: PROJECT }).success).toBe(true);
    expect(ChangesListRequestSchema.safeParse({ projectId: PROJECT, force: true }).success).toBe(true);
    expect(ChangesListRequestSchema.safeParse({ projectId: PROJECT, path: '/etc' }).success).toBe(false);
    expect(ChangesListRequestSchema.safeParse({ projectId: 'not-a-uuid' }).success).toBe(false);
    expect(ChangesListRequestSchema.safeParse({}).success).toBe(false);
  });

  it('diff / reveal designate a file by (scanId, entryId) only', () => {
    const req = { projectId: PROJECT, scanId: SCAN, entryId: 'e0' };
    for (const schema of [ChangesDiffRequestSchema, ChangesRevealRequestSchema]) {
      expect(schema.safeParse(req).success).toBe(true);
      expect(schema.safeParse({ ...req, path: 'a.txt' }).success).toBe(false);
      expect(schema.safeParse({ ...req, root: '/' }).success).toBe(false);
      expect(schema.safeParse({ ...req, scanId: 'x' }).success).toBe(false);
      expect(schema.safeParse({ projectId: PROJECT, scanId: SCAN }).success).toBe(false);
    }
  });

  it('entry ids are e<digits> (max 5), nothing else', () => {
    for (const ok of ['e0', 'e4999', 'e99999']) expect(ChangeEntryIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of ['', 'e', 'e-1', 'E1', 'e1.5', 'e100000', '../a', 'e1 ', 'a.txt']) {
      expect(ChangeEntryIdSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('areas are ordered conflicted, staged, unstaged, untracked', () => {
    expect(CHANGE_AREAS).toEqual(['conflicted', 'staged', 'unstaged', 'untracked']);
  });

  it('the Changes view has a menu command', () => {
    expect(MENU_COMMANDS).toContain('open-changes');
  });
});
