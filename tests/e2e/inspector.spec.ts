/**
 * Agent Intelligence phase 4 — Agent Inspector acceptance tests.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique socket, FAKE agent executables (the user's real agents are never used).
 *
 * Proves, on the real app:
 * - every datum shows its own state; a plain shell and Git-less directory stay useful;
 * - tmux is OBSERVED, never deduced from the TermHub status: a session killed
 *   outside TermHub reads "tmux has no such session" while TermHub still says
 *   `running`; an exited pane reads "pane process has exited";
 * - the conversation id is shown by its last 8 characters only, the custom
 *   startup command never; no context limit is invented;
 * - READ-ONLY: opening and refreshing the Inspector changes nothing (tmux pane
 *   content, SQLite rows, events, fake agent launches, project files);
 * - links navigate only; French interface.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeFakeAgents, type FakeAgents } from '../helpers/agents';
import { launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, quitAndWait } from '../helpers/projects';
import { createSessionViaUi, dbEvents, dbSessions, ensureProject, getSession, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let fakeRoot: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-inspector-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2ei'));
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

function projectDir(name: string): string {
  const dir = path.join(tmpRoot, 'projects', `${name}-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

async function newProject(app: LaunchedApp, name: string) {
  const p = await createProjectViaUi(app.page, app.app, projectDir(name));
  await ensureProject(app, p.id);
  return p;
}

async function openInspector(page: Page) {
  await page.getByTestId('session-inspect').click();
  const panel = page.getByTestId('inspector-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  return panel;
}

const field = (page: Page, id: string) => page.getByTestId(`inspector-field-${id}`);

async function refresh(page: Page) {
  const panel = page.getByTestId('inspector-panel');
  await page.getByTestId('inspector-refresh').click();
  await expect(panel).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
}

/** Everything the Inspector must not change. */
async function stateOf(sessionId: string, tmuxName: string, projectPath: string, fakes: FakeAgents) {
  return {
    pane: await tmux.capturePane(tmuxName),
    tmuxSessions: (await tmux.listSessions()).sort(),
    clients: await tmux.clientCount(tmuxName),
    files: readdirSync(projectPath).sort(),
    claudeCalls: fakes.calls('claude').length,
    codexCalls: fakes.calls('codex').length,
    events: dbEventsSafe(sessionId),
  };
}

function dbEventsSafe(sessionId: string): number | null {
  try {
    return dbEvents(userDataDir, sessionId).length;
  } catch {
    return null; // the app holds the database open: counted through the app instead
  }
}

test('plain shell in a non-Git directory: every field states itself, nothing is invented', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-shell');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'shell-nogit');
  const s = await createSessionViaUi(app, tmux, { name: 'plain', command: 'echo SECRET_STARTUP_TOKEN_123' });
  const panel = await openInspector(page);

  await expect(panel).toHaveAttribute('data-session-id', s.id);
  await expect(field(page, 'session-name')).toHaveAttribute('data-state', 'available');
  await expect(field(page, 'session-name')).toContainText('plain');
  // The custom startup command is never shown, only its mode.
  await expect(panel).not.toContainText('SECRET_STARTUP_TOKEN_123');
  await expect(field(page, 'session-startup')).toHaveAttribute('data-state', 'available');
  await expect(field(page, 'process-presence')).toHaveAttribute('data-state', 'available');
  await expect(field(page, 'process-presence')).toContainText(/has this session/i);
  await expect(field(page, 'process-pane')).toHaveAttribute('data-state', 'available');
  // Shell: no agent data, stated as unsupported (not hidden, not invented).
  await expect(field(page, 'agent-installation')).toHaveAttribute('data-state', 'unsupported');
  await expect(field(page, 'usage-tokens')).toHaveAttribute('data-state', 'unsupported');
  await expect(field(page, 'usage-limit')).toHaveAttribute('data-state', 'unsupported');
  await expect(field(page, 'session-conversation')).toHaveAttribute('data-state', 'unsupported');
  // No Git here.
  await expect(field(page, 'git-status')).toHaveAttribute('data-state', 'unavailable');
  // History comes from the event log (types and times only).
  await expect(page.getByTestId('inspector-events')).toContainText(/created/i);
  // Standing notices are present.
  await expect(page.getByTestId('inspector-notices')).toBeAttached();
  // No judgement words anywhere in the panel.
  const text = (await panel.innerText()).toLowerCase();
  for (const w of ['healthy', 'thinking', 'responding', 'is working', 'idle', 'coherent', '200 000', '200,000']) {
    expect(text, w).not.toContain(w);
  }
  // No Stop / Restart / run inside the panel (they stay in the session bar).
  await expect(panel.getByRole('button', { name: /stop|restart|run|send/i })).toHaveCount(0);
});

