/**
 * Agent Intelligence phase 3 — Agent Command Center engine (public API).
 * Pure functions over the static catalogs; nothing here runs a process.
 */
import type { AgentCatalog, CommandAgent } from '@termhub/shared/commands';
import { CLAUDE_CODE_CATALOG } from './catalog/claude-code';
import { CODEX_CATALOG } from './catalog/codex';

export { CLAUDE_CODE_CATALOG } from './catalog/claude-code';
export { CODEX_CATALOG } from './catalog/codex';
export { AgentCatalogSchema, CatalogEntrySchema, isAllowedDocUrl, validateCatalog } from './catalog/schema';
export { parseHelp, sanitizeHelpText } from './help-parse';
export { compareVersions } from './version';
export { resolveCatalog } from './resolve';
export type * from './contract';

const CATALOGS: Record<CommandAgent, AgentCatalog> = {
  'claude-code': CLAUDE_CODE_CATALOG,
  codex: CODEX_CATALOG,
};

/** The static catalog of an agent (validated by the unit tests, not at runtime). */
export function getCommandCatalog(agent: CommandAgent): AgentCatalog {
  return CATALOGS[agent];
}
