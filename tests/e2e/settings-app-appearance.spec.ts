/**
 * Settings lot 4 — Application appearance (TERMHUB_SETTINGS_PREFERENCES.md
 * §4.1): theme (dark / light / system), accent, interface text size and
 * animations of the TermHub interface.
 *
 * 1. Defaults are the historical dark look; every option applies live from
 *    Settings > Appearance > Application (document attributes, computed
 *    colors, font size, transitions) and persists across a relaunch; the
 *    stored theme is already on <html> at DOMContentLoaded (no flash).
 * 2. 'system' follows the macOS appearance faked in Main
 *    (TERMHUB_SYSTEM_APPEARANCE_FAKE) and flips live; the native window
 *    background follows.
 * 3. Custom accent: any #RRGGBB, with a readable foreground; on light it is
 *    darkened until it reads on the light background.
 * 4. The terminal is untouched by app appearance changes: same xterm element,
 *    same control client, same shell pid, same terminal colors and font size.
 *
 * Isolation: a unique tmux socket per test and one temp userData per test.
 * The real `termhub` socket, the real userData and the real macOS appearance
 * are never touched (the system appearance is the in-memory test fake).
 */
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import type { UiAppearance, UiAppearanceState } from '../../packages/shared/src/ui-appearance';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { quitAndWait, unwrap } from '../helpers/projects';
import { callApi, ensureProject, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { createShellApi, paneBySession, tmuxClients, typeInPane } from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-app-appearance-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_uiap'));
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus && current) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
  }
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});

test.afterAll(() => {
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function launch(env: Record<string, string> = {}): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir, env });
  await waitForReady(current.page);
  return current;
}

async function quit(): Promise<void> {
  await quitAndWait(current);
  current = undefined;
}

async function uiState(page: Page): Promise<UiAppearanceState> {
  return unwrap(await callApi<UiAppearanceState>(page, 'uiAppearance', 'getState'), 'uiAppearance.getState');
}

async function setUi(page: Page, patch: Partial<UiAppearance>): Promise<UiAppearanceState> {
  return unwrap(await callApi<UiAppearanceState>(page, 'uiAppearance', 'set', { patch }), 'uiAppearance.set');
}

async function openAppearance(page: Page): Promise<void> {
  if (!(await page.getByTestId('view-settings').isVisible())) await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-appearance').click();
  await expect(page.getByTestId('app-appearance-panel')).toBeVisible();
  // The Application panel sits above the terminal appearance panel.
  const appBox = await page.getByTestId('app-appearance-panel').boundingBox();
  const termBox = await page.getByTestId('terminal-appearance-panel').boundingBox();
  expect(appBox && termBox && appBox.y < termBox.y).toBe(true);
}

function option(page: Page, group: 'theme' | 'font-size' | 'motion', value: string): Locator {
  return page.locator(`[data-testid="app-${group}-option"][data-value="${value}"]`);
}

async function choose(page: Page, group: 'theme' | 'font-size' | 'motion', value: string): Promise<void> {
  await option(page, group, value).click();
  await expect(option(page, group, value)).toHaveAttribute('data-selected', 'true');
}

const html = (page: Page): Locator => page.locator('html');

async function cssVar(page: Page, name: string): Promise<string> {
  return page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim().toUpperCase(), name);
}

async function bodyStyle(page: Page): Promise<{ background: string; color: string; fontSize: string }> {
  return page.evaluate(() => {
    const s = getComputedStyle(document.body);
    return { background: s.backgroundColor, color: s.color, fontSize: s.fontSize };
  });
}

/** Transition duration (seconds) of a Settings nav button (`transition-colors`, 150 ms by default). */
async function navTransitionSeconds(page: Page): Promise<number> {
  return page
    .getByTestId('settings-nav-general')
    .evaluate((el) => Number.parseFloat(getComputedStyle(el as unknown as Element).transitionDuration));
}

async function windowBackground(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBackgroundColor() ?? '');
}

