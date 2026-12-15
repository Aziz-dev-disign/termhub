/**
 * Agent Intelligence phase 3 — catalog schema (frozen contract, Tech Lead).
 *
 * Strict Zod validation of the static catalogs plus cross-entry rules. A
 * malformed catalog is rejected (`validateCatalog` throws): the catalog is
 * data we ship, so an error is a build/test failure, never silently "fixed".
 */
import { z } from 'zod';
import {
  AVAILABILITY_CONDITIONS,
  COMMAND_CATEGORIES,
  COMMAND_DOC_DOMAINS,
  COMMAND_EFFECTS,
  COMMAND_MATURITIES,
  EFFECT_BASES,
  type AgentCatalog,
  type CatalogEntry,
  type CommandAgent,
} from '@termhub/shared/commands';

/** No C0/C1 control characters (tab excepted) nor bidi overrides in catalog text. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

const text = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => !CONTROL.test(value), 'control characters are not allowed')
    .refine((value) => value.trim() === value, 'no leading/trailing whitespace');

const Localized = z.strictObject({ en: text(400), fr: text(400) });

export const CATALOG_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const Version = z.string().regex(CATALOG_VERSION_PATTERN);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function isAllowedDocUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    (COMMAND_DOC_DOMAINS as readonly string[]).includes(url.hostname)
  );
}

const DocUrl = z.string().max(300).refine(isAllowedDocUrl, 'https URL on an allowlisted documentation domain');

const KIND_CODES = {
  'cli-command': 'cmd',
  'cli-option': 'opt',
  'slash-command': 'slash',
  skill: 'skill',
  workflow: 'wf',
} as const;
const AGENT_CODES: Record<CommandAgent, string> = { 'claude-code': 'cc', codex: 'cx' };
const ID = /^(cc|cx)\.(cmd|opt|slash|skill|wf)\.[a-z0-9][a-z0-9.-]{0,79}$/;

const EffectNote = z.strictObject({
  kind: z.enum(COMMAND_EFFECTS),
  basis: z.enum(EFFECT_BASES),
  note: Localized.nullable(),
});

export const CatalogEntrySchema = z
  .strictObject({
    id: z.string().regex(ID),
    agent: z.enum(['claude-code', 'codex']),
    kind: z.enum(['cli-command', 'cli-option', 'slash-command', 'skill', 'workflow']),
    category: z.enum(COMMAND_CATEGORIES),
    name: text(120),
    aliases: z.array(text(120)).max(10),
    syntax: text(300),
    summary: Localized,
    params: z
      .array(z.strictObject({ name: text(120), required: z.boolean(), summary: Localized.nullable() }))
      .max(30),
    example: text(500).nullable(),
    source: z.strictObject({ url: DocUrl, section: text(120) }),
    docStatus: z.enum(['documented', 'removed', 'unknown']),
    minVersion: Version.nullable(),
    removedIn: Version.nullable(),
    maturity: z.enum(COMMAND_MATURITIES).nullable(),
    conditions: z.array(z.strictObject({ kind: z.enum(AVAILABILITY_CONDITIONS), note: Localized })).max(10),
    effects: z.array(EffectNote).max(7),
    notes: z.array(Localized).max(10),
    helpMatch: z
      .union([z.strictObject({ option: z.string().regex(/^--?[A-Za-z0-9][A-Za-z0-9-]*$/) }), z.strictObject({ subcommand: z.string().regex(/^[a-z][a-z0-9-]*$/) })])
      .nullable(),
    related: z.array(z.string().regex(ID)).max(20),
  })
  .superRefine((entry, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: 'custom', message: `${entry.id}: ${message}` });
    const [agentCode, kindCode] = entry.id.split('.');
    if (agentCode !== AGENT_CODES[entry.agent]) issue('id prefix does not match the agent');
    if (kindCode !== KIND_CODES[entry.kind]) issue('id kind code does not match the kind');
    const inSession = entry.kind === 'slash-command' || entry.kind === 'skill' || entry.kind === 'workflow';
    const exe = entry.agent === 'claude-code' ? 'claude' : 'codex';
    if (inSession && !entry.name.startsWith('/')) issue('in-session entries are named /name');
    if (entry.kind === 'cli-option' && !entry.name.startsWith('-')) issue('options start with -');
    if (entry.kind === 'cli-command' && entry.name !== exe && !entry.name.startsWith(`${exe} `)) {
      issue(`CLI commands start with "${exe}"`);
    }
    if (inSession && entry.helpMatch !== null) issue('in-session entries cannot be checked in --help');
    if (entry.kind === 'cli-option' && entry.helpMatch !== null && !('option' in entry.helpMatch)) {
      issue('an option matches an option');
    }
    if (entry.kind === 'cli-command' && entry.helpMatch !== null && !('subcommand' in entry.helpMatch)) {
      issue('a command matches a subcommand');
    }
    // A removal without a stated version keeps removedIn null (e.g. a bare "Removed." in the docs).
    if (entry.docStatus !== 'removed' && entry.removedIn !== null) issue('removedIn implies docStatus removed');
    if (entry.agent === 'codex' && entry.docStatus === 'unknown' && entry.kind !== 'cli-option') {
      issue('docStatus unknown is only for options whose official table is unreadable');
    }
    const kinds = entry.effects.map((effect) => effect.kind);
    if (new Set(kinds).size !== kinds.length) issue('duplicate effect');
    if (kinds.includes('read-only') && kinds.length > 1) issue('read-only excludes every other effect');
    for (const effect of entry.effects) {
      if (effect.basis === 'inferred' && effect.note === null) issue(`inferred effect "${effect.kind}" needs a note`);
    }
    if (entry.related.includes(entry.id)) issue('an entry is not related to itself');
  });

export const CatalogMetaSchema = z.strictObject({
  agent: z.enum(['claude-code', 'codex']),
  verifiedOn: Day,
  localVersionAtVerification: Version.nullable(),
  docs: z
    .array(
      z.strictObject({
        url: DocUrl,
        title: text(120),
        verifiedOn: Day,
        docVersion: Version.nullable(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
        gaps: z.array(Localized).max(10),
      }),
    )
    .min(1),
});

export const AgentCatalogSchema = z.strictObject({
  meta: CatalogMetaSchema,
  entries: z.array(CatalogEntrySchema).max(1000),
});

/** Validates a catalog and its cross-entry rules; throws a readable error listing every problem. */
export function validateCatalog(catalog: unknown): AgentCatalog {
  const parsed = AgentCatalogSchema.safeParse(catalog);
  if (!parsed.success) {
    throw new TypeError(`Invalid command catalog:\n${parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  const value = parsed.data as AgentCatalog;
  const problems: string[] = [];
  const ids = new Set<string>();
  const names = new Map<string, string>();
  for (const entry of value.entries as CatalogEntry[]) {
    if (entry.agent !== value.meta.agent) problems.push(`${entry.id}: agent differs from the catalog's`);
    if (ids.has(entry.id)) problems.push(`${entry.id}: duplicate id`);
    ids.add(entry.id);
    // Options and in-session commands share their namespace with their aliases.
    const space = entry.kind === 'cli-option' ? 'option' : entry.kind === 'cli-command' ? 'command' : 'session';
    for (const name of [entry.name, ...entry.aliases]) {
      const key = `${space}:${name}`;
      const owner = names.get(key);
      if (owner !== undefined) problems.push(`${entry.id}: name "${name}" already used by ${owner}`);
      else names.set(key, entry.id);
    }
  }
  for (const entry of value.entries) {
    for (const related of entry.related) {
      if (!ids.has(related)) problems.push(`${entry.id}: related id ${related} does not exist`);
    }
  }
  if (problems.length > 0) throw new TypeError(`Invalid command catalog:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  return value;
}
