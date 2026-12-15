import { COMMAND_AVAILABILITIES, DOC_STATUSES } from '@termhub/shared/commands';
import { describe, expect, it } from 'vitest';

import { MESSAGES } from './i18n/messages';
import { PALETTE_ACTIONS } from './palette-action-list';
import { verificationOf } from './palette-contract';
import { listingOf, resolved, skillOf, skillsReady } from './palette-test-utils';
import {
  buildAgentCommandItems,
  buildNewPaletteItems,
  buildSettingsItems,
  buildSkillItems,
  skillEntriesOf,
  verificationReason,
} from './palette-sources';
import { skillKeyOf } from './skills-filter';
import { SETTINGS_SECTION_IDS } from './settings-sections';

const en = MESSAGES.en;
const fr = MESSAGES.fr;

const claude = listingOf('claude-code', [
  resolved({ id: 'cc.opt.add-dir', name: '--add-dir', syntax: '--add-dir <path>' }),
  resolved({ id: 'cc.slash.compact', name: '/compact', kind: 'slash-command', syntax: '/compact [instructions]', aliases: ['/summarize'] }),
  resolved({ id: 'cc.skill.batch', name: '/batch', kind: 'skill', syntax: '/batch <instruction>' }),
]);
const codex = listingOf('codex', [
  resolved({ id: 'cx.opt.add-dir', name: '--add-dir', agent: 'codex', syntax: '--add-dir <path>' }),
]);

describe('agent command items', () => {
  const items = buildAgentCommandItems({ 'claude-code': claude, codex }, [], 'en', en);

  it('ids are the catalog ids; two agents never collide; syntax is kept verbatim', () => {
    expect(items.map((i) => i.id)).toEqual(['cc.opt.add-dir', 'cc.slash.compact', 'cc.skill.batch', 'cx.opt.add-dir']);
    expect(items.find((i) => i.id === 'cc.opt.add-dir')!.syntax).toBe('--add-dir <path>');
    expect(items.find((i) => i.id === 'cc.slash.compact')!.aliases).toEqual(['/summarize']);
    expect(items.find((i) => i.id === 'cc.slash.compact')!.commandKind).toBe('slash-command');
  });

  it('category and source labels data; in-session flag', () => {
    const compact = items.find((i) => i.id === 'cc.slash.compact')!;
    expect(compact.category).toBe('Claude Code command');
    expect(items.find((i) => i.id === 'cx.opt.add-dir')!.category).toBe('Codex option');
    expect(compact.inSession).toBe(true);
    expect(items[0]!.inSession).toBe(false);
    expect(compact.source).toBe('official-docs');
    expect(buildAgentCommandItems({ codex }, [], 'fr', fr)[0]!.category).toBe('Option Codex');
  });

  it('uses the summary in the language of the interface', () => {
    expect(items[0]!.detail).toBe('English summary');
    expect(buildAgentCommandItems({ codex }, [], 'fr', fr)[0]!.detail).toBe('Résumé français');
  });

  it('does not index a missing listing', () => {
    expect(buildAgentCommandItems({ 'claude-code': null }, [], 'en', en)).toEqual([]);
  });

  it('verification / source / reason for each availability', () => {
    const cases: [Parameters<typeof resolved>[0], string, string][] = [
      [{ id: 'a', name: 'a', availability: 'documented-detected' }, 'verified', 'official-docs'],
      [{ id: 'b', name: 'b', availability: 'documented-not-detected' }, 'verified', 'official-docs'],
      [{ id: 'c', name: 'c', availability: 'detected-undocumented', docStatus: 'not-documented' }, 'unverified', 'local-help'],
      [{ id: 'd', name: 'd', availability: 'documented', docStatus: 'unknown' }, 'unverified', 'local-help'],
      [{ id: 'e', name: 'e', availability: 'version-unconfirmed' }, 'version-unconfirmed', 'official-docs'],
      [{ id: 'f', name: 'f', availability: 'requires-newer', minVersion: '3.0.0' }, 'requires-newer', 'official-docs'],
      [{ id: 'g', name: 'g', availability: 'removed', docStatus: 'removed', removedIn: '2.0.0' }, 'removed', 'official-docs'],
      [{ id: 'h', name: 'h', availability: 'agent-unavailable' }, 'verified', 'official-docs'],
    ];
    const built = buildAgentCommandItems({ 'claude-code': listingOf('claude-code', cases.map(([c]) => resolved(c))) }, [], 'en', en);
    cases.forEach(([, verification, source], i) => {
      expect(built[i]!.verification, cases[i]![0].id).toBe(verification);
      expect(built[i]!.source).toBe(source);
      expect(built[i]!.reason.length).toBeGreaterThan(0);
    });
    const reasons = new Set(built.map((b) => b.reason));
    // removed, unverified, version-unconfirmed, requires-newer never share a reason.
    const byVerification = (v: string) => built.find((b) => b.verification === v)!.reason;
    expect(new Set(['removed', 'unverified', 'version-unconfirmed', 'requires-newer'].map(byVerification)).size).toBe(4);
    expect(reasons.size).toBeGreaterThan(4);
    expect(built[7]!.reason).toContain(en.commands.availabilityExplanations['agent-unavailable']);
  });

  it('every availability x docStatus gives a non-empty reason in both languages', () => {
    for (const availability of COMMAND_AVAILABILITIES) {
      for (const docStatus of DOC_STATUSES) {
        const entry = resolved({ id: 'x', name: 'x', availability, docStatus });
        const v = verificationOf(entry);
        expect(verificationReason(entry, v, en.commands)).not.toBe('');
        expect(verificationReason(entry, v, fr.commands)).not.toBe('');
      }
    }
  });
});

