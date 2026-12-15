/**
 * Claude Code command catalog (static data, T2). Written from the official
 * Markdown pages read on 2026-12-15 and compared with the top-level
 * `claude --help` of Claude Code 2.1.345. Summaries are our own words.
 * Validated by schema.ts (test: commands-catalog.test.ts).
 */
import type { AgentCatalog } from '@termhub/shared/commands';
import { CLAUDE_CODE_CLI_ENTRIES } from './claude-code-cli';
import { CLAUDE_CODE_SESSION_ENTRIES } from './claude-code-session';

export const CLAUDE_CODE_CATALOG: AgentCatalog = {
  meta: {
    agent: 'claude-code',
    verifiedOn: '2026-12-15',
    localVersionAtVerification: '2.1.345',
    docs: [
      {
        url: 'https://code.claude.com/docs/en/cli-reference',
        title: 'CLI reference',
        verifiedOn: '2026-12-15',
        docVersion: null,
        sha256: 'd2085dccb7837cbd82b859204517c956389978afbd0a3123b6aa24c15cecefcc',
        gaps: [],
      },
      {
        url: 'https://code.claude.com/docs/en/commands',
        title: 'Commands',
        verifiedOn: '2026-12-15',
        docVersion: null,
        sha256: '73967ce89c367ecff90fdfaad38f568d115bc69969a48d68f546bc7218f67cdb',
        gaps: [],
      },
    ],
  },
  entries: [...CLAUDE_CODE_CLI_ENTRIES, ...CLAUDE_CODE_SESSION_ENTRIES],
};
