import { z } from 'zod';

/**
 * Agent Intelligence phase 2 — Skills Explorer (READ-ONLY).
 * Frozen contract (Tech Lead). See docs/AGENT_INTELLIGENCE_PHASE2_PLAN.md.
 *
 * Invariants:
 * - No request carries a path. Main scans the documented skill locations and
 *   designates a skill by an entry id of a scan it produced itself; read and
 *   reveal only accept (scanId, entryId) pairs Main still holds.
 * - Nothing is ever executed (scripts/, hooks, shell fields are data), created,
 *   modified, moved or deleted. Only SKILL.md files and legacy command *.md
 *   files are opened; supporting files are counted, never read.
 * - Skill content is untrusted data: never interpreted as instructions,
 *   rendered without raw HTML, never loads a remote resource.
 * - A skill is only `confirmed` compatible with the agent whose DOCUMENTED
 *   location it was found in; never across agents.
 * - Every result says how fresh it is (`checkedAt`) and which version of the
 *   file it describes (`fingerprint`).
 */

const UuidSchema = z.uuid();

/** Opaque scan id (uuid) assigned by Main to one listing. */
export const SkillsScanIdSchema = z.uuid();
/** `k<index>`: position of the entry in its scan. Valid for that scan only. */
export const SkillEntryIdSchema = z.string().regex(/^k\d{1,5}$/);

/** `projectId: null` = global locations only; a project adds its project-scoped locations. */
export const SkillsListRequestSchema = z
  .object({
    projectId: UuidSchema.nullable(),
    /** Bypass Main's short-lived cache (explicit Refresh). */
    force: z.boolean().optional(),
  })
  .strict();
export type SkillsListRequest = z.infer<typeof SkillsListRequestSchema>;

export const SkillsEntryRequestSchema = z
  .object({
    scanId: SkillsScanIdSchema,
    entryId: SkillEntryIdSchema,
  })
  .strict();
export type SkillsEntryRequest = z.infer<typeof SkillsEntryRequestSchema>;

/**
 * The Skills view tells Main whether it is visible (B7): Main watches the
 * existing skill locations of that scope only while `active`, for this window.
 */
export const SkillsWatchRequestSchema = z
  .object({
    active: z.boolean(),
    projectId: UuidSchema.nullable(),
  })
  .strict();
export type SkillsWatchRequest = z.infer<typeof SkillsWatchRequestSchema>;

export const SKILL_AGENTS = ['claude-code', 'codex'] as const;
export type SkillAgent = (typeof SKILL_AGENTS)[number];

/** claude-skill: `<name>/SKILL.md`; claude-command: legacy `.claude/commands/**.md`; agent-skill: Codex / Agent Skills standard. */
export const SKILL_FORMATS = ['claude-skill', 'claude-command', 'agent-skill'] as const;
export type SkillFormat = (typeof SKILL_FORMATS)[number];

export const SKILL_SCOPES = ['enterprise', 'user', 'synced', 'project', 'admin', 'system'] as const;
export type SkillScope = (typeof SKILL_SCOPES)[number];

/**
 * documented: quoted from the official docs; documented-paraphrase: official
 * docs read only as a summary; inferred: deduced (e.g. Claude enterprise path
 * on macOS); detected-locally: not documented, observed on this machine (D3).
 */
export const SKILL_SOURCE_STATUSES = ['documented', 'documented-paraphrase', 'inferred', 'detected-locally'] as const;
export type SkillSourceStatus = (typeof SKILL_SOURCE_STATUSES)[number];

export type SkillCompatibility = 'confirmed' | 'unknown';

/** Compared with the persisted index of the previous scan (D9). */
export const SKILL_CHANGES = ['new', 'modified', 'unchanged'] as const;
export type SkillChange = (typeof SKILL_CHANGES)[number];

export const SKILL_STATES = ['ok', 'malformed', 'unreadable', 'too-large', 'binary'] as const;
export type SkillState = (typeof SKILL_STATES)[number];

/** Fixed codes; the renderer owns the texts (i18n). */
export const SKILL_WARNING_CODES = [
  'frontmatter-missing',
  'frontmatter-not-first-line',
  'yaml-invalid',
  'frontmatter-too-large',
  'name-missing',
  'description-missing',
  'name-invalid-standard',
  'name-forbidden-characters',
  'name-folder-mismatch',
  'reserved-folder-synced',
  'unknown-fields',
  'description-too-long',
  'skill-md-too-long',
  'invalid-utf8',
  'symlink-outside-home',
  'experimental-location',
  'inferred-location',
] as const;
export type SkillWarningCode = (typeof SKILL_WARNING_CODES)[number];

