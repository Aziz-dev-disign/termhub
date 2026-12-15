import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { HelpSurface, ResolvedCommand } from '@termhub/shared/commands';
import { parseHelp, resolveCatalog } from '../src/commands';
import { catalog, entry, installation } from './commands-fixtures';

const HELP: HelpSurface = parseHelp(`Options:
  --add-dir <directories...>  More directories
  -r, --resume [value]        Resume a conversation
  --bg, --background          Start in the background

Commands:
  mcp                         Configure MCP servers
  plugin|plugins              Manage plugins
  cloud                       [experimental] Cloud tasks
`);

const ADD_DIR = entry({ id: 'cc.opt.add-dir', kind: 'cli-option', name: '--add-dir', helpMatch: { option: '--add-dir' } });
const RESUME = entry({ id: 'cc.opt.resume', kind: 'cli-option', name: '--resume', aliases: ['-r'], helpMatch: { option: '-r' } });
const BACKGROUND = entry({ id: 'cc.opt.bg', kind: 'cli-option', name: '--bg', helpMatch: { option: '--bg' } });
const MCP = entry({ id: 'cc.cmd.mcp', kind: 'cli-command', name: 'claude mcp', helpMatch: { subcommand: 'mcp' } });
const PLUGINS = entry({ id: 'cc.cmd.plugin', kind: 'cli-command', name: 'claude plugin', aliases: ['plugins'], helpMatch: { subcommand: 'plugins' } });
const CLOUD = entry({ id: 'cc.cmd.cloud', kind: 'cli-command', name: 'claude cloud', helpMatch: { subcommand: 'cloud' } });
const COMPACT = entry({ id: 'cc.slash.compact', kind: 'slash-command', name: '/compact' });
const ABSENT = entry({ id: 'cc.opt.hidden-flag', kind: 'cli-option', name: '--hidden-flag', helpMatch: { option: '--hidden-flag' } });
const ALL = [ADD_DIR, RESUME, BACKGROUND, MCP, PLUGINS, CLOUD];

