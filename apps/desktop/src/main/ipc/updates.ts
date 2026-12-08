import { InvokeChannel, SetUpdatesEnabledRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Post-MVP update notice. No channel takes a URL or a command: the endpoint
 * and the release page prefix are fixed in Main, and nothing is opened or run.
 */
export function registerUpdateHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'updates'>): void {
  const { updates } = ctx;
  ipc.handleInvoke(InvokeChannel.UpdatesGetStatus, null, () => updates.status());
  ipc.handleInvoke(InvokeChannel.UpdatesCheckNow, null, () => updates.checkNow());
  ipc.handleInvoke(InvokeChannel.UpdatesSetEnabled, SetUpdatesEnabledRequestSchema, (req) => updates.setEnabled(req.enabled));
}
