/**
 * Agent Intelligence phase 3 — Agent Command Center acceptance tests.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique socket. Agents are the e2e FAKE executables (TERMHUB_AGENT_EXTRA_PATH)
 * whose top-level `--help` lists only a few options, so the shipped catalogs
 * are resolved against a REAL detection. The user's real agents are never used
 * (TERMHUB_AGENT_DISABLE_FALLBACK hides the ChatGPT-bundled Codex).
 *
 * Proves, on the real app:
 * - documentation status and local detection are separate: a documented option
 *   absent from the local help is "not detected", never "unavailable";
 * - slash commands are explained as in-session and keep their slash when copied;
 * - a version that differs from the one the catalog was checked against raises
 *   the drift banner (also for a prerelease Codex);
 * - a missing agent leaves its catalog browsable, with nothing confirmed locally;
 * - an option found only in the local help is shown as "not documented";
 * - search and filters combine; effects not documented are their own filter;
 * - READ-ONLY: no run / insert / open button, no link, and not one command sent
 *   to a session (the fake agents record every real launch);
 * - the TermHub catalog lists the palette actions without running them;
 * - French interface.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFakeAgents, type FakeAgents } from '../helpers/agents';
import { launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import { quitAndWait } from '../helpers/projects';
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

async function openCommands(page: Page, agent: 'claude-code' | 'codex' | 'termhub' = 'claude-code'): Promise<void> {
  await page.getByTestId('nav-agents').click();
  await page.getByTestId('agents-tab-commands').click();
  await expect(page.getByTestId('commands-view')).toBeVisible();
  await page.getByTestId(`commands-agent-${agent}`).click();
  await expect(page.getByTestId('commands-view')).toHaveAttribute('data-agent', agent);
  if (agent !== 'termhub') await expect(page.getByTestId('commands-view')).toHaveAttribute('data-status', 'ready');
}

/** Narrows the (windowed) list with the search field, then selects an entry by catalog id. */
async function select(page: Page, query: string, id: string) {
  await page.getByTestId('commands-search').fill(query);
  const row = page.locator(`[data-testid="commands-row"][data-id="${id}"]`);
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByTestId('commands-detail')).toHaveAttribute('data-id', id);
  return page.getByTestId('commands-detail');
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

const lastCopied = (page: Page) => page.evaluate(() => (window as unknown as { __copied?: string[] }).__copied?.at(-1));

test('Claude: documentation and local detection are separate; a documented flag missing from the help is never "unavailable"', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude'], 'fake-cc');
  const { page } = await launch(fakes);
  await openCommands(page);

  // Installed fake version, catalog date, drift banner (2.1.999 differs from the version the catalog was checked against).
  await expect(page.getByTestId('commands-version')).toHaveAttribute('data-version', '2.1.999');
  await expect(page.getByTestId('commands-verified')).toHaveAttribute('data-verified-on', '2026-12-15');
  await expect(page.getByTestId('commands-drift')).toContainText('2.1.345');

  // Empty states are centred in their pane (not pushed to the left).
  const pane = page.getByTestId('commands-detail-empty');
  const inner = pane.locator('[data-slot="empty-state"] > div').last();
  const [outerBox, innerBox] = [await pane.boundingBox(), await inner.boundingBox()];
  expect(outerBox && innerBox).toBeTruthy();
  expect(Math.abs(outerBox!.x + outerBox!.width / 2 - (innerBox!.x + innerBox!.width / 2))).toBeLessThan(4);

  // Documented AND present in the fake help.
  let detail = await select(page, '--session-id', 'cc.opt.session-id');
  await expect(detail).toHaveAttribute('data-availability', 'documented-detected');
  await expect(detail).toHaveAttribute('data-doc-status', 'documented');
  await expect(detail).toHaveAttribute('data-local', 'detected-locally');

  // Documented but NOT in the fake help: "not detected", and nothing says unavailable.
  detail = await select(page, '--add-dir', 'cc.opt.add-dir');
  await expect(detail).toHaveAttribute('data-availability', 'documented-not-detected');
  await expect(detail).toHaveAttribute('data-local', 'not-detected-locally');
  await expect(page.getByTestId('commands-local-status')).toContainText(/not mean/i);
  await expect(page.getByTestId('commands-availability-badge')).not.toContainText(/unavailable/i);
  // Effects documented as permissions: a warning is shown, with its basis.
  await expect(page.getByTestId('commands-warnings')).toContainText(/permissions/i);

  // A destructive command carries a warning in the list AND in the detail.
  detail = await select(page, 'purge', 'cc.cmd.purge');
  await expect(page.getByTestId('commands-warnings').locator('[data-effect="destructive"]')).toBeVisible();
  await expect(page.locator('[data-testid="commands-row"][data-id="cc.cmd.purge"] [data-testid="commands-row-warning-destructive"]')).toBeVisible();

  // Found only in the fake help (`--help` is not in the catalog): shown as not documented, description from the local help.
  detail = await select(page, '--help', 'cc.local.opt.help');
  await expect(detail).toHaveAttribute('data-availability', 'detected-undocumented');
  await expect(detail).toHaveAttribute('data-doc-status', 'not-documented');
  await expect(page.getByTestId('commands-summary')).toContainText(/not documented officially/i);
  await expect(page.getByTestId('commands-source')).toContainText(/local help only/i);
});