describe('skill and settings items', () => {
  const local = skillOf({ id: 'k0', name: 'deploy', description: 'Ship it' });
  const projectSkill = skillOf({ id: 'k1', name: 'review', scope: 'project', path: '/repo/.claude/skills/review/SKILL.md' });

  it('skill id is skillKeyOf, source local file', () => {
    const items = buildSkillItems([local, projectSkill], {}, en);
    expect(items.map((i) => i.id)).toEqual([skillKeyOf(local), skillKeyOf(projectSkill)]);
    expect(items[0]!).toMatchObject({ kind: 'skill', source: 'local-file', verification: 'not-applicable', category: 'Skill', detail: 'Ship it' });
    expect(items[1]!.skillScope).toBe('project');
    expect(items[1]!.detail.length).toBeGreaterThan(0);
  });

  it('a local skill and a catalog skill of the same name stay two rows with a "Same name as" note on both', () => {
    const batchLocal = skillOf({ id: 'k2', name: 'batch' });
    const all = buildNewPaletteItems({ listings: { 'claude-code': claude }, skills: [batchLocal], language: 'en', m: en });
    const rows = all.filter((i) => i.name === 'batch' || i.name === '/batch');
    expect(rows).toHaveLength(2);
    const [catalog, localRow] = [rows.find((r) => r.kind === 'agent-command')!, rows.find((r) => r.kind === 'skill')!];
    expect(catalog.sameNameNote).toMatch(/^Same name as/);
    expect(localRow.sameNameNote).toMatch(/^Same name as/);
    expect(catalog.source).not.toBe(localRow.source);
    expect(catalog.category).not.toBe(localRow.category);
    expect(catalog.id).not.toBe(localRow.id);
    // No twin: no note.
    expect(buildSkillItems([local], { 'claude-code': claude }, en)[0]!.sameNameNote).toBeNull();
  });

  it('settings: the 7 sections', () => {
    const items = buildSettingsItems(en);
    expect(items.map((i) => i.id)).toEqual([...SETTINGS_SECTION_IDS]);
    expect(items).toHaveLength(7);
    expect(items[0]!).toMatchObject({ kind: 'settings-section', source: 'termhub', category: 'Settings', name: 'General' });
    expect(buildSettingsItems(fr)[0]!.category).toBe('Réglages');
  });

  it('skillEntriesOf reads the scope of the given project only', () => {
    const scopes = { A: { data: skillsReady('A', [local]) }, B: { data: skillsReady('B', [projectSkill]) }, global: { data: null } };
    expect(skillEntriesOf(scopes, 'B')).toEqual([projectSkill]);
    expect(skillEntriesOf(scopes, 'A')).toEqual([local]);
    expect(skillEntriesOf(scopes, null)).toEqual([]);
    expect(skillEntriesOf(scopes, 'C')).toEqual([]);
  });
});

describe('uniqueness across the whole index', () => {
  const skills = [skillOf({ id: 'k0', name: 'batch' }), skillOf({ id: 'k1', name: 'x', agent: 'codex', format: 'agent-skill', path: '/u/.agents/skills/x/SKILL.md' })];
  const items = buildNewPaletteItems({ listings: { 'claude-code': claude, codex }, skills, language: 'en', m: en });

  it('kind:id is unique', () => {
    const keys = items.map((i) => `${i.kind}:${i.id}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('no overlap with the 15 PALETTE_ACTIONS (those are existing action entries)', () => {
    expect(PALETTE_ACTIONS).toHaveLength(15);
    const actionIds = new Set<string>(PALETTE_ACTIONS.map((a) => a.id));
    expect(items.filter((i) => actionIds.has(i.id))).toEqual([]);
    expect(items.some((i) => (i.kind as string) === 'action')).toBe(false);
    expect(items.some((i) => i.id.startsWith('th.'))).toBe(false);
  });
});
