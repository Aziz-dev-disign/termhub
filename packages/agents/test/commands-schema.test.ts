import { describe, expect, it } from 'vitest';
import type { AgentCatalog, CatalogEntry } from '@termhub/shared/commands';
import { CatalogEntrySchema, isAllowedDocUrl, validateCatalog } from '../src/commands';
import { catalog, entry } from './commands-fixtures';

const OPTION = entry({ id: 'cc.opt.add-dir', kind: 'cli-option', name: '--add-dir', helpMatch: { option: '--add-dir' } });
const COMMAND = entry({ id: 'cc.cmd.mcp', kind: 'cli-command', name: 'claude mcp', helpMatch: { subcommand: 'mcp' } });
const SLASH = entry({ id: 'cc.slash.compact', kind: 'slash-command', name: '/compact', related: ['cc.cmd.mcp'] });

const rejects = (entries: CatalogEntry[], pattern: RegExp, base: AgentCatalog = catalog(entries)): void => {
  expect(() => validateCatalog(base)).toThrow(pattern);
};
const with_ = (base: CatalogEntry, overrides: Partial<CatalogEntry>): CatalogEntry => ({ ...base, ...overrides });

describe('catalog schema', () => {
  it('accepts a valid minimal catalog', () => {
    const value = catalog([OPTION, COMMAND, SLASH]);
    expect(validateCatalog(value)).toEqual(value);
    expect(validateCatalog(catalog([]))).toEqual(catalog([]));
  });

  it('rejects an id prefix that does not match the agent', () => {
    rejects([with_(OPTION, { id: 'cx.opt.add-dir' })], /id prefix does not match the agent/);
  });

  it('rejects an id kind code that does not match the kind', () => {
    rejects([with_(OPTION, { id: 'cc.cmd.add-dir' })], /id kind code does not match the kind/);
    rejects([with_(OPTION, { id: 'cc.local.opt.add-dir' })], /id/);
  });

  it('allowlists https documentation URLs only (no http, credentials, port or other host)', () => {
    expect(isAllowedDocUrl('https://code.claude.com/docs/en/cli-reference#flags')).toBe(true);
    expect(isAllowedDocUrl('https://developers.openai.com/codex/cli')).toBe(true);
    for (const url of [
      'http://code.claude.com/docs',
      'https://user:pw@code.claude.com/docs',
      'https://user@code.claude.com/docs',
      'https://code.claude.com:8443/docs',
      'https://evil.example.com/docs',
      'https://code.claude.com.evil.example/docs',
      'javascript:alert(1)',
      'not a url',
    ]) {
      expect(isAllowedDocUrl(url)).toBe(false);
      rejects([with_(OPTION, { source: { url, section: 'CLI flags' } })], /allowlisted documentation domain/);
    }
  });

  it('rejects read-only combined with another effect, duplicates, and inferred effects without a note', () => {
    rejects(
      [with_(OPTION, { effects: [{ kind: 'read-only', basis: 'documented', note: null }, { kind: 'files', basis: 'documented', note: null }] })],
      /read-only excludes every other effect/,
    );
    rejects(
      [with_(OPTION, { effects: [{ kind: 'files', basis: 'documented', note: null }, { kind: 'files', basis: 'documented', note: null }] })],
      /duplicate effect/,
    );
    rejects([with_(OPTION, { effects: [{ kind: 'config', basis: 'inferred', note: null }] })], /inferred effect "config" needs a note/);
    expect(() =>
      validateCatalog(catalog([with_(OPTION, { effects: [{ kind: 'config', basis: 'inferred', note: { en: 'Why.', fr: 'Pourquoi.' } }] })])),
    ).not.toThrow();
  });

  it('rejects duplicate ids and duplicate names or aliases in a namespace', () => {
    rejects([OPTION, with_(OPTION, { name: '--other', helpMatch: null })], /duplicate id/);
    rejects([OPTION, entry({ id: 'cc.opt.other', kind: 'cli-option', name: '--other', aliases: ['--add-dir'] })], /name "--add-dir" already used by cc.opt.add-dir/);
    // Different namespaces may share a spelling.
    expect(() => validateCatalog(catalog([COMMAND, entry({ id: 'cc.slash.mcp', kind: 'slash-command', name: '/mcp', aliases: ['claude mcp'] })]))).not.toThrow();
  });

  it('rejects a related id that does not exist, and self-relations', () => {
    rejects([SLASH], /related id cc.cmd.mcp does not exist/);
    rejects([with_(OPTION, { related: ['cc.opt.add-dir'] })], /not related to itself/);
  });

  it('removedIn implies removed; a bare "Removed." row (no removedIn) is accepted', () => {
    expect(() => validateCatalog(catalog([with_(OPTION, { docStatus: 'removed' })]))).not.toThrow();
    rejects([with_(OPTION, { removedIn: '2.1.111' })], /removedIn implies docStatus removed/);
    expect(() => validateCatalog(catalog([with_(OPTION, { docStatus: 'removed', removedIn: '2.1.111' })]))).not.toThrow();
  });

  it('in-session entries cannot have a helpMatch; kinds match their helpMatch', () => {
    rejects([with_(SLASH, { related: [], helpMatch: { subcommand: 'compact' } })], /in-session entries cannot be checked/);
    rejects([with_(OPTION, { helpMatch: { subcommand: 'add-dir' } })], /an option matches an option/);
    rejects([with_(COMMAND, { helpMatch: { option: '--mcp' } })], /a command matches a subcommand/);
  });

  it('naming rules per kind and agent', () => {
    rejects([with_(SLASH, { related: [], name: 'compact' })], /in-session entries are named \/name/);
    rejects([with_(OPTION, { name: 'add-dir' })], /options start with -/);
    rejects([with_(COMMAND, { name: 'codex mcp' })], /CLI commands start with "claude"/);
    rejects([with_(OPTION, { agent: 'codex' })], /agent differs from the catalog's|id prefix/);
  });

  it('docStatus unknown is only for codex options', () => {
    const cxCommand = entry({ id: 'cx.cmd.exec', kind: 'cli-command', name: 'codex exec', docStatus: 'unknown' });
    rejects([cxCommand], /docStatus unknown is only for options/, catalog([cxCommand], 'codex'));
    const cxOption = entry({ id: 'cx.opt.model', kind: 'cli-option', name: '--model', docStatus: 'unknown' });
    expect(() => validateCatalog(catalog([cxOption], 'codex'))).not.toThrow();
  });

  it('rejects control characters, bidi overrides and untrimmed text', () => {
    rejects([with_(OPTION, { summary: { en: 'Bad\u0007', fr: 'ok' } })], /control characters/);
    rejects([with_(OPTION, { summary: { en: 'Bad ‮ evil', fr: 'ok' } })], /control characters/);
    rejects([with_(OPTION, { syntax: '--add-dir\n<path>' })], /control characters/);
    rejects([with_(OPTION, { summary: { en: ' padded', fr: 'ok' } })], /leading\/trailing whitespace/);
    // A tab is allowed.
    expect(CatalogEntrySchema.safeParse(with_(OPTION, { example: 'claude\t--add-dir x' })).success).toBe(true);
  });

  it('rejects unknown fields and invalid versions', () => {
    expect(CatalogEntrySchema.safeParse({ ...OPTION, extra: true }).success).toBe(false);
    rejects([with_(OPTION, { minVersion: 'latest' })], /minVersion/);
    rejects([with_(OPTION, { minVersion: 'v2.1.0' })], /minVersion/);
  });
});