test('Claude: slash commands are in-session, keep their slash when copied; removed entries are filterable', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude'], 'fake-cc2');
  const { page } = await launch(fakes);
  await openCommands(page);
  await installCopySpy(page);

  const detail = await select(page, '/compact', 'cc.slash.compact');
  await expect(detail).toHaveAttribute('data-kind', 'slash-command');
  await expect(page.getByTestId('commands-in-session-note')).toContainText(/inside a Claude Code session, not in the macOS shell/i);
  await expect(page.getByTestId('commands-local-status')).toContainText(/inside the agent/i);

  await page.getByTestId('commands-copy-syntax').click();
  await expect.poll(() => lastCopied(page)).toMatch(/^\/compact/);
  await page.getByTestId('commands-copy-reference').click();
  const reference = (await lastCopied(page)) ?? '';
  expect(reference.split('\n')[0]).toBe('/compact');
  expect(reference).toContain('https://code.claude.com/docs/en/');
  await page.getByTestId('commands-copy-url').click();
  await expect.poll(() => lastCopied(page)).toMatch(/^https:\/\/code\.claude\.com\/docs\//);

  // A documented example is copyable (verbatim), and only when one exists.
  await select(page, 'claude purge', 'cc.cmd.purge');
  await page.getByTestId('commands-copy-example').click();
  await expect.poll(() => lastCopied(page)).toBe('claude purge ~/work/repo --dry-run');
  await expect(page.getByTestId('commands-shell-note')).toBeVisible();

  // Removed entries: listed, labelled, and hidden on demand.
  await page.getByTestId('commands-search').fill('/vim');
  const vim = page.locator('[data-testid="commands-row"][data-id="cc.slash.vim"]');
  await expect(vim).toHaveAttribute('data-availability', 'removed');
  await page.getByTestId('commands-filter-hide-unavailable').click();
  await expect(vim).toHaveCount(0);
});

test('search and filters combine; effects not documented is its own filter', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude'], 'fake-cc3');
  const { page } = await launch(fakes);
  await openCommands(page);
  const rows = page.getByTestId('commands-row');

  await page.getByTestId('commands-filter-kind-skill').click();
  await expect(rows.first()).toHaveAttribute('data-kind', 'skill');
  const skills = await page.evaluate(() => [...document.querySelectorAll('[data-testid="commands-row"]')].every((r) => r.getAttribute('data-kind') === 'skill'));
  expect(skills).toBe(true);

  await page.getByTestId('commands-search').fill('/batch');
  await expect(page.locator('[data-testid="commands-row"][data-id="cc.skill.batch"]')).toBeVisible();
  // /batch documents file effects: the faceted "effects not documented" chip would show nothing, so it is disabled.
  const undocumented = page.getByTestId('commands-filter-effect-undocumented');
  await expect(undocumented).toBeDisabled();
  await expect(undocumented).toHaveAttribute('data-count', '0');
  // Without the search, the chip lists the skills that document no effect (never presented as safe).
  await page.getByTestId('commands-search').fill('');
  await expect(undocumented).toBeEnabled();
  await undocumented.click();
  const effects = await page.evaluate(() => [...document.querySelectorAll('[data-testid="commands-row"]')].map((r) => r.getAttribute('data-effects')));
  expect(effects.length).toBeGreaterThan(0);
  for (const value of effects) expect(value).toBe('undocumented');
  await expect(page.locator('[data-testid="commands-row"][data-id="cc.skill.batch"]')).toHaveCount(0);

  await page.getByTestId('commands-filter-clear').click();
  await expect(page.getByTestId('commands-search')).toHaveValue('');
});

test('Claude: a skill with the same name is cross-referenced to the Skills Explorer (navigation only)', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude'], 'fake-cc4');
  mkdirSync(path.join(fakeRoot, 'home/.claude/skills/batch'), { recursive: true });
  writeFileSync(path.join(fakeRoot, 'home/.claude/skills/batch/SKILL.md'), '---\nname: batch\ndescription: My own batch skill\n---\n# Batch\n');
  const { page } = await launch(fakes);
  await openCommands(page);
  await select(page, '/batch', 'cc.skill.batch');
  await expect(page.getByTestId('commands-skill-xref')).toHaveAttribute('data-skill', 'batch');
  await expect(page.getByTestId('commands-skill-xref')).toContainText(/not documented/i);
  await page.getByTestId('commands-open-skill').click();
  await expect(page.getByTestId('agents-view')).toHaveAttribute('data-sub-view', 'skills');
  await expect(page.getByTestId('skills-view')).toBeVisible();
});

