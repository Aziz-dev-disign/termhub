/**
 * Phase 9 (resilience) E2E helpers: renderer crash from the Electron main
 * context, renderer load counter, stub of the native "Reload / Quit" message
 * box, and the processes of one Electron instance (found by its unique
 * user-data dir) for crash cleanup.
 *
 * Everything is per app instance (no global test state): parallel-safe.
 */
import { expect, type ElectronApplication } from '@playwright/test';
import { psRows, type PsRow } from './workspace';

/** Shape of the test-only globals installed in the MAIN process by these helpers. */
interface MainTestGlobals {
  __termhubLoads?: number;
  __termhubDialogCalls?: Array<{ buttons: string[]; type: string | undefined; message: string }>;
}

/**
 * Counts `did-finish-load` of the main window from now on (Main side).
 * A crash-triggered reload is observed here: the Playwright page of a crashed
 * renderer cannot be evaluated until the reload is done.
 */
export async function watchLoads(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as MainTestGlobals;
    g.__termhubLoads = 0;
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('no window');
    win.webContents.on('did-finish-load', () => {
      g.__termhubLoads = (g.__termhubLoads ?? 0) + 1;
    });
  });
}

export async function loadCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => (globalThis as unknown as MainTestGlobals).__termhubLoads ?? -1);
}

export async function waitForLoads(app: ElectronApplication, n: number, timeout = 20_000): Promise<void> {
  await expect
    .poll(() => loadCount(app).catch(() => -1), { message: `renderer should have reloaded ${n} time(s)`, timeout })
    .toBe(n);
}

/** Forcefully crashes the main window's renderer process (real crash, from Main). */
export async function crashRenderer(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('no window');
    win.webContents.forcefullyCrashRenderer();
  });
}

/**
 * Replaces `dialog.showMessageBox` in Main: every call is recorded and
 * answered with `response` (0 = first button). Native dialogs cannot be
 * driven by Playwright.
 */
export async function stubMessageBox(app: ElectronApplication, response: number): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    const g = globalThis as unknown as MainTestGlobals;
    g.__termhubDialogCalls = [];
    const stub = async (...args: unknown[]) => {
      const options = (args.length > 1 ? args[1] : args[0]) as { buttons?: string[]; type?: string; message?: string };
      g.__termhubDialogCalls?.push({
        buttons: options.buttons ?? [],
        type: options.type,
        message: options.message ?? '',
      });
      return { response: answer, checkboxChecked: false };
    };
    dialog.showMessageBox = stub as typeof dialog.showMessageBox;
  }, response);
}

export async function messageBoxCalls(
  app: ElectronApplication,
): Promise<Array<{ buttons: string[]; type: string | undefined; message: string }>> {
  return app.evaluate(() => (globalThis as unknown as MainTestGlobals).__termhubDialogCalls ?? []);
}

// ---------------------------------------------------------------------------
// Renderer driven from Main
//
// Playwright marks a Page whose renderer crashed as crashed FOREVER ("Target
// crashed"), even after webContents.reload() brings up a new renderer in the
// same target. After a crash the renderer is therefore inspected with
// webContents.executeJavaScript and driven with real input events
// (sendInputEvent / insertText), all from the Electron main context.
// ---------------------------------------------------------------------------

/** Evaluates `expression` in the main window's CURRENT renderer (JSON-serialisable result). */
export async function rendererEval<T>(app: ElectronApplication, expression: string): Promise<T> {
  return app.evaluate(async ({ BrowserWindow }, code) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win || win.webContents.isDestroyed()) throw new Error('no window');
    return (await win.webContents.executeJavaScript(code, true)) as unknown;
  }, expression) as Promise<T>;
}

export interface RendererPaneInfo {
  state: string;
  active: boolean;
  /** Text of the rendered xterm rows (nbsp normalised). */
  text: string;
  /** Centre of the terminal container in CSS pixels (null when not rendered). */
  center: { x: number; y: number } | null;
}

/** Pane showing `sessionId` in the current renderer, or null. */
export async function rendererPane(app: ElectronApplication, sessionId: string): Promise<RendererPaneInfo | null> {
  const selector = JSON.stringify(`[data-testid="pane"][data-session-id="${sessionId}"]`);
  return rendererEval<RendererPaneInfo | null>(
    app,
    `(() => {
      const pane = document.querySelector(${selector});
      if (!pane) return null;
      const term = pane.querySelector('[data-testid="terminal-container"]');
      const rows = term ? term.querySelector('.xterm-rows') : null;
      const r = term ? term.getBoundingClientRect() : null;
      return {
        state: pane.getAttribute('data-pane-state') || '',
        active: pane.getAttribute('data-active') === 'true',
        text: rows ? (rows.textContent || '').replace(/\u00a0/g, ' ') : '',
        center: r && r.width > 0 ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null,
      };
    })()`,
  );
}

/** Status pill text of the current renderer ('' while loading). */
export async function rendererStatusPill(app: ElectronApplication): Promise<string> {
  return rendererEval<string>(
    app,
    `(() => { const el = document.querySelector('[data-testid="status-pill"]'); return el ? el.textContent || '' : ''; })()`,
  );
}

/** Real left click (mouse events through Chromium input) at CSS pixel coordinates. */
export async function rendererClick(app: ElectronApplication, x: number, y: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, p) => {
      const wc = BrowserWindow.getAllWindows()[0]?.webContents;
      if (!wc) throw new Error('no window');
      wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
      wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    },
    { x, y },
  );
}

/** Types `text` into the focused element, then presses Enter (real input events). */
export async function rendererTypeLine(app: ElectronApplication, text: string): Promise<void> {
  await app.evaluate(async ({ BrowserWindow }, t) => {
    const wc = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!wc) throw new Error('no window');
    await wc.insertText(t);
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
    wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  }, text);
}

/** Every process of ONE Electron instance (main + helpers): they all carry its unique `--user-data-dir`. */
export async function instanceProcesses(userDataDir: string): Promise<PsRow[]> {
  const flag = `--user-data-dir=${userDataDir}`;
  return (await psRows()).filter((r) => r.command.includes(flag));
}

/** SIGKILL whatever is left of one Electron instance (crash-test cleanup only). */
export async function killInstance(userDataDir: string): Promise<void> {
  for (const r of await instanceProcesses(userDataDir)) {
    try {
      process.kill(r.pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** Wait until a process has exited (polling `kill(pid, 0)`). */
export async function waitForExit(isAlive: () => boolean, message: string, timeout = 15_000): Promise<void> {
  await expect.poll(() => isAlive(), { message, timeout }).toBe(false);
}
