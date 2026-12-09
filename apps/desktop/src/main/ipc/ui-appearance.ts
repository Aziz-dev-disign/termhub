import { InvokeChannel, SetUiAppearanceRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Settings lot 4 — application appearance. Thin handlers: persistence, native
 * theme / window background and the `ui-appearance:changed` broadcast live in
 * UiAppearanceService.
 */
export function registerUiAppearanceHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'uiAppearance'>): void {
  const { uiAppearance } = ctx;
  ipc.handleInvoke(InvokeChannel.UiAppearanceGetState, null, () => uiAppearance.getState());
  ipc.handleInvoke(InvokeChannel.UiAppearanceSet, SetUiAppearanceRequestSchema, (req) => uiAppearance.set(req));
}
