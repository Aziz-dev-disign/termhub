import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TmuxHelper } from './tmux';

export const REPO_ROOT = path.resolve(__dirname, '..', '..');
export const APP_DIR = path.join(REPO_ROOT, 'apps', 'desktop');
export const MAIN_ENTRY = path.join(APP_DIR, 'out', 'main', 'index.js');

/**
 * Dedicated Electron user-data dir for this test run: isolates the
 * single-instance lock and app storage from a concurrent `npm run dev` or the
 * user's real TermHub. Shared across relaunches within the run on purpose.
 */
export const DEFAULT_USER_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-userdata-'));

/** File name of the SQLite metadata store inside the user-data dir (Phase 1). */
export const DB_FILE_NAME = 'termhub.db';

export interface LaunchOptions {
  /**
   * Explicit Electron user-data dir, e.g. to pre-seed or inspect
   * `<userData>/termhub.db`. Defaults to the per-run DEFAULT_USER_DATA_DIR.
   */
  userDataDir?: string;
  /**
   * Extra environment variables for the main process (e.g. a fake HOME).
   * TERMHUB_SYSTEM_LANGUAGES_FAKE defaults to DEFAULT_SYSTEM_LANGUAGES (the
   * machine's language never leaks in); pass it here to simulate another one.
   */
  env?: Record<string, string>;
  /**
   * Chromium locale (`--lang`), i.e. `navigator.languages`, used by the
   * renderer before Main answers. Defaults to DEFAULT_LOCALE.
   */
  lang?: string;
}

/** Settings lot 6: the fake macOS preferred languages of every test, unless overridden. */
export const DEFAULT_SYSTEM_LANGUAGES = 'en-US';
/** Settings lot 6: the Chromium locale of every test, unless overridden. */
export const DEFAULT_LOCALE = 'en-US';

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  /** The Electron user-data dir this instance runs with. */
  userDataDir: string;
  /** Main-process stdout/stderr, kept for diagnostics on failure. */
  logs: string[];
}

/**
 * Launch the built Electron app against an isolated tmux socket.
 * Requires `npm run build` beforehand (done by `npm run test:e2e`).
 */
export async function launchApp(socket: string, options: LaunchOptions = {}): Promise<LaunchedApp> {
  const userDataDir = options.userDataDir ?? DEFAULT_USER_DATA_DIR;
  if (!existsSync(MAIN_ENTRY)) {
    throw new Error(`Built app not found at ${MAIN_ENTRY}. Run \`npm run build\` first.`);
  }
  const app = await electron.launch({
    args: [APP_DIR, `--user-data-dir=${userDataDir}`, `--lang=${options.lang ?? DEFAULT_LOCALE}`],
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      TERMHUB_TMUX_SOCKET: socket,
      // Make sure a dev server URL from the outer shell can never leak in.
      ELECTRON_RENDERER_URL: '',
      // Settings lot 6: e2e never depends on the machine's language.
      TERMHUB_SYSTEM_LANGUAGES_FAKE: DEFAULT_SYSTEM_LANGUAGES,
      ...options.env,
    },
    timeout: 30_000,
  });
  const logs: string[] = [];
  const proc = app.process();
  proc.stdout?.on('data', (d: Buffer) => logs.push(`[main:out] ${d.toString()}`));
  proc.stderr?.on('data', (d: Buffer) => logs.push(`[main:err] ${d.toString()}`));

  const page = await app.firstWindow();
  page.on('console', (msg) => logs.push(`[renderer:${msg.type()}] ${msg.text()}`));
  page.on('pageerror', (err) => logs.push(`[renderer:pageerror] ${err.message}`));
  await page.waitForLoadState('domcontentloaded');
  return { app, page, userDataDir, logs };
}

/** Close the app (full quit) without throwing if it is already gone. */
export async function closeApp(launched: LaunchedApp | undefined): Promise<void> {
  if (!launched) return;
  try {
    await launched.app.close();
  } catch {
    // Already closed / crashed: nothing to do.
  }
}

/**
 * Terminal(s) of the SHOWN tab. Live tabs keep hidden xterms mounted, so a bare
 * `getByTestId('terminal-container')` also matches hidden tabs' terminals.
 */
export function shownTerminal(page: Page) {
  return page.locator('[data-testid="tab-panel"][data-shown="true"] [data-testid="terminal-container"]');
}

/** Element with `testId` inside the SHOWN tab panel (pane content: ended panel, restart button, picker...). */
export function inShownTab(page: Page, testId: string) {
  return page.locator(`[data-testid="tab-panel"][data-shown="true"] [data-testid="${testId}"]`);
}

export function terminalRows(page: Page) {
  return shownTerminal(page).locator('.xterm-rows');
}

/** Wait for the UI to report a usable tmux (status pill shows the version). */
export async function waitForReady(page: Page): Promise<void> {
  await expect(page.getByTestId('status-pill')).toContainText(/tmux \d+\.\d+/, { timeout: 15_000 });
}

/** Wait until the session's shell has drawn something (prompt) in its pane. */
export async function waitForShell(tmux: TmuxHelper, session: string): Promise<void> {
  await expect
    .poll(async () => (await tmux.capturePane(session)).trim().length, {
      message: `shell prompt should be drawn in ${session}`,
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  // Give interactive shells (zle, plugins) a moment to finish initialising.
  await new Promise((r) => setTimeout(r, 500));
}

/** Focus the terminal and type a command followed by Enter. */
export async function runInTerminal(page: Page, command: string): Promise<void> {
  await shownTerminal(page).click();
  await page.keyboard.type(command, { delay: 5 });
  await page.keyboard.press('Enter');
}
