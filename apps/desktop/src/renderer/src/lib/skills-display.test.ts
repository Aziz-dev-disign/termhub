import type { SkillEntry } from '@termhub/shared';
import {
  SKILL_AGENTS,
  SKILL_CHANGES,
  SKILL_FORMATS,
  SKILL_LOCATION_STATES,
  SKILL_NOT_INDEXED,
  SKILL_SCOPES,
  SKILL_SOURCE_STATUSES,
  SKILL_STATES,
  SKILL_WARNING_CODES,
} from '@termhub/shared/skills';
import { describe, expect, it } from 'vitest';

import { MESSAGES } from './i18n/messages';
import {
  isInformationalWarning,
  lineCount,
  relatedSkills,
  renderableBody,
  scopeKeyOf,
  skillBadges,
  sourceText,
  supportingTotal,
} from './skills-display';
import { skillKeyOf } from './skills-filter';

function entry(over: Partial<SkillEntry> & Pick<SkillEntry, 'id' | 'name'>): SkillEntry {
  return {
    agent: 'claude-code',
    format: 'claude-skill',
    scope: 'user',
    source: 'documented',
    compatibility: 'confirmed',
    nameOrigin: 'frontmatter',
    invocation: null,
    description: null,
    path: `/u/${over.name}/SKILL.md`,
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

describe('badges', () => {
  it('a plain documented skill has none', () => {
    expect(skillBadges(entry({ id: 'k0', name: 'a' }))).toEqual([]);
  });

  it('no "new" badge on the first indexing (nothing to compare with); "modified" is kept', () => {
    expect(skillBadges(entry({ id: 'k0', name: 'a', change: 'new' }), true)).toEqual([]);
    expect(skillBadges(entry({ id: 'k0', name: 'a', change: 'new' }), false)).toEqual([{ id: 'new', tone: 'success' }]);
    expect(skillBadges(entry({ id: 'k0', name: 'a', change: 'modified' }), true)).toEqual([{ id: 'modified', tone: 'primary' }]);
  });

  it('lists state, change, legacy, source and duplicate badges in order', () => {
    const e = entry({
      id: 'k0',
      name: 'a',
      state: 'malformed',
      change: 'modified',
      format: 'claude-command',
      source: 'inferred',
      duplicateOf: ['k1'],
      warnings: [{ code: 'yaml-invalid' }, { code: 'unknown-fields', detail: 'foo' }],
    });
    expect(skillBadges(e)).toEqual([
      { id: 'state', tone: 'destructive' },
      { id: 'modified', tone: 'primary' },
      { id: 'legacy-command', tone: 'neutral' },
      { id: 'inferred', tone: 'neutral' },
      { id: 'duplicate', tone: 'warning' },
      { id: 'warnings', tone: 'warning', count: 2 },
    ]);
  });

  it('shadowed wins over duplicate; experimental for detected-locally; informational-only warnings are neutral', () => {
    const e = entry({ id: 'k0', name: 'a', change: 'new', source: 'detected-locally', shadowedBy: 'k1', duplicateOf: ['k1'], warnings: [{ code: 'experimental-location' }] });
    expect(skillBadges(e).map((b) => b.id)).toEqual(['new', 'experimental', 'shadowed', 'warnings']);
    expect(skillBadges(e).find((b) => b.id === 'warnings')?.tone).toBe('neutral');
  });

  it('informational warnings', () => {
    expect(isInformationalWarning('unknown-fields')).toBe(true);
    expect(isInformationalWarning('experimental-location')).toBe(true);
    expect(isInformationalWarning('inferred-location')).toBe(true);
    expect(isInformationalWarning('yaml-invalid')).toBe(false);
  });
});

describe('related skills', () => {
  it('resolves shadowed-by, duplicates and identical copies by scan-local id, once each, skipping unknown ids', () => {
    const winner = entry({ id: 'k1', name: 'x', scope: 'enterprise', path: '/e/x/SKILL.md' });
    const copy = entry({ id: 'k2', name: 'x', agent: 'codex', format: 'agent-skill', path: '/c/x/SKILL.md' });
    const self = entry({ id: 'k0', name: 'x', shadowedBy: 'k1', duplicateOf: ['k1', 'k9'], identicalTo: ['k2', 'k0'] });
    const related = relatedSkills(self, [self, winner, copy]);
    expect(related.map((r) => [r.kind, r.entry.id])).toEqual([
      ['shadowed-by', 'k1'],
      ['identical', 'k2'],
    ]);
    expect(related[0]?.key).toBe(skillKeyOf(winner));
  });
});

describe('content helpers', () => {
  it('source text puts the frontmatter back between fences', () => {
    expect(sourceText({ frontmatter: 'name: a', body: '# A\n' })).toBe('---\nname: a\n---\n# A\n');
    expect(sourceText({ frontmatter: null, body: 'plain' })).toBe('plain');
  });

  it('the rendered body is capped at a line boundary', () => {
    expect(renderableBody('short', 100)).toEqual({ text: 'short', capped: false });
    const long = 'line one\nline two\nline three';
    expect(renderableBody(long, 12)).toEqual({ text: 'line one', capped: true });
    expect(renderableBody('x'.repeat(50), 10)).toEqual({ text: 'x'.repeat(10), capped: true });
  });

  it('line count, supporting total, scope key', () => {
    expect(lineCount('')).toBe(0);
    expect(lineCount('a')).toBe(1);
    expect(lineCount('a\nb\n')).toBe(2);
    expect(supportingTotal({ scripts: 1, references: 2, assets: 3, other: 4, truncated: true })).toBe(10);
    expect(scopeKeyOf(null)).toBe('global');
    expect(scopeKeyOf('p')).toBe('p');
  });
});

describe('skills texts (en + fr)', () => {
  it('every contract value has a label (and an explanation where one is shown)', () => {
    for (const lang of ['en', 'fr'] as const) {
      const m = MESSAGES[lang].skills;
      for (const code of SKILL_WARNING_CODES) {
        expect(m.warnings[code], `${lang} warning ${code}`).toBeTruthy();
        expect(m.warningExplanations[code], `${lang} explanation ${code}`).toBeTruthy();
      }
      for (const kind of SKILL_NOT_INDEXED) {
        expect(m.notIndexed[kind], `${lang} ${kind}`).toBeTruthy();
        expect(m.notIndexedExplanations[kind], `${lang} ${kind}`).toBeTruthy();
      }
      for (const source of SKILL_SOURCE_STATUSES) {
        expect(m.sources[source]).toBeTruthy();
        expect(m.sourceExplanations[source]).toBeTruthy();
      }
      for (const agent of SKILL_AGENTS) expect(m.agents[agent]).toBeTruthy();
      for (const format of SKILL_FORMATS) expect(m.formats[format]).toBeTruthy();
      for (const scope of SKILL_SCOPES) expect(m.scopes[scope]).toBeTruthy();
      for (const state of SKILL_STATES) expect(m.states[state]).toBeTruthy();
      for (const state of SKILL_LOCATION_STATES) expect(m.locationStates[state]).toBeTruthy();
      for (const change of SKILL_CHANGES) if (change !== 'unchanged') expect(m.changes[change]).toBeTruthy();
      expect(m.compatibilityExplanations.confirmed('Codex')).toContain('Codex');
      expect(m.compatibilityExplanations.unknown('Codex')).toContain('Codex');
    }
  });
});
