import {
  DeleteTerminalArtImageRequestSchema,
  GetRenderedTerminalArtRequestSchema,
  ImportTerminalArtImageRequestSchema,
  InvokeChannel,
  TerminalArtPreferencesSchema,
} from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import type { MainIpcRegistrar } from './index';

/** Phase 12 — Terminal Art (background ASCII art, v1 reduced scope). Thin handlers: rules live in TerminalArtService. */
export function registerTerminalArtHandlers(ipc: MainIpcRegistrar, ctx: Pick<AppContext, 'terminalArt'>): void {
  const { terminalArt } = ctx;
  ipc.handleInvoke(InvokeChannel.TerminalArtGetPreferences, null, () => terminalArt.getPreferences());
  ipc.handleInvoke(InvokeChannel.TerminalArtSetPreferences, TerminalArtPreferencesSchema, (req) =>
    terminalArt.setPreferences(req),
  );
  ipc.handleInvoke(InvokeChannel.TerminalArtListImages, null, () => terminalArt.listImages());
  ipc.handleInvoke(InvokeChannel.TerminalArtImportImage, ImportTerminalArtImageRequestSchema, (req) =>
    terminalArt.importImage(req),
  );
  ipc.handleInvoke(InvokeChannel.TerminalArtDeleteImage, DeleteTerminalArtImageRequestSchema, (req) =>
    terminalArt.deleteImage(req),
  );
  ipc.handleInvoke(InvokeChannel.TerminalArtGetRendered, GetRenderedTerminalArtRequestSchema, (req) =>
    terminalArt.getRendered(req),
  );
}
