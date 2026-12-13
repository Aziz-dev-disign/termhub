import type { RemovedSkill, SkillEntry } from '@termhub/shared';
import { describe, expect, it } from 'vitest';

import {
  NO_FILTER,
  buildSkillRows,
  countSkills,
  filterRemoved,
  filterSkills,
  findSkill,
  isDuplicate,
  isFiltering,
  moveSkillSelection,
  skillKeyOf,
  skillKeyboardOrder,
  skillRowIndexOf,
  stateClassOf,
  type SkillsFilter,
} from './skills-filter';

function entry(over: Partial<SkillEntry> & Pick<SkillEntry, 'id' | 'name'>): SkillEntry {
  return {
    agent: 'claude-code',
    format: 'claude-skill',
    scope: 'user',
    source: 'documented',
    compatibility: 'confirmed',
    nameOrigin: 'frontmatter',
    invocation: `/${over.name}`,
    description: null,
    path: `/u/.claude/skills/${over.name}/SKILL.md`,
    symlinkTarget: null,
    modifiedAt: 1,
    size: 1,
    fingerprint: 'fp',
    fields: [],
    supportingFiles: { scripts: 0, references: 0, assets: 0, other: 0, truncated: false },
    duplicateOf: [],
    shadowedBy: null,
    identicalTo: [],
    change: 'unchanged',
    state: 'ok',
    warnings: [],
    ...over,
  };
}

const deploy = entry({ id: 'k0', name: 'deploy', description: 'Ship the app to production', change: 'new' });
const review = entry({ id: 'k1', name: 'review', scope: 'project', path: '/repo/.claude/skills/review/SKILL.md', warnings: [{ code: 'description-missing' }] });
const cmd = entry({ id: 'k2', name: 'deploy', format: 'claude-command', scope: 'project', path: '/repo/.claude/commands/deploy.md', shadowedBy: 'k0', change: 'modified' });
const codexA = entry({ id: 'k3', name: 'lint', agent: 'codex', format: 'agent-skill', scope: 'user', path: '/u/.agents/skills/lint/SKILL.md', duplicateOf: ['k4'] });
const codexB = entry({ id: 'k4', name: 'lint', agent: 'codex', format: 'agent-skill', scope: 'system', source: 'detected-locally', path: '/u/.codex/skills/.system/lint/SKILL.md', duplicateOf: ['k3'], state: 'malformed' });
const ALL = [deploy, review, cmd, codexA, codexB];
const REMOVED: RemovedSkill[] = [{ agent: 'claude-code', format: 'claude-skill', scope: 'user', name: 'old-thing', path: '/u/.claude/skills/old-thing/SKILL.md' }];

function filter(over: Partial<SkillsFilter> = {}): SkillsFilter {
  return { ...NO_FILTER, ...over };
}

describe('skill keys', () => {
  it('agent|format|path, stable across scans', () => {
    expect(skillKeyOf(deploy)).toBe('claude-code|claude-skill|/u/.claude/skills/deploy/SKILL.md');
    expect(skillKeyOf(entry({ ...deploy, id: 'k99', fingerprint: 'x' }))).toBe(skillKeyOf(deploy));
    expect(skillKeyOf(cmd)).not.toBe(skillKeyOf(deploy));
    expect(findSkill(ALL, skillKeyOf(codexB))).toBe(codexB);
    expect(findSkill(ALL, null)).toBeNull();
    expect(findSkill(ALL, 'codex|agent-skill|/nope')).toBeNull();
  });
});

describe('classification', () => {
  it('state class: error when not ok, warning with warnings, else ok', () => {
    expect(stateClassOf(deploy)).toBe('ok');
    expect(stateClassOf(review)).toBe('warning');
    expect(stateClassOf(codexB)).toBe('error');
  });

  it('duplicates: same name or shadowed', () => {
    expect(isDuplicate(deploy)).toBe(false);
    expect(isDuplicate(cmd)).toBe(true);
    expect(isDuplicate(codexA)).toBe(true);
  });
});

