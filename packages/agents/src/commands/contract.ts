/**
 * Agent Intelligence phase 3 — command engine contract (frozen, Tech Lead).
 * Pure Node, no Electron, no I/O: everything here is a pure function of the
 * static catalog, the Phase 5 detection result and the captured help text.
 */
import type {
  AgentCatalog,
  CommandsInstallation,
  HelpSurface,
  ResolvedCommand,
} from '@termhub/shared/commands';

/**
 * Parses an already captured top-level `--help` (commander for Claude, clap
 * for Codex). Untrusted plain text: ANSI/control characters removed, size,
 * line count, line length and item count bounded (HELP_PARSE_* constants).
 * Never throws. `null` → state `unavailable`.
 */
export type ParseHelp = (text: string | null) => HelpSurface;

/**
 * Compares two CLI versions (`2.1.345`, `0.174.0-alpha.17`), semver order
 * (a prerelease sorts before its release; numeric prerelease ids numerically).
 * Returns null if either is not a version.
 */
export type CompareVersions = (a: string, b: string) => -1 | 0 | 1 | null;

export interface ResolveInput {
  catalog: AgentCatalog;
  installation: CommandsInstallation;
  /** Parsed help of the installed CLI (state `unavailable` when none). */
  help: HelpSurface;
}

export interface ResolveOutput {
  /** Catalog entries (resolved, catalog order) followed by detected-undocumented entries (help order). */
  entries: ResolvedCommand[];
  /** Installed version unknown or different from meta.localVersionAtVerification. */
  versionDrift: boolean;
}

/**
 * Resolves each entry's two dimensions and the derived availability (rules in
 * shared/commands.ts `COMMAND_AVAILABILITIES`). Help items that no catalog
 * entry matches (by `helpMatch`, name or alias) become `detected-undocumented`
 * entries with ids `cc.local.opt.<slug>` / `cx.local.cmd.<slug>`. Help-only
 * entries never claim documentation; catalog entries absent from the help are
 * `not-detected-locally`, never "unavailable".
 */
export type ResolveCatalog = (input: ResolveInput) => ResolveOutput;
