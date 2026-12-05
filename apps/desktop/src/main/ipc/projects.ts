import { BrowserWindow, dialog, type OpenDialogOptions } from 'electron';
import {
  CreateProjectRequestSchema,
  DeleteProjectRequestSchema,
  InvokeChannel,
  ProjectIdRequestSchema,
  RelocateProjectRequestSchema,
  UpdateProjectRequestSchema,
  type PickDirectoryResult,
} from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

const PICK_DIRECTORY_OPTIONS: OpenDialogOptions = {
  title: 'Choose a project folder',
  buttonLabel: 'Choose',
  properties: ['openDirectory', 'createDirectory'],
};

/** Thin handlers: business rules live in ProjectService. */
export function registerProjectHandlers(ipc: MainIpcRegistrar, ctx: AppContext): void {
  const { projects } = ctx;

  ipc.handleInvoke(InvokeChannel.ProjectsList, null, () => projects.list());

  ipc.handleInvoke(InvokeChannel.ProjectsPickDirectory, null, async (_input, event): Promise<PickDirectoryResult> => {
    // No point in picking a folder that cannot be saved.
    projects.assertAvailable();
    // Sheet attached to the calling window. The selected path is returned
    // raw: create/relocate validate and canonicalize it.
    const window = BrowserWindow.fromWebContents(event.sender);
    const result = window
      ? await dialog.showOpenDialog(window, PICK_DIRECTORY_OPTIONS)
      : await dialog.showOpenDialog(PICK_DIRECTORY_OPTIONS);
    const path = result.filePaths[0];
    if (result.canceled || path === undefined) return { canceled: true };
    return { canceled: false, path };
  });

  ipc.handleInvoke(InvokeChannel.ProjectsCreate, CreateProjectRequestSchema, (req) => projects.create(req));
  ipc.handleInvoke(InvokeChannel.ProjectsUpdate, UpdateProjectRequestSchema, (req) => projects.update(req));
  ipc.handleInvoke(InvokeChannel.ProjectsRelocate, RelocateProjectRequestSchema, (req) => projects.relocate(req));
  ipc.handleInvoke(InvokeChannel.ProjectsDelete, DeleteProjectRequestSchema, (req) => projects.delete(req));
  ipc.handleInvoke(InvokeChannel.ProjectsListSessions, ProjectIdRequestSchema, (req) =>
    projects.listSessions(req.projectId),
  );
}
