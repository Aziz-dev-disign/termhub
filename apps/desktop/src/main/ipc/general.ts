import { shell } from 'electron';
import { InvokeChannel, SetGeneralPreferencesRequestSchema, SetLaunchAtLoginRequestSchema } from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * System Settings > General > Login Items. Fixed constant: the renderer never
 * supplies a URL (CLAUDE.md §7).
 */
export const LOGIN_ITEMS_SETTINGS_URL = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension';

/** `shell.openExternal` looked up at call time (e2e tests stub it). */
const defaultOpenExternal = (url: string): Promise<void> => shell.openExternal(url);

/**
 * Settings lot 3 — General. Thin handlers: rules, persistence and the
 * `general:changed` broadcast live in GeneralService.
 */
export function registerGeneralHandlers(
  ipc: MainIpcRegistrar,
  ctx: Pick<AppContext, 'general'>,
  openExternal: (url: string) => Promise<void> = defaultOpenExternal,
): void {
  const { general } = ctx;
  ipc.handleInvoke(InvokeChannel.GeneralGetState, null, () => general.getState());
  ipc.handleInvoke(InvokeChannel.GeneralSetPreferences, SetGeneralPreferencesRequestSchema, (req) =>
    general.setPreferences(req),
  );
  ipc.handleInvoke(InvokeChannel.GeneralSetLaunchAtLogin, SetLaunchAtLoginRequestSchema, (req) =>
    general.setLaunchAtLogin(req),
  );
  ipc.handleInvoke(InvokeChannel.GeneralOpenLoginItemsSettings, null, async () => {
    await openExternal(LOGIN_ITEMS_SETTINGS_URL);
    return { opened: true as const };
  });
}
