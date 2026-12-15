/**
 * Agent Intelligence phase 3 — the shipped catalogs against the official docs.
 * `doc-index.json` is the name index extracted from the official Markdown
 * pages by scripts/commands/check-command-catalog.mjs (no network in tests).
 * Two directions:
 * - nothing invented: every documented entry name/alias is listed by the docs;
 * - nothing forgotten: every documented row is covered, or listed with a
 *   reason in coverage-exceptions.json.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentCatalog, CatalogEntry, CommandAgent } from '@termhub/shared/commands';
import { CLAUDE_CODE_CATALOG } from '../src/commands/catalog/claude-code';
import { CODEX_CATALOG } from '../src/commands/catalog/codex';
import { validateCatalog } from '../src/commands/catalog/schema';

interface IndexRow {
  table: string;
  text: string;
  names: string[];
  marker?: 'skill' | 'workflow' | 'command';
  removedIn?: string | null;
  removed?: boolean;
  minVersions?: string[];
}
interface IndexPage {
  agent: CommandAgent;
  url: string;
  sha256: string;
  rows: IndexRow[];
  mentions: string[];
  spellings: string[];
}

const FIXTURES = path.join(__dirname, 'fixtures', 'commands');
const index = JSON.parse(readFileSync(path.join(FIXTURES, 'doc-index.json'), 'utf8')) as { pages: Record<string, IndexPage> };
const exceptions = JSON.parse(readFileSync(path.join(FIXTURES, 'coverage-exceptions.json'), 'utf8')) as Record<
  CommandAgent,
  Record<string, string>
>;
const codexHelp = readFileSync(path.join(FIXTURES, 'codex-help-0.174.0-alpha.17.txt'), 'utf8');
const claudeHelp = readFileSync(path.join(FIXTURES, 'claude-help-2.1.345.txt'), 'utf8');

const CATALOGS: Record<CommandAgent, AgentCatalog> = { 'claude-code': CLAUDE_CODE_CATALOG, codex: CODEX_CATALOG };

function rowsOf(agent: CommandAgent, tables: string[]): IndexRow[] {
  return Object.values(index.pages)
    .filter((page) => page.agent === agent)
    .flatMap((page) => page.rows.filter((row) => tables.includes(row.table)));
}

const TABLES: Record<CommandAgent, Record<'option' | 'command' | 'session', string[]>> = {
  'claude-code': { option: ['CLI flags', 'System prompt flags'], command: ['CLI commands'], session: ['All commands'] },
  codex: { option: [], command: ['Command details'], session: ['Built-in slash commands'] },
};

function space(entry: CatalogEntry): 'option' | 'command' | 'session' {
  return entry.kind === 'cli-option' ? 'option' : entry.kind === 'cli-command' ? 'command' : 'session';
}

/** Does the top-level help define this option (`--x` or `-x,`)? Simple text check, independent of the parser. */
function helpHasOption(help: string, option: string): boolean {
  const escaped = option.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s+(?:-[A-Za-z0-9], )?${escaped}(?![\\w-])`, 'm').test(help) || new RegExp(`^\\s+${escaped},`, 'm').test(help);
}

/** `  update|upgrade   …` / `  stop|kill <id>` / `[aliases: e]` in the top-level help. */
function helpHasSubcommandAlias(help: string, alias: string): boolean {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s+[a-z-]+\\|${escaped}(?![\\w-])`, 'm').test(help) || new RegExp(`\\[aliases: (?:[a-z-]+, )*${escaped}[,\\]]`).test(help);
}

