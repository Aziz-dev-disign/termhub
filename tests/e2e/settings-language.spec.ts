/**
 * Settings lot 6 — Language: System / English / Français
 * (TERMHUB_SETTINGS_PREFERENCES.md §3.1, docs/SETTINGS_PLAN.md).
 *
 * 1. System + faked macOS languages ['fr-FR'] → French interface (sidebar,
 *    Settings, a dialog, the command palette) and French native menu labels
 *    (ids and accelerators unchanged).
 * 2. System + ['de-DE'] (unsupported) → English.
 * 3. Explicit Français applies at once, without a reload: same page, same
 *    xterm element, same tmux control client and pane process, terminal
 *    content untouched. Project / session names and terminal text are never
 *    translated. Back to English the same way.
 * 4. The preference persists across a relaunch, and the first frame is
 *    already French (`<html lang>` and a label, recorded on a fresh document
 *    load before Main answers) even with an English machine (fake + --lang).
 *
 * Isolation: unique tmux socket per test, temp userData per test, the macOS
 * preferred languages are faked (TERMHUB_SYSTEM_LANGUAGES_FAKE) and Chromium
 * runs with --lang=en-US (tests/helpers/app.ts). The real `termhub` socket,
 * the real userData and the machine's language are never used.
 */
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { LanguagePreference, LanguageState } from '../../packages/shared/src/language';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { en as MAIN_EN } from '../../apps/desktop/src/main/i18n/en';
import { fr as MAIN_FR } from '../../apps/desktop/src/main/i18n/fr';
import { MESSAGES } from '../../apps/desktop/src/renderer/src/lib/i18n/messages';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, openNewProjectDialog, quitAndWait, unwrap } from '../helpers/projects';
import { callApi, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { createShellApi, paneBySession, paneRowLines, tmuxClients, typeInPane } from '../helpers/workspace';

const EN = MESSAGES.en;
const FR = MESSAGES.fr;

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-language-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2elang'));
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

/** Launch with faked macOS preferred languages (comma-separated BCP 47 tags). */
async function launch(systemLanguages?: string): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, {
    userDataDir,
    env: systemLanguages ? { TERMHUB_SYSTEM_LANGUAGES_FAKE: systemLanguages } : {},
  });
  await waitForReady(current.page);
  return current;
}

async function languageState(page: Page): Promise<LanguageState> {
  return unwrap(await callApi<LanguageState>(page, 'language', 'getState'), 'language.getState');
}

const htmlLang = (page: Page): Promise<string> => page.evaluate(() => document.documentElement.lang);

/** Label of a sidebar navigation item (without its shortcut hint). */
const navLabel = (page: Page, testId: string): Locator => page.getByTestId(testId).locator('span').first();

async function openGeneralSettings(page: Page): Promise<Locator> {
  if (!(await page.getByTestId('view-settings').isVisible())) await page.getByTestId('nav-settings').click();
  await page.getByTestId('settings-nav-general').click();
  const select = page.getByTestId('language-select');
  await expect(select).toBeVisible();
  return select;
}

async function choose(page: Page, preference: LanguagePreference): Promise<void> {
  const select = await openGeneralSettings(page);
  await select.selectOption(preference);
  await expect.poll(async () => (await languageState(page)).preference).toBe(preference);
}

interface MenuSnapshot {
  top: string[];
  settings: string | null;
  quit: { label: string; accelerator: string | null } | null;
  closePane: { label: string; accelerator: string | null } | null;
}

/** Labels of the native application menu (Main), by stable id where one exists. */
async function nativeMenu(app: ElectronApplication): Promise<MenuSnapshot> {
  return app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu();
    const item = (id: string) => {
      const found = menu?.getMenuItemById(id);
      return found ? { label: found.label, accelerator: found.accelerator ?? null } : null;
    };
    return {
      top: menu?.items.map((i) => i.label) ?? [],
      settings: menu?.getMenuItemById('menu-settings')?.label ?? null,
      quit: item('quit'),
      closePane: item('close-pane'),
    };
  });
}

/** Everything that must NOT change when the language changes live. */
interface LiveIdentity {
  windowMark: string | null;
  terminalTag: string | null;
  clientId: string | null;
  clientPids: number[];
  panePid: number;
}

