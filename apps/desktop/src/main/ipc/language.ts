import { InvokeChannel, SetLanguageRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Settings lot 6 — interface language. Thin handlers: persistence, the native
 * menu rebuild and the `language:changed` broadcast live in LanguageService.
 */
export function registerLanguageHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'language'>): void {
  const { language } = ctx;
  ipc.handleInvoke(InvokeChannel.LanguageGetState, null, () => language.getState());
  ipc.handleInvoke(InvokeChannel.LanguageSet, SetLanguageRequestSchema, (req) => language.set(req));
}
