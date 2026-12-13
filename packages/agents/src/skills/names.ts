/**
 * Skill name rules and invocation strings (pure).
 */
import type { SkillFormat, SkillScope } from '@termhub/shared';

/** Claude Code frontmatter fields documented for skills (values never interpreted). */
export const CLAUDE_SKILL_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'when_to_use',
  'argument-hint',
  'arguments',
  'disable-model-invocation',
  'user-invocable',
  'allowed-tools',
  'disallowed-tools',
  'model',
  'effort',
  'context',
  'agent',
  'background',
  'hooks',
  'paths',
  'shell',
  'metadata',
  'license',
  'compatibility',
]);

/** Legacy commands accept the same fields except `name` and `paths`. */
export const CLAUDE_COMMAND_FIELDS: ReadonlySet<string> = new Set(
  [...CLAUDE_SKILL_FIELDS].filter((field) => field !== 'name' && field !== 'paths'),
);

/** Agent Skills standard fields. */
export const AGENT_SKILL_FIELDS: ReadonlySet<string> = new Set([
  'name',
  'description',
  'license',
  'compatibility',
  'metadata',
  'allowed-tools',
]);

export function knownFields(format: SkillFormat): ReadonlySet<string> {
  if (format === 'claude-skill') return CLAUDE_SKILL_FIELDS;
  if (format === 'claude-command') return CLAUDE_COMMAND_FIELDS;
  return AGENT_SKILL_FIELDS;
}

const UNKNOWN_FIELDS_DETAIL_MAX = 200;

/** Comma-joined unknown keys (≤ 200 chars), null when all are known. */
export function unknownFieldsDetail(format: SkillFormat, fields: readonly string[]): string | null {
  const known = knownFields(format);
  const unknown = fields.filter((field) => !known.has(field));
  if (unknown.length === 0) return null;
  const joined = unknown.join(', ');
  return joined.length > UNKNOWN_FIELDS_DETAIL_MAX ? `${joined.slice(0, UNKNOWN_FIELDS_DETAIL_MAX - 1)}…` : joined;
}

const STANDARD_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Agent Skills spec: 1–64 chars, [a-z0-9-], no leading / trailing / double hyphen. */
export function isStandardName(name: string): boolean {
  return name.length >= 1 && name.length <= 64 && STANDARD_NAME.test(name);
}

// Control, format (zero-width, bidi), private use, surrogates, line / paragraph separators.
const FORBIDDEN_CLASSES = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Characters Claude refuses in a name: control / zero-width / bidi / private use, `<` `>`, double or edge spaces. */
export function hasForbiddenClaudeCharacters(name: string): boolean {
  if (name !== name.trim()) return true;
  if (name.includes('  ')) return true;
  if (name.includes('<') || name.includes('>')) return true;
  return FORBIDDEN_CLASSES.test(name);
}

/** Folder named `synced` (any case): reserved by Claude Code for claude.ai skills. */
export function isReservedSyncedName(folder: string): boolean {
  return folder.toLowerCase() === 'synced';
}

/**
 * How the agent invokes the entry: Claude `/<name>`, synced
 * `/anthropic-skills:<name>`, legacy command `/<dir>:<sub>:<name>`, Codex `$<name>`.
 */
export function invocationFor(format: SkillFormat, scope: SkillScope, name: string, commandDirs: readonly string[] = []): string {
  if (format === 'agent-skill') return `$${name}`;
  if (format === 'claude-command') return `/${[...commandDirs, name].join(':')}`;
  if (scope === 'synced') return `/anthropic-skills:${name}`;
  return `/${name}`;
}
