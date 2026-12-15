/**
 * Agent Intelligence phase 3 — Agent Command Center (frozen contract, Tech Lead).
 *
 * A static, source-backed catalog of Claude Code and Codex commands, resolved
 * against the installed version and its top-level `--help`. Strictly
 * read-only: nothing here can run a command, and no channel accepts a command,
 * a path or a URL.
 *
 * Two independent dimensions (never merged into one ambiguous status):
 * - `docStatus`: what the official documentation says;
 * - `local`: what the installed CLI's own top-level `--help` shows.
 * The user-facing `availability` is derived from both and from the installed
 * version. `not-detected-locally` NEVER means "unavailable in the installed
 * version": Claude's docs state that `--help` does not list every flag.
 *
 * Wire vocabulary is kebab-case like the rest of the IPC contract.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Vocabularies
// ---------------------------------------------------------------------------

/** Agents with a catalog served by Main (TermHub actions are built in the Renderer). */
export const COMMAND_AGENTS = ['claude-code', 'codex'] as const;
export type CommandAgent = (typeof COMMAND_AGENTS)[number];

/** Every catalog shown in the view. */
export const CATALOG_AGENTS = ['claude-code', 'codex', 'termhub'] as const;
export type CatalogAgent = (typeof CATALOG_AGENTS)[number];

/**
 * Type of an entry (spec §6 categories 1–5):
 * - `cli-command`: a shell command or subcommand (`claude mcp`, `codex resume`);
 * - `cli-option`: a launch flag (`--add-dir`);
 * - `slash-command`: typed INSIDE the agent's interactive session (`/compact`);
 * - `skill` / `workflow`: bundled procedures the docs list among the commands
 *   (Claude marks them **[Skill]** / **[Workflow]**); also typed as `/name` in a session;
 * - `termhub-action`: a native TermHub action (palette / shortcuts).
 */
export const COMMAND_KINDS = ['cli-command', 'cli-option', 'slash-command', 'skill', 'workflow', 'termhub-action'] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

/** Kinds that are typed inside an agent session, never in the OS shell. */
export const IN_SESSION_KINDS: readonly CommandKind[] = ['slash-command', 'skill', 'workflow'];

/** Topical category (closed list, assigned by hand in the catalog). */
export const COMMAND_CATEGORIES = [
  'sessions', // start, resume, fork, background sessions, history
  'prompt-output', // non-interactive mode, input/output formats
  'models', // model, effort, advisor, fast mode
  'permissions', // permission modes, sandbox, approvals, allowed tools
  'context', // memory, context window, compaction, added directories
  'configuration', // settings, config files, preferences
  'extensions', // MCP, plugins, skills management, agents, hooks
  'account', // login, logout, tokens, usage, plan
  'cloud', // remote / cloud / web sessions
  'git-review', // review, diff, PR, worktrees
  'diagnostics', // doctor, debug, logs, feedback, status
  'interface', // terminal UI, theme, keybindings, display
  'maintenance', // install, update, migrate, purge
  'other',
  // TermHub action groups (same ids as the shortcut catalog groups)
  'workspace',
  'tabs',
  'terminal',
  'application',
] as const;
export type CommandCategory = (typeof COMMAND_CATEGORIES)[number];

/** Closed effects taxonomy (spec §8). */
export const COMMAND_EFFECTS = ['read-only', 'config', 'files', 'account', 'cloud', 'destructive', 'permissions'] as const;
export type CommandEffect = (typeof COMMAND_EFFECTS)[number];

/** `documented`: the official docs say so; `inferred`: our reading of the docs (a note says why). */
export const EFFECT_BASES = ['documented', 'inferred'] as const;
export type EffectBasis = (typeof EFFECT_BASES)[number];

/** Conditions the docs attach to an entry. */
export const AVAILABILITY_CONDITIONS = ['plan', 'platform', 'provider', 'env', 'hidden', 'setting', 'other'] as const;
export type AvailabilityCondition = (typeof AVAILABILITY_CONDITIONS)[number];

/** Maturity label as the source states it (docs or the local help's `[experimental]`). */
export const COMMAND_MATURITIES = ['experimental', 'beta', 'deprecated'] as const;
export type CommandMaturity = (typeof COMMAND_MATURITIES)[number];

/**
 * Documentation dimension:
 * - `documented`: listed in the official docs read on `verifiedOn`;
 * - `removed`: the docs say it was removed (`removedIn`);
 * - `not-documented`: only seen in the local help (no catalog entry);
 * - `unknown`: the official listing exists but is not readable (Codex global
 *   flags live in an interactive table absent from the Markdown).
 */
