/**
 * Metadata of one skill file from the bytes read while indexing (pure).
 */
import type { SkillFormat, SkillScope, SkillState, SkillWarning } from '@termhub/shared';
import { SKILL_DESCRIPTION_MAX_CHARS } from '@termhub/shared/constants';
import { decodeUtf8, hasNulByte } from './fsread';
import { parseFrontmatter } from './frontmatter';
import {
  hasForbiddenClaudeCharacters,
  invocationFor,
  isReservedSyncedName,
  isStandardName,
  unknownFieldsDetail,
} from './names';

/** Documented advice: keep SKILL.md under 500 lines. */
export const SKILL_MD_MAX_LINES = 500;

export interface DescribeInput {
  format: SkillFormat;
  scope: SkillScope;
  /** Skill folder name, or command file name without `.md`. */
  baseName: string;
  /** Legacy command sub-directories (relative to the commands folder). */
  commandDirs?: readonly string[];
  /** Bytes read (first SKILL_INDEX_READ_BYTES); null when the file was not read. */
  data: Buffer | null;
  /** The file is longer than `data`. */
  partial: boolean;
  /** Check reserved `synced` folder names (Claude locations other than ~/.claude/skills). */
  checkReservedSynced: boolean;
}

export interface Described {
  name: string;
  nameOrigin: 'frontmatter' | 'directory' | 'file';
  invocation: string;
  description: string | null;
  fields: string[];
  state: Extract<SkillState, 'ok' | 'malformed' | 'binary'>;
  warnings: SkillWarning[];
}

function countLines(text: string): number {
  if (text.length === 0) return 0;
  let lines = 0;
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) lines += 1;
  return text.endsWith('\n') ? lines : lines + 1;
}

export function describeSkill(input: DescribeInput): Described {
  const { format, scope, baseName } = input;
  const warnings: SkillWarning[] = [];
  const fallbackOrigin = format === 'claude-command' ? 'file' : 'directory';
  const commandDirs = input.commandDirs ?? [];

  if (input.checkReservedSynced && format === 'claude-skill' && isReservedSyncedName(baseName)) {
    warnings.push({ code: 'reserved-folder-synced' });
  }

  if (input.data === null || hasNulByte(input.data)) {
    return {
      name: baseName,
      nameOrigin: fallbackOrigin,
      invocation: invocationFor(format, scope, baseName, commandDirs),
      description: null,
      fields: [],
      state: input.data === null ? 'ok' : 'binary',
      warnings,
    };
  }

  const { text, invalid } = decodeUtf8(input.data, input.partial);
  if (invalid) warnings.push({ code: 'invalid-utf8' });
  const front = parseFrontmatter(text);
  let state: Described['state'] = 'ok';
  if (front.kind === 'none') {
    warnings.push({ code: front.notFirstLine ? 'frontmatter-not-first-line' : 'frontmatter-missing' });
  } else if (front.kind === 'too-large') {
    warnings.push({ code: 'frontmatter-too-large' });
    state = 'malformed';
  } else if (front.kind === 'invalid') {
    warnings.push({ code: 'yaml-invalid' });
    state = 'malformed';
  }

  // Commands never take `name` from the frontmatter (documented).
  let frontName: string | null = null;
  if (format !== 'claude-command' && front.name !== undefined) {
    if (typeof front.name === 'string' && front.name.trim().length > 0) frontName = front.name;
    else warnings.push({ code: 'name-missing', detail: 'not-a-string' });
  }
  let description: string | null = null;
  if (front.description !== undefined) {
    if (typeof front.description === 'string' && front.description.trim().length > 0) {
      description = front.description.trim();
      if (description.length > SKILL_DESCRIPTION_MAX_CHARS) {
        description = description.slice(0, SKILL_DESCRIPTION_MAX_CHARS);
        warnings.push({ code: 'description-too-long' });
      }
    } else if (typeof front.description !== 'string') {
      warnings.push({ code: 'description-missing', detail: 'not-a-string' });
    }
  }

  const name = frontName ?? baseName;
  const nameOrigin = frontName !== null ? 'frontmatter' : fallbackOrigin;

  if (format === 'agent-skill') {
    if (frontName === null && !warnings.some((warning) => warning.code === 'name-missing')) {
      warnings.push({ code: 'name-missing' });
    }
    if (!isStandardName(name)) warnings.push({ code: 'name-invalid-standard' });
    if (frontName !== null && frontName !== baseName) warnings.push({ code: 'name-folder-mismatch' });
  } else if (hasForbiddenClaudeCharacters(name)) {
    warnings.push({ code: 'name-forbidden-characters' });
  }
  if (description === null && !warnings.some((warning) => warning.code === 'description-missing')) {
    warnings.push({ code: 'description-missing' });
  }

  const unknown = unknownFieldsDetail(format, front.fields);
  if (unknown !== null) warnings.push({ code: 'unknown-fields', detail: unknown });
  if (countLines(text) > SKILL_MD_MAX_LINES) warnings.push({ code: 'skill-md-too-long' });

  return {
    name,
    nameOrigin,
    invocation: invocationFor(format, scope, name, commandDirs),
    description,
    fields: front.fields,
    state,
    warnings,
  };
}