async function emitSystemAppearance(app: ElectronApplication, value: 'light' | 'dark'): Promise<void> {
  await app.evaluate((_electron, v) => {
    (process as unknown as { emit: (event: string, value: string) => void }).emit('termhub:test-system-appearance', v);
  }, value);
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const DARK_BG = 'rgb(23, 23, 25)';
const LIGHT_BG = 'rgb(247, 247, 248)';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('every option applies live from Settings, persists across a relaunch, and the stored theme is applied before the first paint', async () => {
  let { page, app } = await launch();

  // Defaults: the historical dark look.
  expect((await uiState(page)).appearance).toEqual({ theme: 'dark', accentColor: '#9B80F5', uiFontSize: 'default', motion: 'system' });
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  expect(await cssVar(page, '--th-accent')).toBe('#9B80F5');
  expect(await cssVar(page, '--th-accent-fg')).toBe('#121214');
  expect(await bodyStyle(page)).toMatchObject({ background: DARK_BG, color: 'rgb(244, 244, 245)', fontSize: '13px' });
  expect((await windowBackground(app)).toUpperCase()).toContain('171719');

  await openAppearance(page);
  await expect(page.getByTestId('app-theme')).toHaveAttribute('data-value', 'dark');

  // Theme: Light, live.
  await choose(page, 'theme', 'light');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect.poll(async () => (await bodyStyle(page)).background).toBe(LIGHT_BG);
  expect((await bodyStyle(page)).color).toBe('rgb(28, 28, 33)');
  await expect.poll(async () => (await windowBackground(app)).toUpperCase()).toContain('F7F7F8');
  // The default violet is darkened on light so accent text stays readable.
  const lightAccent = await cssVar(page, '--th-accent');
  expect(contrast(lightAccent, '#F7F7F8')).toBeGreaterThanOrEqual(4.5);
  expect(contrast(await cssVar(page, '--th-accent-fg'), lightAccent)).toBeGreaterThanOrEqual(4.5);
  await expect(page.getByTestId('app-accent-adjusted')).toBeVisible();

  // Accent preset (teal).
  await page.locator('[data-testid="app-accent-option"][data-color="#4FC1C0"]').click();
  await expect(page.locator('[data-testid="app-accent-option"][data-color="#4FC1C0"]')).toHaveAttribute('data-selected', 'true');
  await expect.poll(() => uiState(page).then((s) => s.appearance.accentColor)).toBe('#4FC1C0');

  // Interface text size: Larger (+2 px) and Small (−1 px).
  await choose(page, 'font-size', 'larger');
  await expect(html(page)).toHaveAttribute('data-ui-font-size', 'larger');
  await expect.poll(async () => (await bodyStyle(page)).fontSize).toBe('15px');
  await expect(page.getByTestId('settings-nav-general')).toHaveCSS('font-size', '14px'); // text-sm 12 + 2
  await choose(page, 'font-size', 'small');
  await expect.poll(async () => (await bodyStyle(page)).fontSize).toBe('12px');

  // Animations: On keeps transitions, Off removes them.
  await choose(page, 'motion', 'full');
  await expect(html(page)).toHaveAttribute('data-motion', 'full');
  expect(await navTransitionSeconds(page)).toBeCloseTo(0.15, 3);
  await choose(page, 'motion', 'reduced');
  await expect(html(page)).toHaveAttribute('data-motion', 'reduced');
  expect(await navTransitionSeconds(page)).toBeLessThan(0.001);

  const saved = (await uiState(page)).appearance;
  expect(saved).toEqual({ theme: 'light', accentColor: '#4FC1C0', uiFontSize: 'small', motion: 'reduced' });

  // Relaunch: everything persisted and applied.
  await quit();
  ({ page, app } = await launch());
  expect((await uiState(page)).appearance).toEqual(saved);
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(html(page)).toHaveAttribute('data-motion', 'reduced');
  await expect(html(page)).toHaveAttribute('data-ui-font-size', 'small');
  expect(await bodyStyle(page)).toMatchObject({ background: LIGHT_BG, fontSize: '12px' });
  expect((await windowBackground(app)).toUpperCase()).toContain('F7F7F8');

  // No flash: record <html> at DOMContentLoaded of a fresh document load
  // (the same startup path: cache applied before React renders).
  await app.context().addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const root = document.documentElement;
      (window as unknown as { __firstFrame: unknown }).__firstFrame = {
        theme: root.getAttribute('data-theme'),
        background: getComputedStyle(document.body).backgroundColor,
      };
    });
  });
  await page.reload();
  await waitForReady(page);
  expect(await page.evaluate(() => (window as unknown as { __firstFrame: unknown }).__firstFrame)).toEqual({
    theme: 'light',
    background: LIGHT_BG,
  });

  // Back to Dark: the historical tokens come back exactly.
  await openAppearance(page);
  await choose(page, 'theme', 'dark');
  await page.locator('[data-testid="app-accent-option"][data-color="#9B80F5"]').click();
  await expect.poll(() => cssVar(page, '--th-accent')).toBe('#9B80F5');
  expect(await cssVar(page, '--th-accent-hover')).toBe('#AB94F7');
  expect((await bodyStyle(page)).background).toBe(DARK_BG);
  await expect(page.getByTestId('app-accent-adjusted')).toHaveCount(0);
});