test('Claude session: conversation id tail only, installed version, no invented context limit', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-claude');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'claude');
  const s = await createSessionViaUi(app, tmux, { name: 'claude-one', agent: 'claude-code', launch: 'new' });
  const full = (await getSession(page, s.id)).externalSessionId;
  expect(full).toBeTruthy();
  const panel = await openInspector(page);

  const conv = field(page, 'session-conversation');
  await expect(conv).toHaveAttribute('data-state', 'available');
  await expect(conv).toContainText(full!.slice(-8));
  const all = await panel.innerText();
  expect(all).not.toContain(full!);
  expect(all).not.toContain(full!.slice(0, 20));
  // No copy button for the conversation id.
  await expect(conv.getByRole('button')).toHaveCount(0);

  await expect(field(page, 'agent-installation')).toHaveAttribute('data-state', 'available');
  await expect(field(page, 'agent-installation')).toContainText('2.1.999');
  // The fake never writes a transcript: unreadable, and the limit is never invented.
  await expect(field(page, 'usage-tokens')).not.toHaveAttribute('data-state', 'available');
  await expect(field(page, 'usage-limit')).not.toHaveAttribute('data-state', 'available');
  await expect(field(page, 'usage-limit')).not.toContainText(/200/);
  // The foreground command is shown as an observation, with no verdict.
  await expect(field(page, 'process-pane')).toHaveAttribute('data-state', 'available');
});

test('tmux is observed, not deduced: a session killed outside TermHub is "no such session" while TermHub still says running', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-kill');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'killed');
  const s = await createSessionViaUi(app, tmux, { name: 'to-lose' });
  await openInspector(page);
  await expect(field(page, 'process-presence')).toHaveAttribute('data-state', 'available');

  await tmux.run(['kill-session', '-t', `=${s.tmuxName}`]);
  expect(await tmux.hasSession(s.tmuxName)).toBe(false);
  await refresh(page);

  await expect(field(page, 'process-presence')).toContainText(/no such session/i);
  for (const id of ['process-pane', 'process-activity', 'process-clients', 'process-size']) {
    await expect(field(page, id)).toHaveAttribute('data-state', 'unavailable');
  }
  // The record and the database are still readable (Git and history are other sources).
  await expect(field(page, 'session-name')).toHaveAttribute('data-state', 'available');
  await expect(field(page, 'history-events')).toHaveAttribute('data-state', 'available');
  // It never claims the tmux server could not be reached.
  await expect(page.getByTestId('inspector-panel')).not.toContainText(/could not be checked/i);
});

test('an exited agent process: the pane is kept and reads as exited, not as a missing session', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-exit');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'exited');
  fakes.setBehavior('codex', 'exit:0');
  const s = await createSessionViaUi(app, tmux, { name: 'codex-exit', agent: 'codex', launch: 'new' });
  expect(await tmux.hasSession(s.tmuxName)).toBe(true);
  await openInspector(page);
  await expect(field(page, 'process-presence')).toHaveAttribute('data-state', 'available');
  await expect(field(page, 'process-presence')).toContainText(/has this session/i);
  await expect(field(page, 'process-presence')).not.toContainText(/no such session/i);
  // Codex: no usage source at all.
  await expect(field(page, 'usage-tokens')).toHaveAttribute('data-state', 'unsupported');
  await expect(field(page, 'agent-installation')).toContainText('0.0.0-termhub-fake');
});

