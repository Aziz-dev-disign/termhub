import { shell } from 'electron';
import {
  AckRequestSchema,
  AttachRequestSchema,
  DetachRequestSchema,
  InvokeChannel,
  KillSessionRequestSchema,
  OpenTerminalPathRequestSchema,
  ResizeRequestSchema,
  SendChannel,
  SessionInfoRequestSchema,
  WriteRequestSchema,
} from '@termhub/shared';
import type { AppContext } from '../services/app-context';
import { openTerminalPath, type TerminalPathOpenerDeps } from '../services/terminal-path-opener';
import { translateTerminalPath } from '../wsl/wsl-terminal-path';
import { toUserMessage } from './error-mapping';
import type { MainIpcRegistrar } from './index';

/**
 * Phase 4: `terminal:create-session` / `terminal:list-sessions` are removed
 * (sessions are created and listed through `sessions:*`).
 */
const defaultPathDeps: TerminalPathOpenerDeps = {
  openPath: (path) => shell.openPath(path),
  reveal: (path) => shell.showItemInFolder(path),
};

export function registerTerminalHandlers(
  ipc: MainIpcRegistrar,
  ctx: Pick<AppContext, 'terminal' | 'sessions'> & { wslRuntime?: AppContext['wslRuntime'] },
  pathDeps?: TerminalPathOpenerDeps,
): void {
  const { terminal, sessions } = ctx;
  // Windows: paths printed by a shell in WSL are Linux paths; Main maps them to Windows paths.
  const wslRuntime = ctx.wslRuntime ?? null;
  const deps: TerminalPathOpenerDeps =
    pathDeps ??
    (wslRuntime
      ? {
          ...defaultPathDeps,
          translate: (raw) => {
            const wsl = wslRuntime.peek();
            return wsl ? translateTerminalPath(raw, wsl) : null;
          },
        }
      : defaultPathDeps);

  // Cmd+click on a path in the output. Validated and made safe in Main: only
  // existing absolute paths; anything that could run is revealed, not opened.
  ipc.handleInvoke(InvokeChannel.TerminalOpenPath, OpenTerminalPathRequestSchema, (req) =>
    openTerminalPath(req.path, deps),
  );

  ipc.handleInvoke(InvokeChannel.TerminalAttach, AttachRequestSchema, (req, event) =>
    terminal.attach(event.sender, req),
  );

  ipc.handleInvoke(InvokeChannel.TerminalDetach, DetachRequestSchema, async (req, event) => {
    await terminal.detach(event.sender, req.clientId);
    return undefined;
  });

  // Owner-agnostic read of a managed session's live state.
  ipc.handleInvoke(InvokeChannel.TerminalGetSessionInfo, SessionInfoRequestSchema, (req) =>
    terminal.getSessionInfo(req.sessionName),
  );

  // Destructive: the schema requires `confirm: true` (the renderer must have
  // shown a confirmation). Non-managed names are refused by the schema and,
  // again, by the engine.
  // Goes through SessionService so that a linked record is marked
  // process_exited (works without the database too).
  ipc.handleInvoke(InvokeChannel.TerminalKillSession, KillSessionRequestSchema, async (req) => {
    await sessions.killTmuxSession(req.sessionName);
    return undefined;
  });

  // Fire-and-forget channels have no response: failures are reported to the
  // renderer through the `terminal:error` event.
  ipc.onSend(SendChannel.TerminalWrite, WriteRequestSchema, (req, event) => {
    try {
      terminal.write(event.sender, req);
    } catch (err) {
      terminal.reportError(event.sender, req.clientId, toUserMessage(err));
    }
  });

  ipc.onSend(SendChannel.TerminalResize, ResizeRequestSchema, (req, event) => {
    try {
      terminal.resize(event.sender, req);
    } catch (err) {
      terminal.reportError(event.sender, req.clientId, toUserMessage(err));
    }
  });

  // Flow control acks: unknown / foreign clients are ignored by the service.
  ipc.onSend(SendChannel.TerminalAck, AckRequestSchema, (req, event) => {
    terminal.ack(event.sender, req);
  });
}
