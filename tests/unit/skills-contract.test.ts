import { describe, expect, it } from 'vitest';
import {
  EventChannel,
  InvokeChannel,
  SKILL_AGENTS,
  SKILL_FORMATS,
  SKILL_SCOPES,
  SKILL_WARNING_CODES,
  SkillEntryIdSchema,
  SkillsEntryRequestSchema,
  SkillsListRequestSchema,
  SkillsWatchRequestSchema,
} from '@termhub/shared';
import { MENU_COMMANDS, SKILLS_INDEX_PREFERENCE_KEY } from '@termhub/shared/constants';

const PROJECT = '3f0b7a52-8a8f-4c55-9a4a-0d1b2a3c4d5e';
const SCAN = '6f1c2b3a-4d5e-4f60-8a1b-2c3d4e5f6a7b';

describe('Agent Intelligence phase 2 — skills contract', () => {
  it('channels are declared', () => {
    expect(InvokeChannel.SkillsList).toBe('skills:list');
    expect(InvokeChannel.SkillsRead).toBe('skills:read');
    expect(InvokeChannel.SkillsReveal).toBe('skills:reveal');
    expect(InvokeChannel.SkillsWatch).toBe('skills:watch');
    expect(EventChannel.SkillsInvalidated).toBe('skills:invalidated');
  });

  it('list takes a project id or null (never a path)', () => {
    expect(SkillsListRequestSchema.safeParse({ projectId: PROJECT }).success).toBe(true);
    expect(SkillsListRequestSchema.safeParse({ projectId: null, force: true }).success).toBe(true);
    expect(SkillsListRequestSchema.safeParse({ projectId: null, path: '/etc' }).success).toBe(false);
    expect(SkillsListRequestSchema.safeParse({ projectId: '/Users/x/.claude' }).success).toBe(false);
    expect(SkillsListRequestSchema.safeParse({}).success).toBe(false);
  });

  it('read / reveal designate a skill by (scanId, entryId) only', () => {
    const req = { scanId: SCAN, entryId: 'k0' };
    expect(SkillsEntryRequestSchema.safeParse(req).success).toBe(true);
    expect(SkillsEntryRequestSchema.safeParse({ ...req, path: '/Users/x/.codex/auth.json' }).success).toBe(false);
    expect(SkillsEntryRequestSchema.safeParse({ ...req, scanId: 'x' }).success).toBe(false);
    expect(SkillsEntryRequestSchema.safeParse({ scanId: SCAN }).success).toBe(false);
  });

  it('entry ids are k<digits> (max 5), nothing else', () => {
    for (const ok of ['k0', 'k1999', 'k99999']) expect(SkillEntryIdSchema.safeParse(ok).success).toBe(true);
    for (const bad of ['', 'k', 'k-1', 'K1', 'e1', 'k100000', '../SKILL.md', 'k1 ']) {
      expect(SkillEntryIdSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('watch takes a visibility flag and a scope only', () => {
    expect(SkillsWatchRequestSchema.safeParse({ active: true, projectId: PROJECT }).success).toBe(true);
    expect(SkillsWatchRequestSchema.safeParse({ active: false, projectId: null }).success).toBe(true);
    expect(SkillsWatchRequestSchema.safeParse({ active: true, projectId: null, roots: ['/'] }).success).toBe(false);
  });

  it('vocabularies are frozen', () => {
    expect(SKILL_AGENTS).toEqual(['claude-code', 'codex']);
    expect(SKILL_FORMATS).toEqual(['claude-skill', 'claude-command', 'agent-skill']);
    expect(SKILL_SCOPES).toEqual(['enterprise', 'user', 'synced', 'project', 'admin', 'system']);
    expect(SKILL_WARNING_CODES).toContain('experimental-location');
    expect(SKILL_WARNING_CODES).toContain('inferred-location');
    expect(new Set(SKILL_WARNING_CODES).size).toBe(SKILL_WARNING_CODES.length);
  });

  it('the Skills view has a menu command and a persisted index key', () => {
    expect(MENU_COMMANDS).toContain('open-skills');
    expect(SKILLS_INDEX_PREFERENCE_KEY).toBe('skills.index.v1');
  });
});