test("'system' follows the (faked) macOS appearance and flips live", async () => {
  const { page, app } = await launch({ TERMHUB_SYSTEM_APPEARANCE_FAKE: 'light' });
  await openAppearance(page);
  await choose(page, 'theme', 'system');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');
  await expect(html(page)).toHaveAttribute('data-theme-setting', 'system');
  await expect(page.getByTestId('app-theme-system-hint')).toContainText('currently Light');
  expect((await uiState(page)).resolvedTheme).toBe('light');
  await expect.poll(async () => (await windowBackground(app)).toUpperCase()).toContain('F7F7F8');

  await emitSystemAppearance(app, 'dark');
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
  await expect.poll(async () => (await bodyStyle(page)).background).toBe(DARK_BG);
  await expect(page.getByTestId('app-theme-system-hint')).toContainText('currently Dark');
  await expect.poll(async () => (await windowBackground(app)).toUpperCase()).toContain('171719');
  expect((await uiState(page)).appearance.theme).toBe('system');

  await emitSystemAppearance(app, 'light');
  await expect(html(page)).toHaveAttribute('data-theme', 'light');

  // An explicit theme ignores macOS.
  await choose(page, 'theme', 'dark');
  await emitSystemAppearance(app, 'dark');
  await emitSystemAppearance(app, 'light');
  await page.waitForTimeout(300);
  await expect(html(page)).toHaveAttribute('data-theme', 'dark');
});

test('custom accent: HEX input and picker, readable foreground on both themes, invalid input refused', async () => {
  const { page } = await launch();
  await openAppearance(page);

  // A light yellow: on dark it is kept, with dark text on it.
  const hex = page.getByTestId('app-accent-hex');
  await hex.fill('#f5e663');
  await hex.press('Enter');
  await expect.poll(() => uiState(page).then((s) => s.appearance.accentColor)).toBe('#F5E663');
  await expect(page.getByTestId('app-accent-custom')).toHaveAttribute('data-selected', 'true');
  expect(await cssVar(page, '--th-accent')).toBe('#F5E663');
  expect(await cssVar(page, '--th-accent-fg')).toBe('#121214');
  // A real accent element uses it: the selected segment's icon.
  await expect(option(page, 'theme', 'dark').locator('svg')).toHaveCSS('color', 'rgb(245, 230, 99)');

  // On light the same choice is darkened until readable, with a readable foreground.
  await choose(page, 'theme', 'light');
  const accent = await cssVar(page, '--th-accent');
  expect(accent).not.toBe('#F5E663');
  expect(contrast(accent, '#F7F7F8')).toBeGreaterThanOrEqual(4.5);
  expect(contrast(await cssVar(page, '--th-accent-fg'), accent)).toBeGreaterThanOrEqual(4.5);
  await expect(page.getByTestId('app-accent-adjusted')).toContainText(accent);

  // A dark navy on dark: lightened for legibility, white text on it.
  await choose(page, 'theme', 'dark');
  await hex.fill('1B1464');
  await hex.press('Enter');
  await expect.poll(() => uiState(page).then((s) => s.appearance.accentColor)).toBe('#1B1464');
  const darkAccent = await cssVar(page, '--th-accent');
  expect(contrast(darkAccent, '#171719')).toBeGreaterThanOrEqual(4.5);
  expect(contrast(await cssVar(page, '--th-accent-fg'), darkAccent)).toBeGreaterThanOrEqual(4.5);

  // Invalid HEX: refused inline, nothing saved.
  await hex.fill('#12345');
  await hex.press('Enter');
  await expect(page.getByTestId('app-accent-hex-error')).toBeVisible();
  expect((await uiState(page)).appearance.accentColor).toBe('#1B1464');

  // The native picker (input type=color) saves too (debounced).
  await page.getByTestId('app-accent-custom-color').fill('#20c997');
  await expect.poll(() => uiState(page).then((s) => s.appearance.accentColor)).toBe('#20C997');
  await expect(hex).toHaveValue('#20C997');

  // The IPC refuses a non-#RRGGBB value.
  const bad = await callApi(page, 'uiAppearance', 'set', { patch: { accentColor: 'red' } });
  expect(bad.ok).toBe(false);
});

