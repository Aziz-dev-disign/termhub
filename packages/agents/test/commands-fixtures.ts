import type { AgentCatalog, CatalogEntry, CommandAgent, CommandsInstallation } from '@termhub/shared/commands';

/** Small synthetic catalogs for the command-engine tests (valid against schema.ts). */
export function entry(overrides: Partial<CatalogEntry> & Pick<CatalogEntry, 'id' | 'kind' | 'name'>): CatalogEntry {
  const agent: CommandAgent = overrides.id.startsWith('cx.') ? 'codex' : 'claude-code';
  return {
    agent,
    category: 'other',
    aliases: [],
    syntax: overrides.name,
    summary: { en: 'Summary.', fr: 'Résumé.' },
    params: [],
    example: null,
    source: { url: 'https://code.claude.com/docs/en/cli-reference', section: 'CLI flags' },
    docStatus: 'documented',
    minVersion: null,
    removedIn: null,
    maturity: null,
    conditions: [],
    effects: [],
    notes: [],
    helpMatch: null,
    related: [],
    ...overrides,
  };
}

export function catalog(entries: CatalogEntry[], agent: CommandAgent = 'claude-code', localVersion: string | null = '2.1.345'): AgentCatalog {
  return {
    meta: {
      agent,
      verifiedOn: '2026-12-15',
      localVersionAtVerification: localVersion,
      docs: [
        {
          url: 'https://code.claude.com/docs/en/cli-reference',
          title: 'CLI reference',
          verifiedOn: '2026-12-15',
          docVersion: null,
          sha256: 'a'.repeat(64),
          gaps: [],
        },
      ],
    },
    entries,
  };
}

export function installation(overrides: Partial<CommandsInstallation> = {}): CommandsInstallation {
  return { status: 'available', version: '2.1.345', path: '/usr/local/bin/claude', ...overrides };
}