export interface SkillWarning {
  code: SkillWarningCode;
  /** Short non-sensitive detail (e.g. the unknown field names), never file content beyond a field name. */
  detail?: string;
}

export interface SkillSupportingFiles {
  scripts: number;
  references: number;
  assets: number;
  other: number;
  /** More entries than SKILL_DIR_MAX_LISTED: counts are lower bounds. */
  truncated: boolean;
}

export interface SkillEntry {
  id: string;
  agent: SkillAgent;
  format: SkillFormat;
  scope: SkillScope;
  source: SkillSourceStatus;
  compatibility: SkillCompatibility;
  /** Effective name: frontmatter `name`, else the folder name (skill) or file name (command). */
  name: string;
  nameOrigin: 'frontmatter' | 'directory' | 'file';
  /** How the agent invokes it when determinable ("/deploy", "/frontend:component", "/anthropic-skills:x", "$deploy"). */
  invocation: string | null;
  /** Frontmatter description (≤ SKILL_DESCRIPTION_MAX_CHARS), null when absent. */
  description: string | null;
  /** Absolute path of SKILL.md / the command file, for display and copy only. */
  path: string;
  /** Resolved target when the skill folder (or a parent within the location) is a symlink. */
  symlinkTarget: string | null;
  modifiedAt: number;
  size: number;
  /** `size:mtimeMs:sha256(first SKILL_INDEX_READ_BYTES)`. */
  fingerprint: string;
  /** Frontmatter keys present (values are never interpreted). */
  fields: string[];
  supportingFiles: SkillSupportingFiles;
  /** Other entries of the same agent with the same effective invocation name. */
  duplicateOf: string[];
  /** Entry that wins over this one by the agent's documented precedence (Claude only). */
  shadowedBy: string | null;
  /** Other entries (any agent) whose first bytes are identical. Never implies compatibility. */
  identicalTo: string[];
  change: SkillChange;
  state: SkillState;
  warnings: SkillWarning[];
}

/** An entry of the persisted index no longer found by this scan. */
export interface RemovedSkill {
  agent: SkillAgent;
  format: SkillFormat;
  scope: SkillScope;
  name: string;
  path: string;
}

export const SKILL_LOCATION_STATES = ['found', 'absent', 'denied', 'error', 'truncated'] as const;
export type SkillLocationState = (typeof SKILL_LOCATION_STATES)[number];

export interface SkillLocation {
  agent: SkillAgent;
  format: SkillFormat;
  scope: SkillScope;
  source: SkillSourceStatus;
  /** Absolute directory scanned (display only). */
  path: string;
  state: SkillLocationState;
  count: number;
}

/** What V1 deliberately does not index (shown in the Locations panel). */
export const SKILL_NOT_INDEXED = [
  'claude-plugins',
  'codex-plugins',
  'codex-builtin',
  'nested-project',
  'add-dir',
  'trash',
] as const;
export type SkillNotIndexed = (typeof SKILL_NOT_INDEXED)[number];

export interface SkillsReady {
  state: 'ready';
  /** null = global only. */
  projectId: string | null;
  scanId: string;
  checkedAt: number;
  /** When the persisted index used for `change` / `removed` was written; null on the first scan. */
  indexedBefore: number | null;
  entries: SkillEntry[];
  removed: RemovedSkill[];
  locations: SkillLocation[];
  notIndexed: SkillNotIndexed[];
  /** More than MAX_SKILLS_ENTRIES (or a location over MAX_SKILLS_PER_LOCATION). */
  truncated: boolean;
  /** Whether each CLI is detected (information only; skills are listed either way). null = unknown. */
  agents: { agent: SkillAgent; installed: boolean | null }[];
}

export type SkillsListing =
  | SkillsReady
  | { state: 'error'; projectId: string | null; message: string; checkedAt: number };

interface SkillContentIdentity {
  scanId: string;
  entryId: string;
  fingerprint: string;
  checkedAt: number;
}

export type SkillContent =
  | (SkillContentIdentity & {
      kind: 'markdown';
      /** Markdown after the frontmatter block. */
      body: string;
      /** Raw frontmatter text (without the `---` fences), null when absent. */
      frontmatter: string | null;
      /** Content over MAX_SKILL_CONTENT_BYTES was cut. */
      truncated: boolean;
      invalidUtf8: boolean;
    })
  | (SkillContentIdentity & { kind: 'too-large'; size: number })
  | (SkillContentIdentity & { kind: 'binary' })
  /** The file changed since the scan (replaced, modified): list again. */
  | (SkillContentIdentity & { kind: 'stale' })
  | (SkillContentIdentity & { kind: 'error'; message: string });

/** Payload of `skills:invalidated` (no content, no path). */
export interface SkillsInvalidatedEvent {
  projectId: string | null;
  at: number;
}
