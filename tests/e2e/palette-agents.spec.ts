/**
 * Agent Intelligence phase 5 — Intelligent Command Palette acceptance tests.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique socket, FAKE agent executables (the user's real agents are never used).
 *
 * Proves, on the real app:
 * - agent commands, skills and settings sections are searchable with their
 *   category, source and a TEXT verification state (removed never grouped
 *   with unverified);
 * - selecting NEVER runs anything: Enter opens the sheet, Alt+Enter copies the
 *   syntax (slash kept), a skill has no Alt+Enter effect; the fake agents record
 *   no launch and the tmux pane is byte-identical;
 * - `/` and `-` prefixes scope the search; caps never hide sessions, projects or
 *   actions; a hidden-results count is shown;
 * - a local skill and a catalog skill of the same name are two rows;
 * - empty query lists only sessions, projects and actions;
 * - Esc cancels; French interface.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFakeAgents, type FakeAgents } from '../helpers/agents';
import { launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, quitAndWait } from '../helpers/projects';
import { createSessionViaUi, ensureProject } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let fakeRoot: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-commands-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2ecc'));
  const id = testInfo.testId.slice(0, 8);
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${id}-`)));
  fakeRoot = realpathSync(mkdtempSync(path.join(tmpRoot, `roots-${id}-`)));
  for (const d of ['home', 'etc', 'managed']) mkdirSync(path.join(fakeRoot, d), { recursive: true });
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
  rmSync(tmpRoot, { recursive: true, force: true });
});

async function launch(fakes: FakeAgents, lang?: string): Promise<LaunchedApp> {
  const env = {
    TERMHUB_AGENT_EXTRA_PATH: fakes.dir,
    TERMHUB_AGENT_DISABLE_FALLBACK: '1',
    TERMHUB_SKILLS_ROOTS_FAKE: fakeRoot,
  };
  current = await launchApp(tmux.socket, {
    userDataDir,
    env: lang ? { ...env, TERMHUB_SYSTEM_LANGUAGES_FAKE: lang } : env,
    ...(lang ? { lang } : {}),
  });
  await waitForReady(current.page);
  return current;
}


const palette = (page: Page) => page.getByTestId('command-palette');
const input = (page: Page) => page.getByTestId('command-palette-input');
const rows = (page: Page) => page.getByTestId('command-palette-item');
const row = (page: Page, kind: string, id: string) =>
  page.locator(`[data-testid="command-palette-item"][data-kind="${kind}"][data-id="${id}"]`);

async function openPalette(page: Page, query: string) {
  await page.keyboard.press('Meta+k');
  await expect(palette(page)).toBeVisible();
  await input(page).fill(query);
}

async function installCopySpy(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __copied?: string[] };
    if (w.__copied) return;
    w.__copied = [];
    document.addEventListener(
      'copy',
      (event) => {
        const target = event.target;
        const text =
          target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement
            ? target.value.slice(target.selectionStart ?? 0, target.selectionEnd ?? target.value.length)
            : (document.getSelection()?.toString() ?? '');
        w.__copied?.push(text);
      },
      true,
    );
  });
}
const copied = (page: Page) => page.evaluate(() => (window as unknown as { __copied?: string[] }).__copied ?? []);

function writeSkill(name: string, description: string): void {
  const dir = path.join(fakeRoot, 'home/.claude/skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`);
}

async function newProject(app: LaunchedApp, name: string) {
  const dir = realpathSync(mkdtempSync(path.join(tmpRoot, `proj-${name}-`)));
  const p = await createProjectViaUi(app.page, app.app, dir);
  await ensureProject(app, p.id);
  return p;
}

test('categories, sources and text verification states; removed is not "unverified"', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-cat');
  const { page } = await launch(fakes);
  await openPalette(page, 'add-dir');
  const documented = row(page, 'agent-command', 'cc.opt.add-dir');
  await expect(documented).toBeVisible();
  await expect(documented).toHaveAttribute('data-source', 'official-docs');
  await expect(documented).toHaveAttribute('data-verification', 'verified');
  await expect(documented).toContainText(/Claude Code/i);
  await expect(documented).toContainText(/Official documentation/i);

  // Documented as removed: its own state, with a text label.
  await input(page).fill('/vim');
  const removed = row(page, 'agent-command', 'cc.slash.vim');
  await expect(removed).toBeVisible();
  await expect(removed).toHaveAttribute('data-verification', 'removed');
  await expect(removed).toContainText(/Removed/i);
  await expect(removed).toContainText(/Type it inside the agent session/i);

  // Seen only in the local help: not documented, a different state from "removed".
  await input(page).fill('--help');
  const local = row(page, 'agent-command', 'cc.local.opt.help');
  await expect(local).toBeVisible();
  await expect(local).toHaveAttribute('data-verification', 'unverified');
  await expect(local).toHaveAttribute('data-source', 'local-help');
  await expect(local).toContainText(/Not verified/i);
  await expect(local).not.toContainText(/Removed/i);

  // Codex entries are searchable too, with the agent in the category.
  await input(page).fill('codex exec');
  const exec = row(page, 'agent-command', 'cx.cmd.exec');
  await expect(exec).toBeVisible();
  await expect(exec).toContainText(/Codex/i);
});

test('empty query lists only sessions, projects and actions', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-empty');
  const app = await launch(fakes);
  await newProject(app, 'empty');
  await openPalette(app.page, '');
  await expect(rows(app.page).first()).toBeVisible();
  const kinds = new Set(await rows(app.page).evaluateAll((els) => els.map((e) => e.getAttribute('data-kind'))));
  for (const k of ['agent-command', 'skill', 'settings-section']) expect(kinds.has(k), k).toBe(false);
  expect(kinds.has('action')).toBe(true);
  await expect(app.page.getByTestId('command-palette-never-runs')).toBeVisible();
  await app.page.keyboard.press('Escape');
  await expect(palette(app.page)).toBeHidden();
});

test('Enter opens the sheet, Alt+Enter copies the syntax; nothing is run or typed', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-keys');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'keys');
  const s = await createSessionViaUi(app, tmux, { name: 'watch', agent: 'claude-code', launch: 'new' });
  await expect.poll(() => fakes.calls('claude').length, { timeout: 20_000 }).toBe(1);
  await new Promise((r) => setTimeout(r, 2_000));
  const paneBefore = await tmux.capturePane(s.tmuxName);
  await installCopySpy(page);

  // Alt+Enter copies the syntax, slash kept; the palette closes; nothing else.
  await openPalette(page, '/compact');
  await expect(row(page, 'agent-command', 'cc.slash.compact')).toBeVisible();
  await expect(page.getByTestId('command-palette-hint-alt')).toContainText(/copy/i);
  await page.keyboard.press('Alt+Enter');
  await expect(palette(page)).toBeHidden();
  await expect.poll(async () => (await copied(page)).at(-1) ?? '').toMatch(/^\/compact/);

  // Enter opens the sheet in Agents > Commands with that entry selected.
  await openPalette(page, 'add-dir');
  await expect(page.getByTestId('command-palette-hint-enter')).toContainText(/sheet/i);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page.getByTestId('commands-view')).toHaveAttribute('data-agent', 'claude-code');
  await expect(page.getByTestId('commands-detail')).toHaveAttribute('data-id', 'cc.opt.add-dir');

  // A Codex command opens the Codex catalog.
  await openPalette(page, 'codex exec');
  await row(page, 'agent-command', 'cx.cmd.exec').click();
  await expect(page.getByTestId('commands-view')).toHaveAttribute('data-agent', 'codex');
  await expect(page.getByTestId('commands-detail')).toHaveAttribute('data-id', 'cx.cmd.exec');

  // Nothing was launched or typed anywhere.
  expect(fakes.calls('claude').length).toBe(1);
  expect(fakes.calls('codex').length).toBe(0);
  expect(await tmux.capturePane(s.tmuxName)).toBe(paneBefore);
});

test('skills: Enter opens the sheet, Alt+Enter does nothing; a local skill and a catalog skill of the same name are two rows', async () => {
  writeSkill('batch', 'My own batch skill');
  writeSkill('quarterly-digest', 'Writes the quarterly digest');
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-skills');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'skills');

  await openPalette(page, 'quarterly-digest');
  const skill = page.locator('[data-testid="command-palette-item"][data-kind="skill"]').first();
  await expect(skill).toBeVisible();
  await expect(skill).toHaveAttribute('data-source', 'local-file');
  await expect(skill).toContainText(/Skill/i);
  // Alt+Enter has no effect: the palette stays open on the same row.
  await page.keyboard.press('Alt+Enter');
  await expect(palette(page)).toBeVisible();
  await expect(skill).toBeVisible();
  await expect(page.getByTestId('command-palette-hint-alt')).toHaveCount(0);
  // Enter opens the Skills sheet.
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page.getByTestId('skills-view')).toBeVisible();
  await expect(page.getByTestId('skill-detail')).toBeVisible();
  await expect(page.getByTestId('skill-detail')).toContainText('quarterly-digest');

  // Same name: two distinct rows (never merged), each pointing at the other.
  await openPalette(page, 'batch');
  const local = page.locator('[data-testid="command-palette-item"][data-kind="skill"][data-source="local-file"]');
  const catalog = row(page, 'agent-command', 'cc.skill.batch');
  await expect(local.first()).toBeVisible();
  await expect(catalog).toBeVisible();
  await expect(catalog).toHaveAttribute('data-source', 'official-docs');
  await expect(local.first()).toContainText(/Same name as/i);
  await expect(catalog).toContainText(/Same name as/i);
});

test('prefixes scope the search, caps never hide sessions, projects or actions, hidden results are counted', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-scope');
  const app = await launch(fakes);
  const { page } = app;
  const project = await newProject(app, 'mcp-workbench');
  expect(project.name.length).toBeGreaterThan(0);

  await openPalette(page, '/compact');
  await expect(row(page, 'agent-command', 'cc.slash.compact')).toBeVisible();
  const kinds = await rows(page).evaluateAll((els) => els.map((e) => `${e.getAttribute('data-kind')}`));
  expect(kinds.length).toBeGreaterThan(0);
  for (const k of kinds) expect(['agent-command', 'skill'], k).toContain(k);
  await expect(row(page, 'agent-command', 'cc.opt.add-dir')).toHaveCount(0);

  await input(page).fill('--add-dir');
  await expect(row(page, 'agent-command', 'cc.opt.add-dir')).toBeVisible();
  const optionKinds = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-id') ?? ''));
  expect(optionKinds).toContain('cc.opt.add-dir');
  expect(optionKinds.every((id) => /\.(opt|local\.opt)\./.test(id))).toBe(true);

  // A short broad query: agent commands are capped, the rest stays visible and the overflow is counted.
  await input(page).fill('mcp');
  await expect(row(page, 'project', project.id)).toBeVisible();
  const agentRows = await page.locator('[data-testid="command-palette-item"][data-kind="agent-command"]').count();
  expect(agentRows).toBeLessThanOrEqual(6 + 3); // cap 6 + possible exact matches
  await expect(page.getByTestId('command-palette-hidden-count')).toBeVisible();
  expect(await rows(page).count()).toBeLessThanOrEqual(50);

  // Only a leading prefix counts.
  await input(page).fill('a/b');
  await expect(page.getByTestId('command-palette-empty')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
});

test('settings sections: Enter opens the section; Alt+Enter does nothing', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-settings');
  const { page } = await launch(fakes);
  await openPalette(page, 'appearance');
  const section = row(page, 'settings-section', 'appearance');
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('data-source', 'termhub');
  await page.keyboard.press('Alt+Enter');
  await expect(palette(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
  await expect(page.getByTestId('settings-nav')).toBeVisible();
});

test('agent absent: its catalog stays searchable and nothing is run', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['codex'], 'fake-noclaude');
  const { page } = await launch(fakes);
  await openPalette(page, '--add-dir');
  await expect(row(page, 'agent-command', 'cc.opt.add-dir')).toBeVisible();
  expect(fakes.calls('codex').length).toBe(0);
});

test('French interface', async () => {
  writeSkill('quarterly-digest', 'Résumé trimestriel');
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-fr');
  const { page } = await launch(fakes, 'fr');
  await openPalette(page, '/compact');
  const compact = row(page, 'agent-command', 'cc.slash.compact');
  await expect(compact).toBeVisible();
  await expect(compact).toContainText(/Commande Claude Code|Claude Code/);
  await expect(compact).toContainText(/Documentation officielle/i);
  await expect(compact).toContainText(/session de l.agent/i);
  await expect(page.getByTestId('command-palette-never-runs')).toContainText(/n.exécute jamais|jamais/i);
  await input(page).fill('/vim');
  await expect(row(page, 'agent-command', 'cc.slash.vim')).toContainText(/Retirée?/i);
});
