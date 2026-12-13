/**
 * Agent Intelligence phase 2 — internal contract between packages/agents
 * (Skills Engine) and Main (SkillsService). Frozen by the Tech Lead before the
 * parallel work. See docs/AGENT_INTELLIGENCE_PHASE2_PLAN.md.
 *
 * Pure Node (node:fs, node:path, node:crypto + the `yaml` parser). No
 * Electron, never logs, never writes to disk, never spawns a process, never
 * opens a file other than SKILL.md / legacy command *.md inside a skill
 * location. Supporting files (scripts/, references/, assets/...) are counted
 * from directory listings, never opened.
 */
import type {
  RemovedSkill,
  SkillAgent,
  SkillContent,
  SkillEntry,
  SkillFormat,
  SkillLocation,
  SkillNotIndexed,
  SkillScope,
} from '@termhub/shared';

/** Filesystem roots, injectable for tests (production values in parentheses). */
export interface SkillRoots {
  /** User home (os.homedir()). */
  home: string;
  /** `/etc` (Codex admin skills: `<etcRoot>/codex/skills`). */
  etcRoot: string;
  /** Claude managed settings directory (`/Library/Application Support/ClaudeCode`), INFERRED for skills. */
  claudeManagedRoot: string;
  /** `$CODEX_HOME` when set, else null (then `<home>/.codex`). */
  codexHome: string | null;
}

/** Project part of a scan: its directory and, if any, the Git repository root (walk-up bound). */
export interface SkillProjectScope {
  directory: string;
  /** `git rev-parse --show-toplevel` of `directory` (worktree root for a linked worktree), null outside a repository. */
  repoRoot: string | null;
}

/** One entry of the persisted index (D9): metadata only, never the content. */
export interface SkillIndexItem {
  /** `agent|format|realpath(file)`. */
  key: string;
  agent: SkillAgent;
  format: SkillFormat;
  scope: SkillScope;
  name: string;
  /** ≤ SKILL_INDEX_DESCRIPTION_CHARS. */
  description: string | null;
  path: string;
  fingerprint: string;
}

/** Persisted under SKILLS_INDEX_PREFERENCE_KEY. Validated by Main before use (corrupt -> ignored). */
export interface SkillsIndexSnapshot {
  version: 1;
  indexedAt: number;
  /** ≤ MAX_SKILLS_ENTRIES items. */
  items: SkillIndexItem[];
}

export interface ScanSkillsOptions {
  roots: SkillRoots;
  /** null = global locations only. */
  project: SkillProjectScope | null;
  /** Previous index (same scope family) to compute `change` / `removed`; null on first scan. */
  previous: SkillsIndexSnapshot | null;
  /** Aborts the scan (result `cancelled`). */
  signal?: AbortSignal;
  /** Default SKILLS_SCAN_TIMEOUT_MS. */
  timeoutMs?: number;
  now?: () => number;
}

/**
 * Main-only record of an entry: what read / reveal need. Never sent to the
 * Renderer as such (only `entry` is).
 */
export interface SkillRecord {
  /** Final entry; `id` is `k<index>` in `records` order (assigned by the engine). */
  entry: SkillEntry;
  /** realpath of the SKILL.md / command file at scan time. */
  absolutePath: string;
  /** realpath of the directory the file must stay inside (resolved skill folder, or the commands folder). */
  confinementRoot: string;
  /** dev/ino seen at scan time (replaced file -> `stale`). */
  dev: number;
  ino: number;
}

export type SkillsScanResult =
  | {
      state: 'ready';
      checkedAt: number;
      records: SkillRecord[];
      /** Index items not found anymore (only those within the scanned scope). */
      removed: RemovedSkill[];
      locations: SkillLocation[];
      notIndexed: SkillNotIndexed[];
      truncated: boolean;
      /** Index to persist after this scan (merged: items of other scopes are kept). */
      snapshot: SkillsIndexSnapshot;
      /** Existing location directories (realpaths) Main may watch while the view is visible. */
      watchRoots: string[];
    }
  | { state: 'cancelled'; checkedAt: number }
  | { state: 'error'; reason: string; checkedAt: number };

/**
 * READ-ONLY scan of the documented (+ D3 experimental, B4 inferred) skill
 * locations for the scope. Never throws for filesystem errors (location
 * states / entry states); rejects only on programming errors.
 */
export type ScanSkills = (options: ScanSkillsOptions) => Promise<SkillsScanResult>;

export interface ReadSkillOptions {
  signal?: AbortSignal;
  /** Default MAX_SKILL_CONTENT_BYTES. */
  maxBytes?: number;
  now?: () => number;
}

/**
 * Bounded full read of a record's file, re-checking confinement, regular file,
 * O_NOFOLLOW, and that dev/ino/size/mtime still match the scan (else `stale`).
 * Returns the content without the scan identity (Main adds scanId / entryId).
 */
export type ReadSkill = (
  record: SkillRecord,
  options?: ReadSkillOptions,
) => Promise<DistributiveOmit<SkillContent, 'scanId' | 'entryId'>>;

export type SkillRevealResult =
  | { ok: true; absolutePath: string }
  | { ok: false; reason: 'not-on-disk' | 'outside-skill-root' };

/** Re-resolves the record's file for Finder (exists, regular file, still confined). */
export type ResolveSkillRevealPath = (record: SkillRecord) => Promise<SkillRevealResult>;

export interface SkillsEngine {
  scan: ScanSkills;
  read: ReadSkill;
  resolveRevealPath: ResolveSkillRevealPath;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
