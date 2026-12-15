import type { CommandAgent, CommandsListing, ResolvedCommand, SkillEntry, SkillsReady } from '@termhub/shared';

/** Test fixtures shared by the Phase 5 palette tests (never imported by app code). */
export function resolved(over: Partial<ResolvedCommand> & Pick<ResolvedCommand, 'id' | 'name'>): ResolvedCommand {
  return {
    agent: 'claude-code',
    kind: 'cli-option',
    category: 'sessions',
    aliases: [],
    syntax: over.name,
    summary: { en: 'English summary', fr: 'Résumé français' },
    params: [],
    example: null,
    source: { url: 'https://code.claude.com/docs/en/cli-reference', section: 'CLI flags' },
    docStatus: 'documented',
    local: 'not-checked',
    localEvidence: null,
    versionCheck: 'no-constraint',
    availability: 'documented',
    minVersion: null,
    removedIn: null,
    maturity: null,
    maturitySource: null,
    conditions: [],
    effects: [],
    notes: [],
    related: [],
    ...over,
  };
}

export function listingOf(agent: CommandAgent, entries: ResolvedCommand[]): CommandsListing {
  return {
    agent,
    installation: { status: 'available', version: '2.1.345', path: '/x' },
    meta: { agent, verifiedOn: '2026-12-15', localVersionAtVerification: '2.1.345', docs: [] },
    help: { state: 'ok', options: 1, subcommands: 1 },
    versionDrift: false,
    entries,
    checkedAt: 1,
  };
}

export function skillOf(over: Partial<SkillEntry> & Pick<SkillEntry, 'id' | 'name'>): SkillEntry {
  return {
    agent: 'claude-code',
    format: 'claude-skill',
    scope: 'user',
    source: 'documented',
    compatibility: 'confirmed',
    nameOrigin: 'frontmatter',
    invocation: `/${over.name}`,
    description: null,
    path: `/home/u/.claude/skills/${over.name}/SKILL.md`,
    symlinkTarget: null,
    modifiedAt: 1,
    size: 10,
    fingerprint: `fp-${over.name}`,
    fields: ['name'],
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

export function skillsReady(projectId: string | null, entries: SkillEntry[], scanId = '22222222-2222-4222-8222-222222222222'): SkillsReady {
  return {
    state: 'ready',
    projectId,
    scanId,
    checkedAt: 1,
    indexedBefore: null,
    entries,
    removed: [],
    locations: [],
    notIndexed: [],
  } as unknown as SkillsReady;
}
