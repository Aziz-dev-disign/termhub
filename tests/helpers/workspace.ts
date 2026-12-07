/**
 * Phase 6 (Workspace) E2E helpers: tab / pane locators, real tmux client
 * inspection (per session, with sizes and control-mode flag), the native
 * "Close Pane" menu item, sessions created through the real API, and direct
 * access to `workspace_state.layout_config` while the app is CLOSED.
 */
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TermHubSession, WorkspaceLayout } from '../../packages/shared/src/ipc';
import { dbFileOf, readRows, unwrap } from './projects';
import { refreshSessions, sessionsApi } from './sessions';
import type { TmuxHelper } from './tmux';

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------

export const tabs = (page: Page): Locator => page.getByTestId('tab');
export const activeTab = (page: Page): Locator => page.locator('[data-testid="tab"][data-active="true"]');
/**
 * Live tabs: the LIVE_WORKSPACE_TABS most recently shown tabs stay mounted
 * (hidden ones `visibility:hidden` + inert) inside `tab-panel` elements.
 * `panes` / `activePane` / `attachedPanes` are scoped to the SHOWN tab panel
 * (what the user sees, as before live tabs); `allPanes` includes hidden live tabs.
 */
export const SHOWN_PANEL = '[data-testid="tab-panel"][data-shown="true"]';
export const tabPanels = (page: Page): Locator => page.getByTestId('tab-panel');
export const shownPanel = (page: Page): Locator => page.locator(SHOWN_PANEL);
export const tabPanel = (page: Page, tabId: string): Locator =>
  page.locator(`[data-testid="tab-panel"][data-tab-id="${tabId}"]`);
export const panes = (page: Page): Locator => page.locator(`${SHOWN_PANEL} [data-testid="pane"]`);
export const allPanes = (page: Page): Locator => page.getByTestId('pane');
/** Split dividers of the SHOWN tab. */
export const dividers = (page: Page): Locator => page.locator(`${SHOWN_PANEL} [data-testid="pane-divider"]`);
export const activePane = (page: Page): Locator => page.locator(`${SHOWN_PANEL} [data-testid="pane"][data-active="true"]`);
export const paneBySession = (page: Page, sessionId: string): Locator =>
  page.locator(`[data-testid="pane"][data-session-id="${sessionId}"]`);
export const paneByTmux = (page: Page, tmuxName: string): Locator =>
  page.locator(`[data-testid="pane"][data-tmux-name="${tmuxName}"]`);
export const attachedPanes = (page: Page): Locator =>
  page.locator(`${SHOWN_PANEL} [data-testid="pane"][data-pane-state="attached"]`);
/** Attached panes of every live tab (shown or hidden). */
export const allAttachedPanes = (page: Page): Locator => page.locator('[data-testid="pane"][data-pane-state="attached"]');
export const paneRows = (pane: Locator): Locator => pane.getByTestId('terminal-container').locator('.xterm-rows');

/** Text of each rendered xterm row of a pane (trimmed), top to bottom. */
export async function paneRowLines(pane: Locator): Promise<string[]> {
  return paneRows(pane)
    .locator(':scope > div')
    .evaluateAll((els) => els.map((e) => ((e as unknown as { textContent: string | null }).textContent ?? '').trim()));
}

/** Sidebar-scoped project-session-item (the id is also used in the project view panel). */
export const sidebarProjectSessionItem = (page: Page, sessionId: string): Locator =>
  page.locator(`[data-testid="sidebar"] [data-testid="project-session-item"][data-session-id="${sessionId}"]`);

export function pickerItem(page: Page, sessionId: string): Locator {
  return page.locator(`[data-testid="pane-session-picker-item"][data-session-id="${sessionId}"]`);
}

/** Pick `sessionId` in the (single) visible empty-pane picker and wait until its pane is attached. */
export async function pickInPicker(page: Page, sessionId: string): Promise<void> {
  await expect(page.getByTestId('pane-session-picker')).toBeVisible();
  await pickerItem(page, sessionId).click();
  await expect(paneBySession(page, sessionId)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
}

/** Tab ids in DOM order. */
export async function tabIds(page: Page): Promise<string[]> {
  return tabs(page).evaluateAll((els) =>
    els.map((e) => (e as unknown as { getAttribute(n: string): string | null }).getAttribute('data-tab-id') ?? ''),
  );
}

export interface PaneInfo {
  paneId: string;
  active: boolean;
  sessionId: string;
  tmuxName: string;
  clientId: string;
  state: string;
  width: number;
  height: number;
}

/** Attributes + on-screen size of every pane of the SHOWN tab. */
export async function paneInfos(page: Page): Promise<PaneInfo[]> {
  return paneInfosOf(panes(page));
}

/** Same as `paneInfos` for every mounted pane (shown tab + hidden live tabs). */
export async function allPaneInfos(page: Page): Promise<PaneInfo[]> {
  return paneInfosOf(allPanes(page));
}

async function paneInfosOf(locator: Locator): Promise<PaneInfo[]> {
  return locator.evaluateAll((els) =>
    els.map((e) => {
      const el = e as unknown as {
        getAttribute(n: string): string | null;
        getBoundingClientRect(): { width: number; height: number };
      };
      const r = el.getBoundingClientRect();
      return {
        paneId: el.getAttribute('data-pane-id') ?? '',
        active: el.getAttribute('data-active') === 'true',
        sessionId: el.getAttribute('data-session-id') ?? '',
        tmuxName: el.getAttribute('data-tmux-name') ?? '',
        clientId: el.getAttribute('data-client-id') ?? '',
        state: el.getAttribute('data-pane-state') ?? '',
        width: r.width,
        height: r.height,
      };
    }),
  );
}

/** Click inside a pane (activates it; focuses its terminal when attached). */
export async function focusPane(pane: Locator): Promise<void> {
  const term = pane.getByTestId('terminal-container');
  if ((await term.count()) > 0) await term.click();
  else await pane.click();
  await expect(pane).toHaveAttribute('data-active', 'true');
}

/** Type a command into a pane's terminal followed by Enter. */
export async function typeInPane(page: Page, pane: Locator, command: string): Promise<void> {
  await focusPane(pane);
  await page.keyboard.type(command, { delay: 5 });
  await page.keyboard.press('Enter');
}

// ---------------------------------------------------------------------------
// Real tmux clients
// ---------------------------------------------------------------------------

export interface TmuxClient {
  name: string;
  session: string;
  width: number;
  /**
   * tmux 3.8 leaves `#{client_height}` EMPTY for control-mode clients: this is
   * the height of the session's window, which equals the client height when
   * the session has a single client (always the case for TermHub panes).
   */
  height: number;
  pid: number;
  control: boolean;
}

/** Every client of the test tmux server (empty when no server). */
export async function tmuxClients(tmux: TmuxHelper): Promise<TmuxClient[]> {
  const r = await tmux.run([
    'list-clients',
    '-F',
    '#{client_name}\t#{session_name}\t#{client_width}\t#{window_height}\t#{client_pid}\t#{client_control_mode}',
  ]);
  if (r.code !== 0) return [];
  return r.stdout
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      const [name = '', session = '', w = '0', h = '0', pid = '0', control = '0'] = l.split('\t');
      return { name, session, width: Number(w), height: Number(h), pid: Number(pid), control: control === '1' };
    });
}

