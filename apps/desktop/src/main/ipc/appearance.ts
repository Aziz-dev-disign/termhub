import { BrowserWindow, dialog, type IpcMainInvokeEvent, type SaveDialogOptions } from 'electron';
import {
  DeleteCustomThemeRequestSchema,
  ExportThemeRequestSchema,
  InvokeChannel,
  SaveCustomThemeRequestSchema,
  SetGlobalAppearanceRequestSchema,
  SetProjectAppearanceRequestSchema,
  SetSessionAppearanceRequestSchema,
  SetTerminalBehaviorRequestSchema,
} from '@termhub/shared';
import { en } from '../i18n/en';
import type { ChooseSavePath } from '../services/appearance-service';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/**
 * Native save dialog attached to the calling window (sheet). The renderer
 * never supplies a path: the user picks it. `dialog.showSaveDialog` is looked
 * up at call time (e2e tests stub it, like showOpenDialog). `title` is in the
 * interface language (Settings lot 6).
 */
export function saveDialogFor(
  event: Pick<IpcMainInvokeEvent, 'sender'>,
  title: string = en.exportTheme.title,
): ChooseSavePath {
  return async (defaultFileName) => {
    const options: SaveDialogOptions = {
      title,
      defaultPath: defaultFileName,
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
  };
}

/**
 * Settings lot 2 — terminal appearance and behavior. Thin handlers: rules,
 * persistence and the `appearance:changed` broadcast live in AppearanceService.
 */
export function registerAppearanceHandlers(
  ipc: MainIpcRegistrar,
  ctx: Pick<AppContext, 'appearance' | 'language'>,
  chooseSavePath: (event: IpcMainInvokeEvent) => ChooseSavePath = (event) =>
    saveDialogFor(event, ctx.language.messages().exportTheme.title),
): void {
  const { appearance } = ctx;
  ipc.handleInvoke(InvokeChannel.AppearanceGetState, null, () => appearance.getState());
  ipc.handleInvoke(InvokeChannel.AppearanceSetGlobal, SetGlobalAppearanceRequestSchema, (req) => appearance.setGlobal(req));
  ipc.handleInvoke(InvokeChannel.AppearanceSetBehavior, SetTerminalBehaviorRequestSchema, (req) =>
    appearance.setBehavior(req),
  );
  ipc.handleInvoke(InvokeChannel.AppearanceSetProject, SetProjectAppearanceRequestSchema, (req) =>
    appearance.setProject(req),
  );
  ipc.handleInvoke(InvokeChannel.AppearanceSetSession, SetSessionAppearanceRequestSchema, (req) =>
    appearance.setSession(req),
  );
  ipc.handleInvoke(InvokeChannel.AppearanceSaveTheme, SaveCustomThemeRequestSchema, (req) => appearance.saveTheme(req));
  ipc.handleInvoke(InvokeChannel.AppearanceDeleteTheme, DeleteCustomThemeRequestSchema, (req) =>
    appearance.deleteTheme(req),
  );
  ipc.handleInvoke(InvokeChannel.AppearanceExportTheme, ExportThemeRequestSchema, (req, event) =>
    appearance.exportTheme(req, chooseSavePath(event)),
  );
}
