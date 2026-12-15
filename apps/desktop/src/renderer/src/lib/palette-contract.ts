/**
 * Agent Intelligence phase 5 — Intelligent Command Palette (frozen contract, Tech Lead).
 *
 * The palette (Cmd+K) extends its existing registers; it never creates a
 * second catalog or index. Everything here is pure data and pure functions
 * (relative imports only: unit-tested without the `@renderer` alias).
 *
 * Non-negotiable: selecting a result NEVER runs a command, types into a
 * terminal, opens a URL or triggers a TermHub action it was not already
 * allowed to (existing `action` entries keep their behaviour). New kinds only
 * NAVIGATE (open the sheet / the settings section) or COPY (agent commands).
 */
import type { CommandAvailability, DocStatus } from '@termhub/shared';

// ---------------------------------------------------------------------------
// Kinds, sources, verification
// ---------------------------------------------------------------------------

/** Existing kinds first, then the Phase 5 kinds. */
export type PaletteKind =
  | 'session'
  | 'unlinked'
  | 'project'
  | 'action'
  | 'settings-section'
  | 'agent-command'
  | 'skill';

/** Order of the kinds at equal score and in the empty-query listing. */
export const PALETTE_KIND_ORDER: Record<PaletteKind, number> = {
  session: 0,
  unlinked: 1,
  project: 2,
  action: 3,
  'settings-section': 4,
  'agent-command': 5,
  skill: 6,
};

/**
 * Where a result comes from (shown on every row):
 * - termhub: TermHub's own record or action;
 * - tmux: a tmux session found on the dedicated server;
 * - official-docs: the official documentation (catalog entry documented or documented as removed);
 * - local-help: only the installed CLI's top-level help (or docs of unknown status);
 * - local-file: a skill file on this Mac.
 */
export const PALETTE_SOURCES = ['termhub', 'tmux', 'official-docs', 'local-help', 'local-file'] as const;
export type PaletteSource = (typeof PALETTE_SOURCES)[number];

/**
 * Verification of an agent command. Five distinct states (never grouped),
 * each with its own text label AND a reason taken from the Phase 3 rules:
 * - verified: documented officially;
 * - unverified: not documented officially (seen only in the local help, or documentation status unknown);
 * - version-unconfirmed: the installed version could not be read, so the version rules cannot be applied;
 * - removed: documented as removed;
 * - requires-newer: documented, but needs a newer version than the installed one.
 * `not-applicable` is for every other kind.
 */
export const PALETTE_VERIFICATIONS = ['verified', 'unverified', 'version-unconfirmed', 'removed', 'requires-newer', 'not-applicable'] as const;
export type PaletteVerification = (typeof PALETTE_VERIFICATIONS)[number];

/**
 * Precedence: removed > requires-newer > version-unconfirmed > unverified
 * (docStatus not-documented / unknown) > verified. A documented entry that is
 * absent from the local help stays `verified` (Phase 3: not detected locally
 * never means unavailable); its availability wording is the row's detail.
 */
export function verificationOf(entry: { availability: CommandAvailability; docStatus: DocStatus }): PaletteVerification {
  if (entry.availability === 'removed' || entry.docStatus === 'removed') return 'removed';
  if (entry.availability === 'requires-newer') return 'requires-newer';
  if (entry.availability === 'version-unconfirmed') return 'version-unconfirmed';
  if (entry.docStatus === 'not-documented' || entry.docStatus === 'unknown') return 'unverified';
  return 'verified';
}

/** Source of an agent command (see PALETTE_SOURCES). */
export function sourceOfCommand(entry: { docStatus: DocStatus }): PaletteSource {
  return entry.docStatus === 'documented' || entry.docStatus === 'removed' ? 'official-docs' : 'local-help';
}

// ---------------------------------------------------------------------------
// Load states (never infer "not loaded" from "empty")
// ---------------------------------------------------------------------------

/** idle = never requested; loading = request in flight; loaded = answered (even with an empty list); error. */
export type PaletteLoadState = 'idle' | 'loading' | 'loaded' | 'error';

/** The stores' own `status` ('ready' = answered). */
export function loadStateOf(status: 'idle' | 'loading' | 'ready' | 'error'): PaletteLoadState {
  return status === 'ready' ? 'loaded' : status;
}

/**
 * What to do when the palette opens (or the selected project changes) for one
 * source. Never a second read while one is running, never a repeat after a
 * completed read; an error is retried ONCE per opening.
 */
export function shouldLoad(state: PaletteLoadState, retriedThisOpening: boolean): boolean {
  if (state === 'idle') return true;
  if (state === 'error') return !retriedThisOpening;
  return false;
}

// ---------------------------------------------------------------------------
// Query: scope prefixes, caps
// ---------------------------------------------------------------------------

/**
 * - all: normal search over every kind;
 * - in-session: `/…` — in-session agent commands (slash commands, skills,
 *   workflows) and local skills only;
 * - options: `-…` / `--…` — CLI options only.
 */
export type PaletteScope = 'all' | 'in-session' | 'options';

export interface ParsedPaletteQuery {
  scope: PaletteScope;
  /** The query to rank, prefix removed. The copied syntax is never touched. */
  text: string;
}

/** Total results shown, after ranking and caps. */
export const PALETTE_TOTAL_LIMIT = 50;
/** Per-kind caps, applied AFTER ranking and only without a scope prefix. Exact matches are exempt. */
export const PALETTE_KIND_CAPS: Partial<Record<PaletteKind, number>> = {
  'agent-command': 6,
  skill: 6,
};

/**
 * `/compact` -> in-session, text `compact`; `--add-dir` / `-p` -> options,
 * text `add-dir` / `p`; anything else -> all, text unchanged (trimmed).
 * Only a leading prefix counts: `a/b` and `x-y` are normal text.
 */
export function parsePaletteQuery(query: string): ParsedPaletteQuery {
  const trimmed = query.trim();
  if (trimmed.startsWith('/')) return { scope: 'in-session', text: trimmed.replace(/^\/+/, '').trim() };
  if (trimmed.startsWith('-')) return { scope: 'options', text: trimmed.replace(/^-+/, '').trim() };
  return { scope: 'all', text: trimmed };
}

/** Agent-command kinds typed INSIDE the agent's session (Phase 3 `IN_SESSION_KINDS`). */
export const IN_SESSION_COMMAND_KINDS = ['slash-command', 'skill', 'workflow'] as const;