describe('filters and search', () => {
  it('token search over name, invocation, description and path (all tokens, any order, case-insensitive)', () => {
    expect(filterSkills(ALL, filter({ query: 'PRODUCTION ship' }))).toEqual([deploy]);
    expect(filterSkills(ALL, filter({ query: 'commands' }))).toEqual([cmd]);
    expect(filterSkills(ALL, filter({ query: '.system lint' }))).toEqual([codexB]);
    expect(filterSkills(ALL, filter({ query: '   ' }))).toHaveLength(ALL.length);
    expect(filterSkills(ALL, filter({ query: 'nothing-matches' }))).toEqual([]);
  });

  it('combines the dimensions (AND between dimensions, OR inside one)', () => {
    expect(filterSkills(ALL, filter({ agents: new Set(['codex']) }))).toEqual([codexA, codexB]);
    expect(filterSkills(ALL, filter({ scopes: new Set(['project']) }))).toEqual([review, cmd]);
    expect(filterSkills(ALL, filter({ states: new Set(['warning', 'error']) }))).toEqual([review, codexB]);
    expect(filterSkills(ALL, filter({ changes: new Set(['new', 'modified']) }))).toEqual([deploy, cmd]);
    expect(filterSkills(ALL, filter({ duplicates: true, agents: new Set(['claude-code']) }))).toEqual([cmd]);
    expect(filterSkills(ALL, filter({ changes: new Set(['removed']) }))).toEqual([]);
  });

  it('removed section: search, agent and scope apply; state / duplicates hide it; a change filter needs `removed`', () => {
    expect(filterRemoved(REMOVED, filter())).toEqual(REMOVED);
    expect(filterRemoved(REMOVED, filter({ query: 'old' }))).toEqual(REMOVED);
    expect(filterRemoved(REMOVED, filter({ query: 'deploy' }))).toEqual([]);
    expect(filterRemoved(REMOVED, filter({ agents: new Set(['codex']) }))).toEqual([]);
    expect(filterRemoved(REMOVED, filter({ changes: new Set(['new']) }))).toEqual([]);
    expect(filterRemoved(REMOVED, filter({ changes: new Set(['removed']) }))).toEqual(REMOVED);
    expect(filterRemoved(REMOVED, filter({ states: new Set(['ok']) }))).toEqual([]);
    expect(filterRemoved(REMOVED, filter({ duplicates: true }))).toEqual([]);
  });

  it('faceted counts: each chip counts with the search and the OTHER dimensions', () => {
    const none = countSkills(ALL, REMOVED, filter());
    expect(none.agents).toEqual({ 'claude-code': 3, codex: 2 });
    expect(none.scopes).toMatchObject({ user: 2, project: 2, system: 1, enterprise: 0 });
    expect(none.states).toEqual({ ok: 3, warning: 1, error: 1 });
    expect(none.changes).toEqual({ new: 1, modified: 1, removed: 1 });
    expect(none.duplicates).toBe(3);

    const codexOnly = countSkills(ALL, REMOVED, filter({ agents: new Set(['codex']) }));
    // The agent chips ignore the agent filter itself.
    expect(codexOnly.agents).toEqual({ 'claude-code': 3, codex: 2 });
    expect(codexOnly.states).toEqual({ ok: 1, warning: 0, error: 1 });
    expect(codexOnly.duplicates).toBe(2);
    expect(codexOnly.changes.removed).toBe(0);

    const searched = countSkills(ALL, REMOVED, filter({ query: 'deploy' }));
    expect(searched.agents).toEqual({ 'claude-code': 2, codex: 0 });
    expect(searched.changes).toEqual({ new: 1, modified: 1, removed: 0 });
  });

  it('isFiltering', () => {
    expect(isFiltering(filter())).toBe(false);
    expect(isFiltering(filter({ query: ' x ' }))).toBe(true);
    expect(isFiltering(filter({ duplicates: true }))).toBe(true);
    expect(isFiltering(filter({ changes: new Set(['removed']) }))).toBe(true);
  });
});

describe('grouping and keyboard', () => {
  it('groups by agent then scope (documented order), by name inside, with counts', () => {
    const rows = buildSkillRows(ALL);
    expect(rows.map((r) => (r.type === 'entry' ? `  ${r.entry.id}` : r.type === 'agent' ? `${r.agent}:${r.count}` : ` ${r.scope}:${r.count}`))).toEqual([
      'claude-code:3',
      ' user:1',
      '  k0',
      ' project:2',
      '  k2',
      '  k1',
      'codex:2',
      ' user:1',
      '  k3',
      ' system:1',
      '  k4',
    ]);
  });

  it('keyboard order follows the display; moves stop at the ends', () => {
    const rows = buildSkillRows(ALL);
    const order = skillKeyboardOrder(rows);
    expect(order.map((e) => e.id)).toEqual(['k0', 'k2', 'k1', 'k3', 'k4']);
    expect(moveSkillSelection(order, null, 1)?.id).toBe('k0');
    expect(moveSkillSelection(order, null, -1)?.id).toBe('k4');
    expect(moveSkillSelection(order, skillKeyOf(cmd), 1)?.id).toBe('k1');
    expect(moveSkillSelection(order, skillKeyOf(deploy), -1)?.id).toBe('k0');
    expect(moveSkillSelection(order, skillKeyOf(codexB), 1)?.id).toBe('k4');
    expect(moveSkillSelection(order, skillKeyOf(review), 'first')?.id).toBe('k0');
    expect(moveSkillSelection(order, skillKeyOf(review), 'last')?.id).toBe('k4');
    expect(moveSkillSelection([], null, 1)).toBeNull();
    expect(skillRowIndexOf(rows, skillKeyOf(codexA))).toBe(8);
    expect(skillRowIndexOf(rows, null)).toBe(-1);
  });
});
