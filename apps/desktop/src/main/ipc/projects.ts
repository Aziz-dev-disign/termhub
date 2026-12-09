import { stat } from 'node:fs/promises';
import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron';
import {
  CreateProjectRequestSchema,
  DeleteProjectRequestSchema,
  InvokeChannel,
  PickDirectoryRequestSchema,
  ProjectIdRequestSchema,
  RelocateProjectRequestSchema,
  UpdateProjectRequestSchema,
  type PickDirectoryResult,
} from '@termhub/shared';
import type { MainMessages } from '../i18n';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/** Folder picker options, in the interface language at the time it opens (Settings lot 6). */
export function pickDirectoryOptions(m: MainMessages['pickDirectory'], defaultPath?: string): OpenDialogOptions {
  return {
    title: m.title,
    buttonLabel: m.button,
    properties: ['openDirectory', 'createDirectory'],
    ...(defaultPath ? { defaultPath } : {}),
  };
}

/** Phase 4: the picker opens in `defaultPath` only when it is an existing directory. */
export async function existingDirectory(path: string | undefined): Promise<string | undefined> {
  if (path === undefined) return undefined;
  try {
    return (await stat(path)).isDirectory() ? path : undefined;
  } catch {
    return undefined;
  }
}

/** Thin handlers: business rules live in ProjectService / SessionService. */
export function registerProjectHandlers(
  ipc: MainIpcRegistrar,
  ctx: Pick<AppContext, 'projects' | 'sessions' | 'language'>,
): void {
  const { projects, sessions, language } = ctx;

  ipc.handleInvoke(InvokeChannel.ProjectsList, null, () => projects.list());

  ipc.handleInvoke(
    InvokeChannel.ProjectsPickDirectory,
    PickDirectoryRequestSchema,
    async (req, event): Promise<PickDirectoryResult> => {
      // No point in picking a folder that cannot be saved.
      projects.assertAvailable();
      const defaultPath = await existingDirectory(req?.defaultPath);
      const options = pickDirectoryOptions(language.messages().pickDirectory, defaultPath);
      // Sheet attached to the calling window. The selected path is returned
      // raw: create/relocate/sessions validate and canonicalize it.
      // `dialog.showOpenDialog` is looked up at call time (e2e tests stub it).
      const window = BrowserWindow.fromWebContents(event.sender);
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      const path = result.filePaths[0];
      if (result.canceled || path === undefined) return { canceled: true };
      return { canceled: false, path };
    },
  );

  ipc.handleInvoke(InvokeChannel.ProjectsCreate, CreateProjectRequestSchema, (req) => projects.create(req));
  ipc.handleInvoke(InvokeChannel.ProjectsUpdate, UpdateProjectRequestSchema, (req) => projects.update(req));
  ipc.handleInvoke(InvokeChannel.ProjectsRelocate, RelocateProjectRequestSchema, (req) => projects.relocate(req));
  // Reconciled first, in the session queue, so that live counts are real.
  // Broadcast afterwards: the project (and its session metadata) changed
  // outside the renderer that asked, e.g. another window or the API.
  ipc.handleInvoke(InvokeChannel.ProjectsDelete, DeleteProjectRequestSchema, async (req) => {
    const result = await sessions.withReconciled(() => projects.delete(req));
    sessions.notifyChanged();
    return result;
  });
  ipc.handleInvoke(InvokeChannel.ProjectsListSessions, ProjectIdRequestSchema, (req) =>
    sessions.listByProject(req.projectId),
  );
}
