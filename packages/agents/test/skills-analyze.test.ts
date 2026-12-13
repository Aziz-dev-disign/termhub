import { describe, expect, it } from 'vitest';
import type { SkillFormat, SkillLocation, SkillScope } from '@termhub/shared';
import { analyzeChanges, buildRecords, indexKey, type ScannedLocation, type SkillCandidate } from '../src/skills/analyze';
import type { SkillIndexItem } from '../src/skills/contract';

let counter = 0;

function candidate(
  agent: 'claude-code' | 'codex',
  format: SkillFormat,
  scope: SkillScope,
  name: string,
  file: string,
  overrides: { contentKey?: string | null; fingerprint?: string; invocation?: string } = {},
): SkillCandidate {
  counter += 1;
  const invocation =
    overrides.invocation ??
    (agent === 'codex' ? `$${name}` : scope === 'synced' ? `/anthropic-skills:${name}` : `/${name}`);
  return {
    entry: {
      agent,
      format,
      scope,
      source: 'documented',
      compatibility: 'confirmed',
      name,
      nameOrigin: 'directory',
      invocation,
      description: 'd'.repeat(500),
      path: file,
      symlinkTarget: null,
      modifiedAt: 1,
      size: 1,
      fingerprint: overrides.fingerprint ?? `fp-${counter}`,
      fields: [],
      supportingFiles: { scripts: 0, references: 0, assets: 0, other: 0, truncated: false },
      state: 'ok',
      warnings: [],
    },
    absolutePath: file,
    confinementRoot: file,
    dev: 1,
    ino: counter,
    contentKey: overrides.contentKey === undefined ? `c-${counter}` : overrides.contentKey,
  };
}

describe('buildRecords', () => {
  it('sorts by agent, scope precedence, name and assigns k<index> ids', () => {
    const records = buildRecords([
      candidate('codex', 'agent-skill', 'user', 'b', '/c/b'),
      candidate('claude-code', 'claude-skill', 'project', 'a', '/p/a'),
      candidate('claude-code', 'claude-skill', 'enterprise', 'z', '/e/z'),
      candidate('claude-code', 'claude-skill', 'user', 'm', '/u/m'),
    ]);
    expect(records.map((r) => [r.entry.id, r.entry.scope, r.entry.name])).toEqual([
      ['k0', 'enterprise', 'z'],
      ['k1', 'user', 'm'],
      ['k2', 'project', 'a'],
      ['k3', 'user', 'b'],
    ]);
  });

  it('applies Claude precedence: enterprise > user > project, skill > command', () => {
    const records = buildRecords([
      candidate('claude-code', 'claude-skill', 'project', 'deploy', '/p/deploy'),
      candidate('claude-code', 'claude-skill', 'user', 'deploy', '/u/deploy'),
      candidate('claude-code', 'claude-skill', 'enterprise', 'deploy', '/e/deploy'),
      candidate('claude-code', 'claude-command', 'enterprise', 'deploy', '/e/cmd/deploy.md'),
    ]);
    const byPath = new Map(records.map((r) => [r.entry.path, r.entry]));
    const enterprise = byPath.get('/e/deploy');
    expect(enterprise?.shadowedBy).toBeNull();
    expect(byPath.get('/u/deploy')?.shadowedBy).toBe(enterprise?.id);
    expect(byPath.get('/p/deploy')?.shadowedBy).toBe(enterprise?.id);
    expect(byPath.get('/e/cmd/deploy.md')?.shadowedBy).toBe(enterprise?.id);
    expect(enterprise?.duplicateOf).toHaveLength(3);
  });

  it('a skill beats a legacy command of the same name in the same scope', () => {
    const records = buildRecords([
      candidate('claude-code', 'claude-command', 'user', 'deploy', '/u/cmd/deploy.md'),
      candidate('claude-code', 'claude-skill', 'user', 'deploy', '/u/deploy'),
    ]);
    const skill = records.find((r) => r.entry.format === 'claude-skill');
    const command = records.find((r) => r.entry.format === 'claude-command');
    expect(command?.entry.shadowedBy).toBe(skill?.entry.id);
    expect(skill?.entry.shadowedBy).toBeNull();
  });

  it('does not clash synced (namespaced) skills, nor command sub-directories', () => {
    const records = buildRecords([
      candidate('claude-code', 'claude-skill', 'user', 'deploy', '/u/deploy'),
      candidate('claude-code', 'claude-skill', 'synced', 'deploy', '/s/deploy'),
      candidate('claude-code', 'claude-command', 'user', 'deploy', '/u/cmd/ops/deploy.md', { invocation: '/ops:deploy' }),
    ]);
    for (const record of records) {
      expect(record.entry.duplicateOf).toEqual([]);
      expect(record.entry.shadowedBy).toBeNull();
    }
  });

  it('same-scope Claude duplicates are both kept, none shadowed', () => {
    const records = buildRecords([
      candidate('claude-code', 'claude-skill', 'project', 'x', '/p/a/x'),
      candidate('claude-code', 'claude-skill', 'project', 'x', '/p/x'),
    ]);
    expect(records.map((r) => r.entry.shadowedBy)).toEqual([null, null]);
    expect(records[0]?.entry.duplicateOf).toEqual(['k1']);
  });

  it('Codex duplicates are listed, never shadowed; agents do not clash', () => {
    const records = buildRecords([
      candidate('codex', 'agent-skill', 'user', 'deploy', '/a/deploy'),
      candidate('codex', 'agent-skill', 'admin', 'deploy', '/etc/deploy'),
      candidate('claude-code', 'claude-skill', 'user', 'deploy', '/u/deploy'),
    ]);
    const codex = records.filter((r) => r.entry.agent === 'codex');
    expect(codex.map((r) => r.entry.shadowedBy)).toEqual([null, null]);
    expect(codex[0]?.entry.duplicateOf).toEqual([codex[1]?.entry.id]);
    expect(records.find((r) => r.entry.agent === 'claude-code')?.entry.duplicateOf).toEqual([]);
  });

  it('links identical copies across agents (never compatibility)', () => {
    const records = buildRecords([
      candidate('codex', 'agent-skill', 'user', 'a', '/a/a', { contentKey: 'same' }),
      candidate('claude-code', 'claude-skill', 'user', 'b', '/u/b', { contentKey: 'same' }),
      candidate('claude-code', 'claude-skill', 'user', 'c', '/u/c', { contentKey: null }),
      candidate('claude-code', 'claude-skill', 'user', 'd', '/u/d', { contentKey: null }),
    ]);
    const [b, c, d, a] = records;
    expect(b?.entry.identicalTo).toEqual([a?.entry.id]);
    expect(a?.entry.identicalTo).toEqual([b?.entry.id]);
    expect(c?.entry.identicalTo).toEqual([]);
    expect(d?.entry.identicalTo).toEqual([]);
    expect(a?.entry.compatibility).toBe('confirmed');
  });
});

