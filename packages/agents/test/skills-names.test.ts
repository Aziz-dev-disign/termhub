import { describe, expect, it } from 'vitest';
import { describeSkill } from '../src/skills/describe';
import {
  hasForbiddenClaudeCharacters,
  invocationFor,
  isReservedSyncedName,
  isStandardName,
  unknownFieldsDetail,
} from '../src/skills/names';
import { projectDirectories } from '../src/skills/locations';

describe('skill names', () => {
  it('validates Agent Skills standard names', () => {
    for (const ok of ['a', 'deploy', 'pdf-tools', 'a1-b2', 'x'.repeat(64)]) expect(isStandardName(ok)).toBe(true);
    for (const bad of ['', 'Deploy', '-a', 'a-', 'a--b', 'a_b', 'a b', 'é', 'x'.repeat(65)]) {
      expect(isStandardName(bad)).toBe(false);
    }
  });

  it('detects characters Claude refuses', () => {
    for (const bad of [' lead', 'trail ', 'two  spaces', 'a<b', 'a>b', 'zero​width', 'bidi‮abc', 'ctl\u0007', 'pua', 'tab\t']) {
      expect(hasForbiddenClaudeCharacters(bad)).toBe(true);
    }
    for (const ok of ['deploy', 'My Skill', 'café', 'a:b']) expect(hasForbiddenClaudeCharacters(ok)).toBe(false);
  });

  it('recognises the reserved synced folder in any case', () => {
    expect(isReservedSyncedName('synced')).toBe(true);
    expect(isReservedSyncedName('SyNcEd')).toBe(true);
    expect(isReservedSyncedName('synced2')).toBe(false);
  });

  it('builds invocations', () => {
    expect(invocationFor('claude-skill', 'user', 'deploy')).toBe('/deploy');
    expect(invocationFor('claude-skill', 'synced', 'deploy')).toBe('/anthropic-skills:deploy');
    expect(invocationFor('claude-command', 'user', 'deploy')).toBe('/deploy');
    expect(invocationFor('claude-command', 'project', 'component', ['frontend'])).toBe('/frontend:component');
    expect(invocationFor('claude-command', 'project', 'name', ['dir', 'sub'])).toBe('/dir:sub:name');
    expect(invocationFor('agent-skill', 'user', 'deploy')).toBe('$deploy');
  });

  it('lists unknown fields (bounded detail)', () => {
    expect(unknownFieldsDetail('claude-skill', ['name', 'hooks', 'shell'])).toBeNull();
    expect(unknownFieldsDetail('claude-skill', ['name', 'foo', 'bar'])).toBe('foo, bar');
    expect(unknownFieldsDetail('agent-skill', ['name', 'hooks'])).toBe('hooks');
    const many = Array.from({ length: 100 }, (_, index) => `field${index}`);
    expect((unknownFieldsDetail('agent-skill', many) ?? '').length).toBeLessThanOrEqual(200);
  });
});

describe('name warnings per format', () => {
  const data = (text: string) => Buffer.from(text, 'utf8');
  const codes = (input: Parameters<typeof describeSkill>[0]) => describeSkill(input).warnings.map((w) => w.code);

  it('agent-skill: name and description required, standard name, folder match', () => {
    const base = { format: 'agent-skill' as const, scope: 'user' as const, partial: false, checkReservedSynced: false };
    expect(codes({ ...base, baseName: 'My_Skill', data: data('# no frontmatter') })).toEqual(
      expect.arrayContaining(['name-missing', 'description-missing', 'name-invalid-standard']),
    );
    expect(codes({ ...base, baseName: 'folder', data: data('---\nname: other\ndescription: d\n---\n') })).toEqual([
      'name-folder-mismatch',
    ]);
    const ok = describeSkill({ ...base, baseName: 'deploy', data: data('---\nname: deploy\ndescription: d\n---\n') });
    expect(ok.warnings).toEqual([]);
    expect(ok.invocation).toBe('$deploy');
    expect(ok.nameOrigin).toBe('frontmatter');
  });

  it('claude-skill: only description is recommended, forbidden characters, reserved synced', () => {
    const base = { format: 'claude-skill' as const, scope: 'project' as const, partial: false };
    expect(codes({ ...base, baseName: 'My Skill', checkReservedSynced: false, data: data('---\n---\n') })).toEqual([
      'description-missing',
    ]);
    expect(codes({ ...base, baseName: 'x', checkReservedSynced: false, data: data('---\nname: "a  b"\ndescription: d\n---\n') })).toEqual([
      'name-forbidden-characters',
    ]);
    expect(codes({ ...base, baseName: 'Synced', checkReservedSynced: true, data: data('---\ndescription: d\n---\n') })).toEqual([
      'reserved-folder-synced',
    ]);
  });
});

describe('project walk-up directories', () => {
  it('walks from the directory up to the repository root inclusive', () => {
    expect(projectDirectories({ directory: '/w/repo/a/b', repoRoot: '/w/repo' }, '/Users/me')).toEqual([
      '/w/repo/a/b',
      '/w/repo/a',
      '/w/repo',
    ]);
  });

  it('reads only the directory outside a repository or outside its root', () => {
    expect(projectDirectories({ directory: '/w/p', repoRoot: null }, '/Users/me')).toEqual(['/w/p']);
    expect(projectDirectories({ directory: '/w/p', repoRoot: '/other' }, '/Users/me')).toEqual(['/w/p']);
  });

  it('never reaches home or above', () => {
    expect(projectDirectories({ directory: '/Users/me/code/p', repoRoot: '/Users/me' }, '/Users/me')).toEqual([
      '/Users/me/code/p',
      '/Users/me/code',
    ]);
    expect(projectDirectories({ directory: '/Users/me', repoRoot: null }, '/Users/me')).toEqual([]);
    expect(projectDirectories({ directory: 'relative', repoRoot: null }, '/Users/me')).toEqual([]);
  });
});
