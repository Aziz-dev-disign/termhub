import { CommandsListRequestSchema, InvokeChannel } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Agent Intelligence phase 3: READ-ONLY Agent Command Center. One channel,
 * `commands:list`, whose strict request names an agent (claude-code | codex)
 * and an optional detection refresh: never a command, a path or a URL. There
 * is deliberately no channel that runs, inserts or opens anything.
 */
export function registerCommandsHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'commands'>): void {
  const { commands } = ctx;
  ipc.handleInvoke(InvokeChannel.CommandsList, CommandsListRequestSchema, (req) => commands.list(req));
}
