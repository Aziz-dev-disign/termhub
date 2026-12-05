import { InvokeChannel } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

export function registerSystemHandlers(ipc: MainIpcRegistrar, ctx: AppContext): void {
  ipc.handleInvoke(InvokeChannel.SystemGetInfo, null, () => ctx.systemInfo.getInfo());
}