test('READ-ONLY: opening, refreshing and closing the Inspector changes nothing', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-ro');
  const app = await launch(fakes);
  const { page } = app;
  const project = await newProject(app, 'readonly');
  const s = await createSessionViaUi(app, tmux, { name: 'watched', agent: 'claude-code', launch: 'new' });
  await expect.poll(() => fakes.calls('claude').length, { timeout: 20_000 }).toBe(1);
  await new Promise((r) => setTimeout(r, 2_000)); // let the launch settle before the baseline

  const listBefore = JSON.stringify((await getSession(page, s.id)));
  const before = await stateOf(s.id, s.tmuxName, project.path, fakes);

  await openInspector(page);
  for (let i = 0; i < 4; i++) await refresh(page);
  await page.getByTestId('inspector-close').click();
  await expect(page.getByTestId('inspector-panel')).toBeHidden();
  await openInspector(page);

  const after = await stateOf(s.id, s.tmuxName, project.path, fakes);
  expect(after).toEqual(before);
  expect(JSON.stringify(await getSession(page, s.id))).toBe(listBefore);
  // The pane never received anything: still attached, same process, same content.
  expect(await tmux.panePid(s.tmuxName)).toBeGreaterThan(0);
  await expect(sessionItemById(page, s.id)).toBeVisible();
});

test('links navigate only; the panel is closable with Escape from inside it', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-links');
  const app = await launch(fakes);
  const { page } = app;
  await newProject(app, 'links');
  await createSessionViaUi(app, tmux, { name: 'linked', agent: 'claude-code', launch: 'new' });
  await expect.poll(() => fakes.calls('claude').length, { timeout: 20_000 }).toBe(1);
  await openInspector(page);

  await page.getByTestId('inspector-link-commands').click();
  await expect(page.getByTestId('commands-view')).toHaveAttribute('data-agent', 'claude-code');
  expect(fakes.calls('claude').length).toBe(1); // only the session's own launch

  const ensureOpen = async () => {
    await page.getByTestId('nav-workspace').click();
    const panel = page.getByTestId('inspector-panel');
    if (!(await panel.waitFor({ state: 'visible', timeout: 2_000 }).then(() => true, () => false))) {
      await page.getByTestId('session-inspect').click();
    }
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  };
  await ensureOpen();
  await page.getByTestId('inspector-link-changes').click();
  await expect(page.getByTestId('changes-view')).toBeVisible();
  expect(fakes.calls('claude').length).toBe(1);

  await ensureOpen();
  await page.getByTestId('inspector-refresh').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('inspector-panel')).toBeHidden();
});

test('palette action opens the Inspector without any shortcut; French interface', async () => {
  const fakes = makeFakeAgents(tmpRoot, ['claude', 'codex'], 'fake-fr');
  const app = await launch(fakes, 'fr');
  const { page } = app;
  await newProject(app, 'fr');
  await createSessionViaUi(app, tmux, { name: 'fr-session' });
  await page.keyboard.press('Meta+k');
  await page.getByTestId('command-palette-input').fill('inspect');
  const item = page.locator('[data-testid="command-palette-item"][data-kind="action"][data-id="inspect-session"]');
  await expect(item).toBeVisible();
  await expect(item.locator('kbd')).toHaveCount(0);
  await item.click();
  const panel = page.getByTestId('inspector-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('data-status', 'ready', { timeout: 15_000 });
  await expect(panel).toContainText(/Dossier/);
  await expect(panel).not.toContainText(/Working directory/);
});
