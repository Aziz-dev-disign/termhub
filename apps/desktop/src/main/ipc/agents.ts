import { ClaudeUsageRequestSchema, InvokeChannel, ListAgentsRequestSchema, OpenAgentDocsRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Phase 5 — agent registry. Thin handlers: rules live in AgentService.
 * `agents:open-docs` never takes a URL from the renderer (fixed in Main).
 * Phase 11 — `agents:claude-usage`: rules live in ClaudeUsageService.
 */
export function registerAgentHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'agents' | 'claudeUsage'>): void {
  const { agents, claudeUsage } = ctx;
  ipc.handleInvoke(InvokeChannel.AgentsList, ListAgentsRequestSchema, (req) =>
    agents.list({ refresh: req?.refresh === true }),
  );
  ipc.handleInvoke(InvokeChannel.AgentsOpenDocs, OpenAgentDocsRequestSchema, async (req) => {
    await agents.openDocs(req.agentType);
    return undefined;
  });
  ipc.handleInvoke(InvokeChannel.AgentsClaudeUsage, ClaudeUsageRequestSchema, (req) => claudeUsage.status(req));
}