describe.each(['claude-code', 'codex'] as const)('%s catalog', (agent) => {
  const catalog = CATALOGS[agent];

  it('passes the strict schema and the cross-entry rules', () => {
    expect(() => validateCatalog(catalog)).not.toThrow();
    expect(catalog.meta.agent).toBe(agent);
  });

  it('records the pages it was written from (hash of the indexed Markdown)', () => {
    const pages = Object.values(index.pages).filter((page) => page.agent === agent);
    for (const page of pages) {
      const doc = catalog.meta.docs.find((d) => page.url.startsWith(`${d.url.split('?')[0]}.md`) || page.url === d.url);
      expect(doc, page.url).toBeDefined();
      expect(doc?.sha256).toBe(page.sha256);
    }
  });

  it('invents nothing: every documented name and alias is listed by the docs', () => {
    const problems: string[] = [];
    for (const entry of catalog.entries) {
      const s = space(entry);
      if (entry.docStatus === 'unknown') {
        // Codex options whose official table is unreadable: must be in the installed help.
        for (const name of [entry.name, ...entry.aliases]) {
          if (!helpHasOption(agent === 'codex' ? codexHelp : claudeHelp, name)) problems.push(`${entry.id}: ${name} not in local help`);
        }
        continue;
      }
      const rows = rowsOf(agent, TABLES[agent][s]);
      const listed = new Set(rows.flatMap((row) => row.names));
      const mentions = new Set(Object.values(index.pages).filter((p) => p.agent === agent).flatMap((p) => p.mentions));
      const spelled = new Set(Object.values(index.pages).filter((p) => p.agent === agent).flatMap((p) => p.spellings));
      const help = agent === 'codex' ? codexHelp : claudeHelp;
      const ok = (name: string) => (s === 'option' && agent === 'codex' ? mentions.has(name) : listed.has(name));
      if (!ok(entry.name)) problems.push(`${entry.id}: "${entry.name}" is not listed by the docs (${TABLES[agent][s].join(', ') || 'mentions'})`);
      // An alias may also be a spelling the docs give in prose, or one the installed help lists.
      for (const alias of entry.aliases) {
        const sub = alias.split(' ').slice(1).join(' ');
        const inHelp = s === 'option' ? helpHasOption(help, alias) : s === 'command' && sub !== '' && helpHasSubcommandAlias(help, sub);
        if (!ok(alias) && !spelled.has(alias) && !inHelp) problems.push(`${entry.id}: alias "${alias}" is not given by the docs nor the local help`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('forgets nothing: every documented row is covered or excepted with a reason', () => {
    const covered = new Set(catalog.entries.flatMap((entry) => [entry.name, ...entry.aliases].map((n) => `${space(entry)}:${n}`)));
    const missing: string[] = [];
    for (const s of ['option', 'command', 'session'] as const) {
      for (const row of rowsOf(agent, TABLES[agent][s])) {
        for (const name of row.names) {
          if (!covered.has(`${s}:${name}`) && exceptions[agent][name] === undefined) missing.push(`${s}:${name}`);
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('keeps every coverage exception justified and still needed', () => {
    const names = new Set(catalog.entries.flatMap((entry) => [entry.name, ...entry.aliases]));
    for (const [name, reason] of Object.entries(exceptions[agent])) {
      expect(reason.length, name).toBeGreaterThan(10);
      expect(names.has(name), `${name} is now covered: drop the exception`).toBe(false);
    }
  });

  it('marks skills, workflows and removals exactly as the docs do', () => {
    const problems: string[] = [];
    for (const row of rowsOf(agent, ['All commands'])) {
      const entry = catalog.entries.find((e) => space(e) === 'session' && e.name === row.names[0]);
      if (!entry) continue;
      const expectedKind = row.marker === 'skill' ? 'skill' : row.marker === 'workflow' ? 'workflow' : 'slash-command';
      if (entry.kind !== expectedKind) problems.push(`${entry.id}: kind ${entry.kind}, docs say ${expectedKind}`);
      if ((row.removedIn ?? null) !== entry.removedIn) problems.push(`${entry.id}: removedIn ${entry.removedIn}, docs say ${row.removedIn}`);
    }
    for (const row of rowsOf(agent, [...TABLES[agent].option, ...TABLES[agent].command, ...TABLES[agent].session])) {
      for (const entry of catalog.entries.filter((e) => row.names.includes(e.name) && row.table !== undefined)) {
        if (row.removed !== undefined && (entry.docStatus === 'removed') !== row.removed) {
          problems.push(`${entry.id}: docStatus ${entry.docStatus}, docs ${row.removed ? 'say removed' : 'do not say removed'}`);
        }
      }
    }
    for (const entry of catalog.entries) {
      if (entry.minVersion === null || entry.docStatus === 'unknown') continue;
      const rows = rowsOf(agent, TABLES[agent][space(entry)]).filter((row) => row.names.includes(entry.name));
      const versions = rows.flatMap((row) => row.minVersions ?? []);
      if (agent === 'claude-code' && !versions.includes(entry.minVersion)) {
        problems.push(`${entry.id}: minVersion ${entry.minVersion} not stated in its row (${versions.join(', ') || 'none'})`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('never presents an undocumented effect as safe', () => {
    for (const entry of catalog.entries) {
      const readOnly = entry.effects.find((effect) => effect.kind === 'read-only');
      if (readOnly?.basis === 'inferred') expect(readOnly.note, entry.id).not.toBeNull();
    }
  });
});