function location(
  agent: 'claude-code' | 'codex',
  format: SkillFormat,
  scope: SkillScope,
  dir: string,
  state: SkillLocation['state'] = 'found',
): ScannedLocation {
  return { location: { agent, format, scope, source: 'documented', path: dir, state, count: 0 }, realDir: state === 'absent' ? null : dir };
}

function item(agent: 'claude-code' | 'codex', format: SkillFormat, scope: SkillScope, file: string, fingerprint: string): SkillIndexItem {
  return { key: indexKey(agent, format, file), agent, format, scope, name: file, description: null, path: file, fingerprint };
}

describe('analyzeChanges', () => {
  it('computes new / modified / unchanged, removed and the merged snapshot', () => {
    const records = buildRecords([
      candidate('claude-code', 'claude-skill', 'user', 'same', '/h/.claude/skills/same/SKILL.md', { fingerprint: 'f1' }),
      candidate('claude-code', 'claude-skill', 'user', 'mod', '/h/.claude/skills/mod/SKILL.md', { fingerprint: 'f2-new' }),
      candidate('claude-code', 'claude-skill', 'user', 'fresh', '/h/.claude/skills/fresh/SKILL.md', { fingerprint: 'f3' }),
    ]);
    const previous = {
      version: 1 as const,
      indexedAt: 10,
      items: [
        item('claude-code', 'claude-skill', 'user', '/h/.claude/skills/same/SKILL.md', 'f1'),
        item('claude-code', 'claude-skill', 'user', '/h/.claude/skills/mod/SKILL.md', 'f2-old'),
        item('claude-code', 'claude-skill', 'user', '/h/.claude/skills/gone/SKILL.md', 'f4'),
        // Other project, not scanned now: kept, not removed.
        item('claude-code', 'claude-skill', 'project', '/other/.claude/skills/p/SKILL.md', 'f5'),
        // Scanned project location, missing now: removed.
        item('claude-code', 'claude-skill', 'project', '/repo/.claude/skills/old/SKILL.md', 'f6'),
        // Nested project under the scanned repo but not one of its locations: kept.
        item('claude-code', 'claude-skill', 'project', '/repo/sub/.claude/skills/n/SKILL.md', 'f7'),
        // Location denied this time: kept, not removed.
        item('codex', 'agent-skill', 'admin', '/etc/codex/skills/a/SKILL.md', 'f8'),
      ],
    };
    const locations = [
      location('claude-code', 'claude-skill', 'user', '/h/.claude/skills'),
      location('claude-code', 'claude-skill', 'project', '/repo/.claude/skills', 'absent'),
      location('codex', 'agent-skill', 'admin', '/etc/codex/skills', 'denied'),
    ];
    const { removed, snapshot } = analyzeChanges(records, previous, locations, 99);
    const change = Object.fromEntries(records.map((r) => [r.entry.name, r.entry.change]));
    expect(change).toEqual({ same: 'unchanged', mod: 'modified', fresh: 'new' });
    expect(removed.map((r) => r.path).sort()).toEqual([
      '/h/.claude/skills/gone/SKILL.md',
      '/repo/.claude/skills/old/SKILL.md',
    ]);
    expect(snapshot.version).toBe(1);
    expect(snapshot.indexedAt).toBe(99);
    expect(snapshot.items.map((i) => i.path)).toEqual([
      '/h/.claude/skills/fresh/SKILL.md',
      '/h/.claude/skills/mod/SKILL.md',
      '/h/.claude/skills/same/SKILL.md',
      '/other/.claude/skills/p/SKILL.md',
      '/repo/sub/.claude/skills/n/SKILL.md',
      '/etc/codex/skills/a/SKILL.md',
    ]);
    expect(snapshot.items[0]?.description).toHaveLength(300);
  });

  it('everything is new on the first scan', () => {
    const records = buildRecords([candidate('codex', 'agent-skill', 'user', 'x', '/x/SKILL.md')]);
    const { removed, snapshot } = analyzeChanges(records, null, [], 1);
    expect(records[0]?.entry.change).toBe('new');
    expect(removed).toEqual([]);
    expect(snapshot.items).toHaveLength(1);
  });

  it('caps the snapshot at MAX_SKILLS_ENTRIES', () => {
    const previous = {
      version: 1 as const,
      indexedAt: 1,
      items: Array.from({ length: 2100 }, (_, index) => item('codex', 'agent-skill', 'project', `/elsewhere/${index}/SKILL.md`, 'f')),
    };
    expect(analyzeChanges([], previous, [], 2).snapshot.items).toHaveLength(2000);
  });
});