async function liveIdentity(page: Page, pane: Locator, session: TermHubSession): Promise<LiveIdentity> {
  const clients = (await tmuxClients(tmux)).filter((c) => c.session === session.tmuxSessionName);
  return {
    windowMark: await page.evaluate(() => (window as unknown as { __e2eMark?: string }).__e2eMark ?? null),
    terminalTag: await pane.getByTestId('terminal-container').getAttribute('data-e2e-tag'),
    clientId: await pane.getAttribute('data-client-id'),
    clientPids: clients.map((c) => c.pid).sort(),
    panePid: await tmux.panePid(session.tmuxSessionName),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test("'system' with macOS in French: French interface and French native menu", async () => {
  const launched = await launch('fr-FR');
  const { page, app } = launched;

  await expect.poll(() => languageState(page)).toEqual({ preference: 'system', resolved: 'fr' });
  await expect.poll(() => htmlLang(page)).toBe('fr');

  // Sidebar.
  await expect(navLabel(page, 'nav-settings')).toHaveText('Réglages');
  await expect(navLabel(page, 'nav-home')).toHaveText(FR.layout.sidebar.home);
  await expect(navLabel(page, 'nav-search')).toHaveText(FR.layout.sidebar.search);

  // Native menu: French labels, same ids and accelerators.
  await expect.poll(async () => (await nativeMenu(app)).settings).toBe(MAIN_FR.menu.settings);
  const menu = await nativeMenu(app);
  expect(menu.top).toEqual(expect.arrayContaining(['Fichier', 'Édition', 'Présentation', 'Fenêtre', 'Aide']));
  expect(menu.top).not.toContain('File');
  expect(menu.quit?.label).toMatch(/^Quitter /);
  expect(menu.quit?.accelerator).toBe('CmdOrCtrl+Q');
  expect(menu.closePane).toEqual({ label: 'Fermer le volet', accelerator: 'CmdOrCtrl+W' });

  // Command palette.
  await page.keyboard.press('Meta+K');
  await expect(page.getByTestId('command-palette-input')).toHaveAttribute('placeholder', FR.search.palette.placeholder);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toHaveCount(0);

  // A dialog (new project; the folder picker is stubbed, nothing is created).
  const folder = path.join(userDataDir, 'projets', 'demo');
  mkdirSync(folder, { recursive: true });
  const dialog = await openNewProjectDialog(page, app, folder);
  await expect(dialog.getByRole('heading')).toHaveText(FR.projects.dialog.createTitle);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Settings: French section names, the System option names the resolved language natively.
  const select = await openGeneralSettings(page);
  await expect(page.getByTestId('settings-nav-general')).toHaveText(FR.settings.sections.general.label);
  await expect(select.locator('option[value="system"]')).toHaveText('Système (Français)');
  await expect(select.locator('option[value="en"]')).toHaveText('English');
  await expect(select.locator('option[value="fr"]')).toHaveText('Français');
});

test("'system' with an unsupported macOS language falls back to English", async () => {
  const launched = await launch('de-DE');
  const { page, app } = launched;

  await expect.poll(() => languageState(page)).toEqual({ preference: 'system', resolved: 'en' });
  expect(await htmlLang(page)).toBe('en');
  await expect(navLabel(page, 'nav-settings')).toHaveText('Settings');
  const menu = await nativeMenu(app);
  expect(menu.settings).toBe(MAIN_EN.menu.settings);
  expect(menu.top).toEqual(expect.arrayContaining(['File', 'Edit', 'View', 'Window', 'Help']));
  const select = await openGeneralSettings(page);
  await expect(select.locator('option[value="system"]')).toHaveText('System (English)');
});

test('Français applies live (same page, terminal, client and process), user content untouched, persists with a French first frame', async () => {
  test.setTimeout(150_000);
  // English machine (default fake 'en-US' + --lang=en-US).
  const launched = await launch();
  const { page, app } = launched;
  expect(await languageState(page)).toEqual({ preference: 'system', resolved: 'en' });

  // User content whose words have a French translation: never translated.
  const folder = path.join(userDataDir, 'projects', 'settings');
  mkdirSync(folder, { recursive: true });
  const project = await createProjectViaUi(page, app, folder, { name: 'Settings' });
  const session = await createShellApi(page, project.id, 'New session', tmux);
  await waitForShell(tmux, session.tmuxSessionName);
  await sessionItemById(page, session.id).click();
  const pane = paneBySession(page, session.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  await typeInPane(page, pane, "printf 'TH_LANG Cancel Delete Settings\\n'");
  await expect
    .poll(async () => (await paneRowLines(pane)).some((l) => l.trim() === 'TH_LANG Cancel Delete Settings'), {
      timeout: 15_000,
    })
    .toBe(true);
  const linesBefore = await paneRowLines(pane);

  // Marks that only survive if neither the page nor the xterm is recreated.
  await page.evaluate(() => {
    (window as unknown as { __e2eMark: string }).__e2eMark = 'same-page';
  });
  await pane.getByTestId('terminal-container').evaluate((el) => {
    (el as unknown as { dataset: Record<string, string> }).dataset.e2eTag = 'same-xterm';
  });
  const before = await liveIdentity(page, pane, session);
  expect(before.clientPids).toHaveLength(1);

  // Explicit Français: at once, no reload.
  await choose(page, 'fr');
  expect(await languageState(page)).toEqual({ preference: 'fr', resolved: 'fr' });
  await expect.poll(() => htmlLang(page)).toBe('fr');
  await expect(navLabel(page, 'nav-settings')).toHaveText('Réglages');
  await expect(page.getByTestId('settings-nav-general')).toHaveText(FR.settings.sections.general.label);
  await expect.poll(async () => (await nativeMenu(app)).settings).toBe(MAIN_FR.menu.settings);
  expect(await liveIdentity(page, pane, session)).toEqual(before);
  expect(await paneRowLines(pane)).toEqual(linesBefore);
  expect(await pane.getAttribute('data-pane-state')).toBe('attached');

  // Names are user content: unchanged in the sidebar.
  await expect(page.locator(`[data-testid="project-item"][data-project-id="${project.id}"]`)).toContainText('Settings');
  await expect(sessionItemById(page, session.id)).toContainText('New session');

  // Relaunch on the same English machine: French from the first frame.
  await quitAndWait(current);
  current = undefined;
  expect(await tmux.hasSession(session.tmuxSessionName)).toBe(true);
  const relaunched = await launch();
  current = relaunched;
  const page2 = relaunched.page;
  expect(await languageState(page2)).toEqual({ preference: 'fr', resolved: 'fr' });
  expect(await htmlLang(page2)).toBe('fr');
  await expect(navLabel(page2, 'nav-settings')).toHaveText('Réglages');
  expect((await nativeMenu(relaunched.app)).settings).toBe(MAIN_FR.menu.settings);

  // First frame of a fresh document load (same startup path: the cached
  // language is applied before React renders, before Main answers).
  await relaunched.app.context().addInitScript(() => {
    const record = (window as unknown as { __firstFrame: { lang: string | null; label: string | null } });
    record.__firstFrame = { lang: null, label: null };
    document.addEventListener('DOMContentLoaded', () => {
      record.__firstFrame.lang = document.documentElement.lang;
    });
    const observer = new MutationObserver(() => {
      const el = document.querySelector('[data-testid="nav-settings"] span');
      if (el && record.__firstFrame.label === null) {
        record.__firstFrame.label = el.textContent;
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page2.reload();
  await waitForReady(page2);
  expect(await page2.evaluate(() => (window as unknown as { __firstFrame: unknown }).__firstFrame)).toEqual({
    lang: 'fr',
    label: 'Réglages',
  });

  // Back to English, live.
  await choose(page2, 'en');
  await expect.poll(() => htmlLang(page2)).toBe('en');
  await expect(navLabel(page2, 'nav-settings')).toHaveText(EN.layout.sidebar.settings);
  await expect.poll(async () => (await nativeMenu(relaunched.app)).settings).toBe(MAIN_EN.menu.settings);
  expect(await languageState(page2)).toEqual({ preference: 'en', resolved: 'en' });
});