/** Number of clients per session name (sessions without a client are absent). */
export async function clientCounts(tmux: TmuxHelper): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const c of await tmuxClients(tmux)) out[c.session] = (out[c.session] ?? 0) + 1;
  return out;
}

/** Wait until the per-session client counts are EXACTLY `expected` (other sessions: 0 clients). */
export async function expectClientCounts(tmux: TmuxHelper, expected: Record<string, number>, message?: string): Promise<void> {
  const want = Object.fromEntries(Object.entries(expected).filter(([, n]) => n > 0));
  await expect
    .poll(() => clientCounts(tmux), { message: message ?? `tmux clients should be ${JSON.stringify(want)}`, timeout: 15_000 })
    .toEqual(want);
}

/** Current foreground command of the session's (first) pane, e.g. `zsh` or `sleep`. */
export async function paneCommand(tmux: TmuxHelper, session: string): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${session}:`, '#{pane_current_command}']);
  return r.stdout.trim();
}

// ---------------------------------------------------------------------------
// Sessions through the real API
// ---------------------------------------------------------------------------

/** Create a shell session through the real IPC (not shown anywhere), and refresh the sidebar listing. */
export async function createShellApi(
  page: Page,
  projectId: string,
  name: string,
  tmux: TmuxHelper,
): Promise<TermHubSession> {
  const s = unwrap(
    await sessionsApi.create(page, {
      projectId,
      name,
      agentType: 'shell',
      startup: { mode: 'shell' },
      cols: 80,
      rows: 24,
    }),
    `sessions.create(${name})`,
  );
  await refreshSessions(page);
  await expect(page.locator(`[data-testid="session-item"][data-session-id="${s.id}"]`)).toBeVisible();
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  return s;
}

// ---------------------------------------------------------------------------
// Native menu (Main)
// ---------------------------------------------------------------------------

/** Click the native "Close Pane" menu item (id 'close-pane'), as the user would from the File menu. */
export async function clickMenuClosePane(app: ElectronApplication): Promise<void> {
  const found = await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('close-pane');
    if (!item) return false;
    item.click();
    return true;
  });
  expect(found, 'native menu item "close-pane" should exist').toBe(true);
}

export interface MenuItemInfo {
  label: string;
  accelerator: string | null;
  role: string | null;
}

export async function menuItemInfo(app: ElectronApplication, id: string): Promise<MenuItemInfo | null> {
  return app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId);
    if (!item) return null;
    return { label: item.label, accelerator: item.accelerator ?? null, role: item.role ?? null };
  }, id);
}

/** Number of BrowserWindows (open, not destroyed). */
export async function windowCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);
}

// ---------------------------------------------------------------------------
// Persisted layout (app CLOSED)
// ---------------------------------------------------------------------------

export function dbLayout(userDataDir: string): WorkspaceLayout | null {
  const rows = readRows<{ layout_config: string | null }>(userDataDir, 'SELECT layout_config FROM workspace_state');
  const raw = rows[0]?.layout_config ?? null;
  return raw === null ? null : (JSON.parse(raw) as WorkspaceLayout);
}

/** Overwrite `workspace_state.layout_config` with raw text (app must be CLOSED). */
export function writeRawLayout(userDataDir: string, raw: string | null): void {
  const db = new Database(dbFileOf(userDataDir), { fileMustExist: true });
  try {
    const info = db.prepare('UPDATE workspace_state SET layout_config = ?').run(raw);
    if (info.changes !== 1) throw new Error(`workspace_state update touched ${info.changes} rows`);
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

const execFileAsync = promisify(execFile);

export interface PsRow {
  pid: number;
  ppid: number;
  command: string;
}

export async function psRows(): Promise<PsRow[]> {
  const { stdout } = await execFileAsync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,command=']);
  return stdout
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] ?? '' }));
}

/** `tmux -L <socket> ... attach-session` client processes on the test socket. */
export async function attachProcesses(tmux: TmuxHelper): Promise<PsRow[]> {
  return (await psRows()).filter(
    (r) => r.command.includes(`-L ${tmux.socket}`) && /\battach(-session)?\b/.test(r.command),
  );
}