export const DOC_STATUSES = ['documented', 'removed', 'not-documented', 'unknown'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

/**
 * Local dimension (top-level `--help` captured by the Phase 5 detection only):
 * - `detected-locally`: the installed help defines the option / lists the subcommand;
 * - `not-detected-locally`: the help was parsed and does not show it (NOT proof of absence);
 * - `agent-not-installed`: the agent is missing, unsupported or failed detection;
 * - `not-checked`: cannot be checked (slash commands, skills, workflows) or the
 *   help could not be read/parsed.
 */
export const LOCAL_STATUSES = ['detected-locally', 'not-detected-locally', 'agent-not-installed', 'not-checked'] as const;
export type LocalStatus = (typeof LOCAL_STATUSES)[number];

/**
 * Installed version against the documented constraints:
 * - `satisfied`: minVersion <= installed (and not removed);
 * - `too-old`: installed < minVersion;
 * - `removed`: removedIn <= installed;
 * - `no-constraint`: the docs give no version for this entry;
 * - `version-unknown`: constraints exist but the installed version is unknown.
 */
export const VERSION_CHECKS = ['satisfied', 'too-old', 'removed', 'no-constraint', 'version-unknown'] as const;
export type VersionCheck = (typeof VERSION_CHECKS)[number];

/**
 * User-facing availability, derived (resolve.ts) — first matching rule wins:
 * 1. `removed`: docStatus removed, or versionCheck removed.
 * 2. `agent-unavailable`: local agent-not-installed (catalog stays readable).
 * 3. `detected-undocumented`: docStatus not-documented (local help only).
 * 4. `requires-newer`: versionCheck too-old AND not detected locally.
 * 5. `documented-detected`: detected locally (documented or unknown docStatus).
 * 6. `version-unconfirmed`: versionCheck version-unknown.
 * 7. `documented-not-detected`: parsed help does not show it (not "unavailable").
 * 8. `documented`: everything else (not checkable, e.g. slash commands).
 */
export const COMMAND_AVAILABILITIES = [
  'documented-detected',
  'documented-not-detected',
  'documented',
  'version-unconfirmed',
  'requires-newer',
  'removed',
  'detected-undocumented',
  'agent-unavailable',
] as const;
export type CommandAvailability = (typeof COMMAND_AVAILABILITIES)[number];

/** Official documentation domains (links are copy-only references, never opened or fetched). */
export const COMMAND_DOC_DOMAINS = ['code.claude.com', 'learn.chatgpt.com', 'developers.openai.com'] as const;

// ---------------------------------------------------------------------------
// Catalog data (static, shipped with Main; validated by agents/commands/catalog/schema.ts)
// ---------------------------------------------------------------------------

export interface LocalizedText {
  en: string;
  fr: string;
}

export interface CommandParam {
  /** As written in the syntax: `<path>`, `[model|off]`, `--scope <scope>`. */
  name: string;
  required: boolean;
  summary: LocalizedText | null;
}

export interface CommandEffectNote {
  kind: CommandEffect;
  basis: EffectBasis;
  /** Required when basis is `inferred` (why we infer it). */
  note: LocalizedText | null;
}

export interface CommandCondition {
  kind: AvailabilityCondition;
  note: LocalizedText;
}

export interface CommandSource {
  /** https URL on an allowlisted domain, with the section anchor when there is one. */
  url: string;
  /** Section or table of the page (`CLI flags`, `All commands`, `codex exec`). */
  section: string;
}

export interface CatalogEntry {
  /** Stable id: `cc.` | `cx.` + kind code + slug, e.g. `cc.opt.add-dir`, `cx.slash.permissions`. */
  id: string;
  agent: CommandAgent;
  kind: Exclude<CommandKind, 'termhub-action'>;
  category: CommandCategory;
  /** Exact name: `claude mcp`, `--add-dir`, `/add-dir`, `codex resume`. */
  name: string;
  /** Exact alternative spellings documented or listed: `-w`, `/bug`, `plugins`. */
  aliases: string[];
  /** Syntax as documented, placeholders kept (`/add-dir <path>`). */
  syntax: string;
  /** Short summary written by us (never copied verbatim from the docs). */
  summary: LocalizedText;
  params: CommandParam[];
  /** Verbatim example from the docs, or null (never made up). */
  example: string | null;
  source: CommandSource;
  docStatus: Extract<DocStatus, 'documented' | 'removed' | 'unknown'>;
  /** As documented (`Requires Claude Code v2.1.224 or later`), else null. */
  minVersion: string | null;
  /** As documented (`Removed in v2.1.111`), else null. */
  removedIn: string | null;
  maturity: CommandMaturity | null;
  conditions: CommandCondition[];
  /** Empty = effects not documented (shown as such; never "safe" by default). */
  effects: CommandEffectNote[];
  notes: LocalizedText[];
  /**
   * What to look for in the top-level help: `{ option: '--add-dir' }`,
   * `{ subcommand: 'mcp' }`, or null when it cannot be checked locally
   * (slash commands, skills, workflows, nested subcommands like `claude mcp add`).
   */
  helpMatch: { option: string } | { subcommand: string } | null;
  /** Ids of related entries (alias rows, the skill a command opens…). */
  related: string[];
}

export interface CatalogDocSource {
  url: string;
  title: string;
  /** Day the page was read (YYYY-MM-DD). NOT proof the page matches the installed CLI. */
  verifiedOn: string;
  /** Version the page states for itself, or null (none of the current pages states one). */
  docVersion: string | null;
  /** sha256 of the Markdown that was read (for the maintenance script). */
  sha256: string;
  /** What could not be read (e.g. interactive tables absent from the Markdown). */
  gaps: LocalizedText[];
}

export interface CatalogMeta {
  agent: CommandAgent;
  /** Day the catalog was last checked against docs and local help (YYYY-MM-DD). */
  verifiedOn: string;
  /** Installed CLI version whose `--help` was compared when the catalog was written. */
  localVersionAtVerification: string | null;
  docs: CatalogDocSource[];
}

export interface AgentCatalog {
  meta: CatalogMeta;
  entries: CatalogEntry[];
}

// ---------------------------------------------------------------------------
// Local help (parsed in Main; untrusted text, bounded)
// ---------------------------------------------------------------------------

export interface HelpOption {
  /** `--add-dir`; a short-only option keeps its short form (`-h`). */
  long: string;
  short: string | null;
  /** `<directories...>`, `[value]`, or null. */
  argument: string | null;
  /** First line of the description, sanitized, at most HELP_DESCRIPTION_MAX chars. */
  description: string;
}

export interface HelpSubcommand {
  name: string;
  aliases: string[];
  /** `[path]`, `<id|name>`, or null. */
  argument: string | null;
  description: string;
  /** The help itself marks it `[experimental]`. */
  experimental: boolean;
}

export type HelpParseState = 'ok' | 'truncated' | 'unparsed' | 'unavailable';

export interface HelpSurface {
  /** ok: parsed; truncated: limits hit (partial lists); unparsed: no section found; unavailable: no help captured. */
  state: HelpParseState;
  options: HelpOption[];
  subcommands: HelpSubcommand[];
}

// ---------------------------------------------------------------------------
// Resolved entries (IPC payload)
// ---------------------------------------------------------------------------

export interface LocalEvidence {
  /** Which list matched. */
  from: 'option' | 'subcommand';
  /** The help's own line (sanitized description), plain text. */
  description: string;
  argument: string | null;
  experimental: boolean;
}

export interface ResolvedCommand {
  id: string;
  agent: CommandAgent;
  kind: Exclude<CommandKind, 'termhub-action'>;
  category: CommandCategory;
  name: string;
  aliases: string[];
  syntax: string;
  /** null for a detected-undocumented entry (only the help line is known). */
  summary: LocalizedText | null;
  params: CommandParam[];
  example: string | null;
  /** null for a detected-undocumented entry. */
  source: CommandSource | null;
  docStatus: DocStatus;
  local: LocalStatus;
  localEvidence: LocalEvidence | null;
  versionCheck: VersionCheck;
  availability: CommandAvailability;
  minVersion: string | null;
  removedIn: string | null;
  /** Docs maturity, else the local help's `[experimental]` marker. */
  maturity: CommandMaturity | null;
  maturitySource: 'docs' | 'local-help' | null;
  conditions: CommandCondition[];
  effects: CommandEffectNote[];
  notes: LocalizedText[];
  related: string[];
}

export interface CommandsInstallation {
  status: 'available' | 'missing' | 'unsupported' | 'error';
  version: string | null;
  /** Absolute path of the executable when found (already shown in Settings › Agents). */
  path: string | null;
}

export interface CommandsListing {
  agent: CommandAgent;
  installation: CommandsInstallation;
  meta: CatalogMeta;
  help: { state: HelpParseState; options: number; subcommands: number };
  /**
   * True when the installed version differs from `localVersionAtVerification`
   * (or is unknown): the catalog may not reflect this version.
   */
  versionDrift: boolean;
  entries: ResolvedCommand[];
  /** Epoch ms of the detection the listing used. */
  checkedAt: number;
}

// ---------------------------------------------------------------------------
// IPC requests (strict)
// ---------------------------------------------------------------------------

export const CommandAgentSchema = z.enum(COMMAND_AGENTS);

/** `refresh` re-runs the Phase 5 detection (same `--version`/`--help` probes, nothing else). */
export const CommandsListRequestSchema = z.strictObject({
  agent: CommandAgentSchema,
  refresh: z.boolean().optional(),
});
export type CommandsListRequest = z.infer<typeof CommandsListRequestSchema>;