const byId = (entries: ResolvedCommand[], id: string): ResolvedCommand => {
  const found = entries.find((e) => e.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
};

describe('resolveCatalog: availability rules (first match wins)', () => {
  it('rule 1 — removed by docStatus or by version', () => {
    const removedDoc = entry({ id: 'cc.opt.old', kind: 'cli-option', name: '--old', docStatus: 'removed', removedIn: '2.1.111', helpMatch: { option: '--add-dir' } });
    const { entries } = resolveCatalog({ catalog: catalog([removedDoc]), installation: installation({ version: '2.0.0' }), help: HELP });
    // Removed in the docs even if the installed (older) version still shows it.
    expect(entries[0]).toMatchObject({ availability: 'removed', local: 'detected-locally', versionCheck: 'satisfied' });
    const atVersion = resolveCatalog({ catalog: catalog([removedDoc]), installation: installation({ version: '2.1.111' }), help: HELP });
    expect(atVersion.entries[0]).toMatchObject({ versionCheck: 'removed', availability: 'removed' });
    // A bare "Removed." row (no removedIn): removed; versionCheck follows minVersion only.
    const bare = entry({ id: 'cc.slash.gone', kind: 'slash-command', name: '/gone', docStatus: 'removed' });
    const bareMin = entry({ id: 'cc.slash.gone2', kind: 'slash-command', name: '/gone2', docStatus: 'removed', minVersion: '3.0.0' });
    const bareResult = resolveCatalog({ catalog: catalog([bare, bareMin]), installation: installation(), help: HELP }).entries;
    expect(bareResult[0]).toMatchObject({ availability: 'removed', versionCheck: 'no-constraint', removedIn: null });
    expect(bareResult[1]).toMatchObject({ availability: 'removed', versionCheck: 'too-old' });
    // removedIn wins even when the agent is missing.
    const missing = resolveCatalog({ catalog: catalog([removedDoc]), installation: installation({ status: 'missing', version: null }), help: HELP });
    expect(missing.entries[0]).toMatchObject({ availability: 'removed', local: 'agent-not-installed', versionCheck: 'version-unknown' });
  });

  it('rule 2 — agent not installed → agent-unavailable for every entry, no local-only entries', () => {
    for (const status of ['missing', 'unsupported', 'error'] as const) {
      const { entries } = resolveCatalog({
        catalog: catalog([ADD_DIR, COMPACT]),
        installation: installation({ status, version: null, path: null }),
        help: HELP,
      });
      expect(entries).toHaveLength(2);
      for (const e of entries) {
        expect(e).toMatchObject({ local: 'agent-not-installed', availability: 'agent-unavailable', localEvidence: null });
      }
    }
  });

  it('rule 3 — help-only items → detected-undocumented', () => {
    const { entries } = resolveCatalog({ catalog: catalog([]), installation: installation(), help: HELP });
    expect(entries.every((e) => e.availability === 'detected-undocumented' && e.docStatus === 'not-documented')).toBe(true);
  });

  it('rule 4 — too old and not detected → requires-newer; too old but detected → documented-detected', () => {
    const newer = entry({ ...ABSENT, minVersion: '2.2.0' });
    const detected = entry({ ...ADD_DIR, minVersion: '2.2.0' });
    const { entries } = resolveCatalog({ catalog: catalog([newer, detected]), installation: installation(), help: HELP });
    expect(byId(entries, newer.id)).toMatchObject({ versionCheck: 'too-old', local: 'not-detected-locally', availability: 'requires-newer' });
    expect(byId(entries, detected.id)).toMatchObject({ versionCheck: 'too-old', local: 'detected-locally', availability: 'documented-detected' });
    const slash = entry({ ...COMPACT, minVersion: '3.0.0' });
    expect(resolveCatalog({ catalog: catalog([slash]), installation: installation(), help: HELP }).entries[0]).toMatchObject({
      local: 'not-checked',
      availability: 'requires-newer',
    });
  });

  it('rule 5 — detected locally → documented-detected (documented or unknown docStatus), with evidence', () => {
    const unknown = entry({ id: 'cx.opt.add-dir', kind: 'cli-option', name: '--add-dir', docStatus: 'unknown', helpMatch: { option: '--add-dir' } });
    const doc = resolveCatalog({ catalog: catalog([ADD_DIR]), installation: installation(), help: HELP }).entries[0];
    expect(doc).toMatchObject({
      local: 'detected-locally',
      availability: 'documented-detected',
      versionCheck: 'no-constraint',
      localEvidence: { from: 'option', description: 'More directories', argument: '<directories...>', experimental: false },
    });
    const cx = resolveCatalog({ catalog: catalog([unknown], 'codex'), installation: installation(), help: HELP }).entries[0];
    expect(cx).toMatchObject({ docStatus: 'unknown', availability: 'documented-detected' });
  });

  it('rule 6 — constraints but unknown installed version → version-unconfirmed (unless detected)', () => {
    const constrained = entry({ ...ABSENT, minVersion: '2.0.0' });
    const constrainedDetected = entry({ ...ADD_DIR, minVersion: '2.0.0' });
    for (const version of [null, 'dev-build']) {
      const { entries } = resolveCatalog({
        catalog: catalog([constrained, constrainedDetected, COMPACT]),
        installation: installation({ version }),
        help: HELP,
      });
      expect(byId(entries, constrained.id)).toMatchObject({ versionCheck: 'version-unknown', availability: 'version-unconfirmed' });
      expect(byId(entries, constrainedDetected.id)).toMatchObject({ versionCheck: 'version-unknown', availability: 'documented-detected' });
      expect(byId(entries, COMPACT.id)).toMatchObject({ versionCheck: 'no-constraint', availability: 'documented' });
    }
  });

  it('rule 7 (critical) — a documented option absent from the parsed help is documented-not-detected, never unavailable', () => {
    const { entries } = resolveCatalog({ catalog: catalog([ABSENT]), installation: installation(), help: HELP });
    expect(entries[0]).toMatchObject({ local: 'not-detected-locally', availability: 'documented-not-detected', localEvidence: null });
  });

  it('rule 8 — not checkable (slash command, helpMatch null) → documented', () => {
    const noMatch = entry({ id: 'cc.cmd.mcp-add', kind: 'cli-command', name: 'claude mcp add' });
    const { entries } = resolveCatalog({ catalog: catalog([COMPACT, noMatch]), installation: installation(), help: HELP });
    for (const e of entries.slice(0, 2)) expect(e).toMatchObject({ local: 'not-checked', availability: 'documented' });
  });
});

describe('resolveCatalog: local dimension', () => {
  it('unavailable or unparsed help → not-checked', () => {
    for (const help of [parseHelp(null), parseHelp('just prose')]) {
      const { entries } = resolveCatalog({ catalog: catalog([ADD_DIR, ABSENT]), installation: installation(), help });
      expect(entries).toHaveLength(2);
      for (const e of entries) expect(e).toMatchObject({ local: 'not-checked', availability: 'documented' });
    }
  });

  it('truncated help: found → detected, not found → not-checked (a partial list proves nothing)', () => {
    const truncated: HelpSurface = { ...HELP, state: 'truncated' };
    const { entries } = resolveCatalog({ catalog: catalog([ADD_DIR, ABSENT]), installation: installation(), help: truncated });
    expect(byId(entries, ADD_DIR.id)).toMatchObject({ local: 'detected-locally', availability: 'documented-detected' });
    expect(byId(entries, ABSENT.id)).toMatchObject({ local: 'not-checked', availability: 'documented' });
  });

  it('matches long or short options and subcommand names or aliases', () => {
    const { entries } = resolveCatalog({ catalog: catalog(ALL), installation: installation(), help: HELP });
    expect(byId(entries, RESUME.id).local).toBe('detected-locally'); // helpMatch '-r'
    expect(byId(entries, BACKGROUND.id).local).toBe('detected-locally'); // '--bg' is the alternative spelling
    expect(byId(entries, PLUGINS.id)).toMatchObject({ local: 'detected-locally', localEvidence: { from: 'subcommand', description: 'Manage plugins' } });
    expect(byId(entries, MCP.id).local).toBe('detected-locally');
  });

  it('maturity: docs first, else the help marker', () => {
    const beta = entry({ ...CLOUD, maturity: 'beta' });
    const fromHelp = resolveCatalog({ catalog: catalog([CLOUD]), installation: installation(), help: HELP }).entries[0];
    expect(fromHelp).toMatchObject({ maturity: 'experimental', maturitySource: 'local-help', localEvidence: { experimental: true } });
    const fromDocs = resolveCatalog({ catalog: catalog([beta]), installation: installation(), help: HELP }).entries[0];
    expect(fromDocs).toMatchObject({ maturity: 'beta', maturitySource: 'docs' });
    expect(resolveCatalog({ catalog: catalog([ADD_DIR]), installation: installation(), help: HELP }).entries[0]).toMatchObject({
      maturity: null,
      maturitySource: null,
    });
  });
});

describe('resolveCatalog: version check', () => {
  it('satisfied / too-old / removed with alpha versions', () => {
    const min = entry({ ...ABSENT, minVersion: '0.174.0-alpha.17' });
    const removed = entry({ id: 'cc.opt.gone', kind: 'cli-option', name: '--gone', docStatus: 'removed', removedIn: '0.174.0' });
    const run = (version: string) =>
      resolveCatalog({ catalog: catalog([min, removed]), installation: installation({ version }), help: HELP }).entries.slice(0, 2);
    expect(run('0.174.0-alpha.17').map((e) => e.versionCheck)).toEqual(['satisfied', 'satisfied']);
    expect(run('0.174.0-alpha.16').map((e) => e.versionCheck)).toEqual(['too-old', 'satisfied']);
    expect(run('0.174.0-alpha.18').map((e) => e.versionCheck)).toEqual(['satisfied', 'satisfied']);
    expect(run('0.174.0').map((e) => e.versionCheck)).toEqual(['satisfied', 'removed']);
    expect(run('v0.175.1').map((e) => e.versionCheck)).toEqual(['satisfied', 'removed']);
  });

  it('versionDrift: unknown version, unknown reference or a different version', () => {
    const drift = (version: string | null, reference: string | null) =>
      resolveCatalog({ catalog: catalog([], 'claude-code', reference), installation: installation({ version }), help: HELP }).versionDrift;
    expect(drift('2.1.345', '2.1.345')).toBe(false);
    expect(drift('v2.1.345', '2.1.345')).toBe(false);
    expect(drift('2.1.346', '2.1.345')).toBe(true);
    expect(drift(null, '2.1.345')).toBe(true);
    expect(drift('2.1.345', null)).toBe(true);
    expect(drift('dev', '2.1.345')).toBe(true);
  });
});

describe('resolveCatalog: detected-undocumented entries', () => {
  it('help items no entry claims become local entries after the catalog, in help order', () => {
    const { entries } = resolveCatalog({ catalog: catalog([ADD_DIR, MCP]), installation: installation(), help: HELP });
    expect(entries.map((e) => e.id)).toEqual([
      'cc.opt.add-dir',
      'cc.cmd.mcp',
      'cc.local.opt.resume',
      'cc.local.opt.background',
      'cc.local.cmd.plugin',
      'cc.local.cmd.cloud',
    ]);
    expect(byId(entries, 'cc.local.opt.resume')).toEqual({
      id: 'cc.local.opt.resume',
      agent: 'claude-code',
      kind: 'cli-option',
      category: 'other',
      name: '--resume',
      aliases: ['-r'],
      syntax: '--resume [value]',
      summary: null,
      params: [],
      example: null,
      source: null,
      docStatus: 'not-documented',
      local: 'detected-locally',
      localEvidence: { from: 'option', description: 'Resume a conversation', argument: '[value]', experimental: false },
      versionCheck: 'no-constraint',
      availability: 'detected-undocumented',
      minVersion: null,
      removedIn: null,
      maturity: null,
      maturitySource: null,
      conditions: [],
      effects: [],
      notes: [],
      related: [],
    });
    expect(byId(entries, 'cc.local.cmd.plugin')).toMatchObject({ name: 'claude plugin', aliases: ['plugins'], syntax: 'claude plugin', kind: 'cli-command' });
    expect(byId(entries, 'cc.local.cmd.cloud')).toMatchObject({ maturity: 'experimental', maturitySource: 'local-help' });
  });

  it('claimed by name or alias even without helpMatch (option short alias, command alias)', () => {
    const resumeByAlias = entry({ id: 'cc.opt.r', kind: 'cli-option', name: '-r' });
    const bgByName = entry({ id: 'cc.opt.background', kind: 'cli-option', name: '--background' });
    const pluginsAlias = entry({ id: 'cc.cmd.plugins', kind: 'cli-command', name: 'claude plugins' });
    const cloudAlias = entry({ id: 'cc.cmd.cloud-x', kind: 'cli-command', name: 'claude cloudy', aliases: ['cloud'] });
    const { entries } = resolveCatalog({
      catalog: catalog([ADD_DIR, MCP, resumeByAlias, bgByName, pluginsAlias, cloudAlias]),
      installation: installation(),
      help: HELP,
    });
    expect(entries.filter((e) => e.docStatus === 'not-documented')).toEqual([]);
  });

  it('codex ids use cx. and the codex executable; slugs are deduplicated', () => {
    const help: HelpSurface = {
      state: 'ok',
      options: [
        { long: '--allowedTools', short: null, argument: null, description: 'a' },
        { long: '--allowedtools', short: null, argument: '<x>', description: 'b' },
      ],
      subcommands: [{ name: 'exec', aliases: ['e'], argument: '[PROMPT]', description: 'Run', experimental: false }],
    };
    const { entries } = resolveCatalog({ catalog: catalog([], 'codex'), installation: installation(), help });
    expect(entries.map((e) => [e.id, e.name, e.syntax])).toEqual([
      ['cx.local.opt.allowedtools', '--allowedTools', '--allowedTools'],
      ['cx.local.opt.allowedtools-2', '--allowedtools', '--allowedtools <x>'],
      ['cx.local.cmd.exec', 'codex exec', 'codex exec [PROMPT]'],
    ]);
    expect(entries[2]!.aliases).toEqual(['e']);
  });

  it('--help, --version and help are not special-cased: undocumented unless the catalog lists them', () => {
    const help = parseHelp('Options:\n  -h, --help  Help\n  -V, --version  Version\n\nCommands:\n  help  Print help');
    const none = resolveCatalog({ catalog: catalog([], 'codex'), installation: installation(), help }).entries;
    expect(none.map((e) => e.id)).toEqual(['cx.local.opt.help', 'cx.local.opt.version', 'cx.local.cmd.help']);
    const listed = entry({ id: 'cx.opt.help', kind: 'cli-option', name: '--help', aliases: ['-h'], helpMatch: { option: '--help' } });
    const some = resolveCatalog({ catalog: catalog([listed], 'codex'), installation: installation(), help }).entries;
    expect(some.map((e) => e.id)).toEqual(['cx.opt.help', 'cx.local.opt.version', 'cx.local.cmd.help']);
  });

  it('is deterministic and does not mutate or share the catalog', () => {
    const input = { catalog: catalog([ADD_DIR, PLUGINS]), installation: installation(), help: HELP };
    const snapshot = JSON.stringify(input);
    const a = resolveCatalog(input);
    const b = resolveCatalog(input);
    expect(a).toEqual(b);
    a.entries[0]!.aliases.push('-x');
    a.entries[0]!.summary!.en = 'changed';
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe('resolveCatalog: real fixtures', () => {
  it('Codex fixture with an empty catalog: every help item becomes detected-undocumented', () => {
    const help = parseHelp(readFileSync(new URL('./fixtures/commands/codex-help-0.174.0-alpha.17.txt', import.meta.url), 'utf8'));
    const { entries } = resolveCatalog({
      catalog: catalog([], 'codex', '0.174.0-alpha.17'),
      installation: installation({ version: '0.174.0-alpha.17' }),
      help,
    });
    expect(entries).toHaveLength(26 + 28);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    expect(byId(entries, 'cx.local.cmd.cloud')).toMatchObject({ maturity: 'experimental', name: 'codex cloud' });
  });
});

describe('resolveCatalog — undocumented command groups', () => {
  it('links a help-only group to its documented nested commands', async () => {
    const { readFileSync } = await import('node:fs');
    const pathMod = await import('node:path');
    const { CLAUDE_CODE_CATALOG } = await import('../src/commands/catalog/claude-code');
    const { parseHelp: parse } = await import('../src/commands/help-parse');
    const { resolveCatalog: resolve } = await import('../src/commands/resolve');
    const help = parse(readFileSync(pathMod.join(__dirname, 'fixtures/commands/claude-help-2.1.345.txt'), 'utf8'));
    const out = resolve({
      catalog: CLAUDE_CODE_CATALOG,
      installation: { status: 'available', version: '2.1.345', path: '/x/claude' },
      help,
    });
    const auth = out.entries.find((e) => e.name === 'claude auth');
    expect(auth?.docStatus).toBe('not-documented');
    expect(auth?.related).toEqual(expect.arrayContaining(['cc.cmd.auth-login', 'cc.cmd.auth-logout']));
    expect(auth?.notes).toHaveLength(1);
    const accept = out.entries.find((e) => e.name === 'claude accept-program');
    expect(accept?.related).toEqual([]);
    // The critical case on real data: a documented flag the help does not show is never "unavailable".
    const hidden = out.entries.filter((e) => e.kind === 'cli-option' && e.local === 'not-detected-locally');
    expect(hidden.length).toBeGreaterThan(0);
    for (const e of hidden) expect(['documented-not-detected', 'removed', 'requires-newer']).toContain(e.availability);
    expect(out.versionDrift).toBe(false);
  });
});
