/**
 * Bounded frontmatter parsing (READ-ONLY, data only).
 *
 * A frontmatter block is recognised only when `---` is the very first line
 * (after an optional BOM), as Claude Code documents. Values are never
 * interpreted: only `name` and `description` are extracted as strings, and
 * the top-level keys are listed.
 */
import { parseDocument } from 'yaml';
import { SKILL_FRONTMATTER_MAX_BYTES, SKILL_YAML_MAX_ALIASES } from '@termhub/shared/constants';

export interface FrontmatterSplit {
  /** Text between the fences (LF line endings), null when there is no first-line block. */
  raw: string | null;
  /** Markdown after the block (LF line endings). */
  body: string;
  /** No first-line block, but a `---` block with key-like lines appears later. */
  notFirstLine: boolean;
}

const FENCE = /^---[ \t]*$/;
const KEY_LINE = /^[A-Za-z_][\w-]*[ \t]*:/;

/** Normalizes CRLF / BOM and splits the first-line frontmatter block from the body. */
export function splitFrontmatter(input: string): FrontmatterSplit {
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  text = text.replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  if (lines.length > 0 && FENCE.test(lines[0] ?? '')) {
    for (let index = 1; index < lines.length; index += 1) {
      if (FENCE.test(lines[index] ?? '')) {
        return {
          raw: lines.slice(1, index).join('\n'),
          body: lines.slice(index + 1).join('\n'),
          notFirstLine: false,
        };
      }
    }
    // Unclosed: not a frontmatter block.
    return { raw: null, body: text, notFirstLine: false };
  }
  return { raw: null, body: text, notFirstLine: hasLaterBlock(lines) };
}

function hasLaterBlock(lines: string[]): boolean {
  const open = lines.findIndex((line, index) => index > 0 && FENCE.test(line));
  if (open === -1) return false;
  for (let index = open + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (FENCE.test(line)) return lines.slice(open + 1, index).some((candidate) => KEY_LINE.test(candidate));
  }
  return false;
}

export type FrontmatterKind =
  /** No first-line block. */
  | 'none'
  | 'ok'
  /** YAML error, alias bomb, or not a mapping. */
  | 'invalid'
  /** Block over SKILL_FRONTMATTER_MAX_BYTES (not parsed). */
  | 'too-large';

export interface FrontmatterResult extends FrontmatterSplit {
  kind: FrontmatterKind;
  /** Top-level keys (only for `ok`). */
  fields: string[];
  /** Raw values of `name` / `description` (only for `ok`); `undefined` when absent. Never interpreted. */
  name: unknown;
  description: unknown;
}

export function parseFrontmatter(text: string): FrontmatterResult {
  const split = splitFrontmatter(text);
  const empty = { ...split, fields: [], name: undefined, description: undefined };
  if (split.raw === null) return { ...empty, kind: 'none' };
  if (Buffer.byteLength(split.raw, 'utf8') > SKILL_FRONTMATTER_MAX_BYTES) return { ...empty, kind: 'too-large' };

  let value: unknown;
  try {
    const doc = parseDocument(split.raw, {
      version: '1.2',
      schema: 'core',
      uniqueKeys: true,
      strict: true,
      prettyErrors: false,
      merge: false,
    });
    if (doc.errors.length > 0) return { ...empty, kind: 'invalid' };
    value = doc.toJS({ maxAliasCount: SKILL_YAML_MAX_ALIASES });
  } catch {
    // Excessive aliases (billion laughs) or any other parser failure.
    return { ...empty, kind: 'invalid' };
  }
  if (value === null || value === undefined) return { ...empty, kind: 'ok' };
  if (typeof value !== 'object' || Array.isArray(value) || value instanceof Map || value instanceof Set) {
    return { ...empty, kind: 'invalid' };
  }
  const record = value as Record<string, unknown>;
  return {
    ...split,
    kind: 'ok',
    fields: Object.keys(record),
    name: Object.hasOwn(record, 'name') ? record.name : undefined,
    description: Object.hasOwn(record, 'description') ? record.description : undefined,
  };
}