test('app appearance changes never touch the terminal: same xterm, client, shell, colors and font size', async () => {
  const launched = await launch();
  const { page } = launched;
  const project = await ensureProject(launched);
  const s: TermHubSession = await createShellApi(page, project.id, 'untouched', tmux);
  await waitForShell(tmux, s.tmuxSessionName);
  await sessionItemById(page, s.id).click();
  const pane = paneBySession(page, s.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  await typeInPane(page, pane, 'echo TH_UIAP_MARK');
  await expect(pane.getByTestId('terminal-container').locator('.xterm-rows')).toContainText('TH_UIAP_MARK');

  const look = async () => {
    const background = await pane
      .getByTestId('terminal-host')
      .evaluate((el) => getComputedStyle(el as unknown as Element).backgroundColor);
    const rows = await pane
      .getByTestId('terminal-container')
      .locator('.xterm-rows')
      .evaluate((el) => {
        const st = getComputedStyle(el as unknown as Element);
        return { color: st.color, fontSize: st.fontSize };
      });
    return { background, ...rows };
  };
  const identity = async () => ({
    clientId: await pane.getAttribute('data-client-id'),
    clientPids: (await tmuxClients(tmux)).filter((c) => c.session === s.tmuxSessionName).map((c) => c.pid),
    panePid: await tmux.panePid(s.tmuxSessionName),
  });

  await pane.getByTestId('terminal-container').evaluate((el) => {
    (el as unknown as { dataset: Record<string, string> }).dataset.e2eTag = 'uiap';
  });
  const before = { look: await look(), id: await identity() };
  expect(before.look.background).toBe(DARK_BG); // TermHub terminal theme

  for (const patch of [
    { theme: 'light' },
    { accentColor: '#F0915A' },
    { uiFontSize: 'larger' },
    { motion: 'reduced' },
  ] as Partial<UiAppearance>[]) {
    await setUi(page, patch);
    await expect.poll(() => html(page).getAttribute('data-theme')).toBe('light');
    expect(await look()).toEqual(before.look);
  }
  // The interface did change around it.
  expect((await bodyStyle(page)).background).toBe(LIGHT_BG);
  expect((await bodyStyle(page)).fontSize).toBe('15px');

  expect(await identity()).toEqual(before.id);
  expect(await pane.getByTestId('terminal-container').getAttribute('data-e2e-tag')).toBe('uiap');
  await expect(pane.getByTestId('terminal-container').locator('.xterm-rows')).toContainText('TH_UIAP_MARK');
  expect(await tmux.hasSession(s.tmuxSessionName)).toBe(true);
  await expect(page.getByTestId('error-banner')).toHaveCount(0);
});