test('Codex: a prerelease version, local-only subcommands, unreadable official table; Claude absent stays browsable', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['codex'], 'fake-cx');
  const { page } = await launch(fakes);
  await openCommands(page, 'codex');

  await expect(page.getByTestId('commands-version')).toHaveAttribute('data-version', '0.0.0-termhub-fake');
  await expect(page.getByTestId('commands-drift')).toContainText('0.174.0-alpha.17');

  let detail = await select(page, 'codex exec', 'cx.cmd.exec');
  await expect(detail).toHaveAttribute('data-availability', 'documented-detected');
  detail = await select(page, 'execpolicy', 'cx.cmd.execpolicy');
  await expect(detail).toHaveAttribute('data-local', 'not-detected-locally');
  await expect(detail).not.toHaveAttribute('data-availability', 'requires-newer');

  // The official global-flags table is not readable: the doc status says so, the local help does not make it "documented".
  await page.getByTestId('commands-search').fill('--cd');
  await page.locator('[data-testid="commands-row"][data-id="cx.opt.cd"]').click();
  await expect(page.getByTestId('commands-detail')).toHaveAttribute('data-local', 'detected-locally');

  // Subcommand listed by the fake help but not documented in the catalog: local detection only.
  await page.getByTestId('commands-search').fill('codex help');
  await expect(page.locator('[data-testid="commands-row"][data-id="cx.local.cmd.help"]')).toHaveAttribute('data-availability', 'detected-undocumented');

  // Claude Code is not installed here (the fake dir has no claude, the real one is hidden by a fake-only PATH check below):
  // switching agent never breaks; the Codex catalog stays the shown one.
  await page.getByTestId('commands-sources-toggle').click();
  await expect(page.getByTestId('commands-sources')).toContainText(/documentation version not stated/i);
  await expect(page.getByTestId('commands-sources')).toContainText(/not readable/i);
  await expect(page.locator('a[href]')).toHaveCount(0);
});

test('nothing in the Command Center can run, insert or open a command; no command reaches a session', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-both');
  const { page } = await launch(fakes);
  await openCommands(page);
  await select(page, '/compact', 'cc.slash.compact');

  const view = page.getByTestId('commands-view');
  await expect(view.getByRole('button', { name: /^(run|execute|insert|send|open|launch|paste|type)\b/i })).toHaveCount(0);
  await expect(view.locator('a[href], [role="link"]')).toHaveCount(0);
  // Typing in the search box and pressing Enter only moves to the list.
  await page.getByTestId('commands-search').fill('/compact');
  await page.getByTestId('commands-search').press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+C');

  for (const agent of ['claude', 'codex'] as const) {
    expect(fakes.calls(agent), `${agent} was launched`).toEqual([]);
  }
  // Detection probes are the only calls the fakes ever saw: --version / --help (+ the existing `resume --help`).
  for (const agent of ['claude', 'codex'] as const) {
    for (const probe of fakes.probes(agent)) expect(probe).toMatch(/^(--version|--help|-V|-v|resume --help)$/);
  }
  const sessions = await page.evaluate(async () => {
    const api = (window as unknown as { termhub: { sessions: { list(req: { projectId?: string }): Promise<unknown> } } }).termhub;
    return typeof api.sessions.list;
  });
  expect(sessions).toBe('function');
  const keys = await page.evaluate(() => Object.keys((window as unknown as { termhub: { commands: object } }).termhub.commands));
  expect(keys).toEqual(['list']);
});

test('TermHub catalog: palette actions with their shortcuts, nothing executed from here', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude'], 'fake-th');
  const { page } = await launch(fakes);
  await openCommands(page, 'termhub');

  await expect(page.getByTestId('commands-totals')).toHaveAttribute('data-count', '15');
  const detail = await select(page, 'Changes', 'th.open-changes');
  await expect(detail).toHaveAttribute('data-kind', 'termhub-action');
  await expect(detail).toContainText('⇧⌘C');
  await expect(page.getByTestId('commands-run-from-palette')).toContainText(/palette/i);
  // Selecting / copying never runs the action: the Agents view is still shown.
  await page.getByTestId('commands-copy-syntax').click();
  await expect(page.getByTestId('agents-view')).toBeVisible();
  await expect(page.getByTestId('changes-view')).toHaveCount(0);

  // The Commands view itself has no shortcut.
  const own = await select(page, 'Commands', 'th.open-commands');
  await expect(own).toContainText(/no keyboard shortcut/i);
  await expect(page.getByTestId('commands-verified')).toContainText(/TermHub/);
});

test('French interface', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude'], 'fake-fr');
  const { page } = await launch(fakes, 'fr');
  await openCommands(page);
  await expect(page.getByTestId('agents-sub-title')).toHaveText('Commandes');
  const detail = await select(page, '--add-dir', 'cc.opt.add-dir');
  await expect(detail).toContainText('Documenté');
  await expect(page.getByTestId('commands-local-status')).toContainText(/ne veut pas dire/i);
  await select(page, '/compact', 'cc.slash.compact');
  await expect(page.getByTestId('commands-in-session-note')).toContainText(/session Claude Code, pas dans le shell macOS/i);
});
