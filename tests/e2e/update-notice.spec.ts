/**
 * Post-MVP: "new version available" notice.
 *
 * The real GitHub API is NEVER contacted: every test points Main at a local
 * HTTP server on 127.0.0.1 (random port) through the TERMHUB_UPDATE_URL test
 * hook (development builds only; it also enables checks, which are otherwise
 * 'unsupported' outside the packaged app). TERMHUB_UPDATE_INITIAL_DELAY_MS
 * shortens the 10 s startup delay.
 *
 * 1. Newer release: status bar pill + notice (version, release page as text,
 *    copy of `brew upgrade --cask termhub`), "Later" hides it for that
 *    version across relaunches; a newer one shows it again.
 * 2. Same version: up-to-date, no pill.
 * 3. Disabled in Settings: persisted, and after a relaunch the server
 *    receives NO request (scheduled nor "Check now"); re-enabling checks.
 * 4. Server errors / malformed answers: error state with a stable code, the
 *    app keeps working.
 * 5. Without the hook (development build): 'unsupported', no request.
 *
 * Isolation: own tmux socket, one temp userData per test; the system
 * clipboard is saved and restored around the copy check.
 */
import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { UpdateStatus } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import { quitAndWait, unwrap } from '../helpers/projects';
import { callApi } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2eupd'));
const RELEASES = 'https://github.com/Aziz-dev-disign/termhub/releases/tag/';
let tmpRoot: string;
const running: LaunchedApp[] = [];

// ---------------------------------------------------------------------------
// Local "GitHub" server
// ---------------------------------------------------------------------------

type Reply = { status: number; body: string };

class FakeReleaseServer {
  private server: Server | null = null;
  reply: Reply = { status: 404, body: '{}' };
  readonly requests: Array<{ method: string; url: string; headers: IncomingHttpHeaders }> = [];

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      this.requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
      res.writeHead(this.reply.status, { 'content-type': 'application/json' });
      res.end(this.reply.body);
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
  }

  get url(): string {
    const { port } = this.server!.address() as AddressInfo;
    return `http://127.0.0.1:${port}/repos/Aziz-dev-disign/termhub/releases/latest`;
  }

  release(tag: string): void {
    this.reply = {
      status: 200,
      body: JSON.stringify({
        tag_name: tag,
        html_url: `${RELEASES}${tag}`,
        published_at: '2026-12-01T10:00:00Z',
        draft: false,
        prerelease: false,
        body: 'Release notes',
      }),
    };
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (server) {
      // Chromium keeps connections alive: close them, or close() never returns.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    }
    this.server = null;
  }
}

const server = new FakeReleaseServer();

test.beforeAll(async () => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2eupd-')));
  await tmux.killServer();
  await server.start();
});

test.beforeEach(() => {
  server.requests.length = 0;
  server.reply = { status: 404, body: '{}' };
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    for (const [i, launched] of running.entries()) {
      await testInfo.attach(`app-logs-${i}.txt`, { body: launched.logs.join(''), contentType: 'text/plain' });
    }
  }
  for (const launched of running.splice(0)) await quitAndWait(launched).catch(() => undefined);
  await tmux.killServer();
});

test.afterAll(async () => {
  await server.stop();
  await tmux.killServer();
  if (tmpRoot) rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function tempUserData(): string {
  return realpathSync(mkdtempSync(path.join(tmpRoot, 'ud-')));
}

async function launch(userDataDir: string, env: Record<string, string> = hookEnv()): Promise<LaunchedApp> {
  const launched = await launchApp(tmux.socket, { userDataDir, env });
  running.push(launched);
  await waitForReady(launched.page);
  return launched;
}

async function quit(launched: LaunchedApp): Promise<void> {
  const i = running.indexOf(launched);
  if (i >= 0) running.splice(i, 1);
  await quitAndWait(launched);
}

function hookEnv(delayMs = 200): Record<string, string> {
  return { TERMHUB_UPDATE_URL: server.url, TERMHUB_UPDATE_INITIAL_DELAY_MS: String(delayMs) };
}

async function updateStatus(page: Page): Promise<UpdateStatus> {
  return unwrap(await callApi<UpdateStatus>(page, 'updates', 'getStatus'), 'updates.getStatus');
}

async function openSettings(page: Page): Promise<void> {
  await page.getByTestId('nav-settings').click();
  await expect(page.getByTestId('view-settings')).toBeVisible();
  await page.getByTestId('updates-panel').scrollIntoViewIfNeeded();
}

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------

test('newer release: pill + notice with the copyable brew command; "Later" hides that version across relaunches', async () => {
  server.release('v99.0.0');
  const userDataDir = tempUserData();
  const a = await launch(userDataDir);
  const { page, app } = a;

  const pill = page.getByTestId('update-pill');
  await expect(pill).toBeVisible({ timeout: 15_000 });
  await expect(pill).toHaveText(/Update available:\s*99\.0\.0/);
  expect(server.requests.length).toBe(1);
  // Fixed path, GET, generic headers only (no user data, no cookies).
  const [req] = server.requests;
  expect(req!.method).toBe('GET');
  expect(req!.url).toBe('/repos/Aziz-dev-disign/termhub/releases/latest');
  expect(req!.headers['user-agent']).toBe('TermHub');
  expect(req!.headers.accept).toBe('application/vnd.github+json');
  expect(req!.headers.cookie).toBeUndefined();
  expect(req!.headers.authorization).toBeUndefined();

  const status = await updateStatus(page);
  expect(status).toMatchObject({
    enabled: true,
    state: 'available',
    latest: { version: '99.0.0', url: `${RELEASES}v99.0.0`, publishedAt: '2026-12-01T10:00:00.000Z' },
    errorCode: null,
    upgradeCommand: 'brew upgrade --cask termhub',
  });

  await pill.click();
  const notice = page.getByTestId('update-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('TermHub 99.0.0 is available');
  await expect(notice).toContainText(`You have ${status.currentVersion}`);
  await expect(notice).toContainText('TermHub does not update itself');
  await expect(page.getByTestId('update-release-url')).toHaveText(`${RELEASES}v99.0.0`);
  // The release page is text, never a link TermHub opens.
  await expect(notice.locator('a')).toHaveCount(0);

  // Copy puts the exact command on the system clipboard (read in Main).
  const saved = await app.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await app.evaluate(({ clipboard }) => clipboard.writeText('termhub-e2e-clipboard-sentinel'));
    await page.getByTestId('update-copy-command').click();
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('brew upgrade --cask termhub');
    await expect(page.getByTestId('update-copy-command')).toHaveAttribute('data-copied', 'true');
  } finally {
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), saved);
  }

  // Close keeps the pill; "Later" hides it for this version.
  await page.getByTestId('update-notice-close').click();
  await expect(notice).toBeHidden();
  await expect(pill).toBeVisible();
  await pill.click();
  await page.getByTestId('update-dismiss').click();
  await expect(notice).toBeHidden();
  await expect(pill).toBeHidden();
  // Settings still tells the truth.
  await openSettings(page);
  await expect(page.getByTestId('updates-state')).toHaveAttribute('data-state', 'available');
  await expect(page.getByTestId('updates-state')).toContainText('TermHub 99.0.0 is available');
  await quit(a);

  // Relaunch: same version stays dismissed (no pill), even though it is still available.
  const b = await launch(userDataDir);
  await expect.poll(async () => (await updateStatus(b.page)).state, { timeout: 15_000 }).toBe('available');
  await settle(300);
  await expect(b.page.getByTestId('update-pill')).toBeHidden();

  // A newer release shows the pill again ("Check now" in Settings).
  server.release('v99.0.1');
  await openSettings(b.page);
  await b.page.getByTestId('updates-check-now').click();
  await expect(b.page.getByTestId('update-pill')).toHaveText(/99\.0\.1/);
  await expect(b.page.getByTestId('updates-checked-at')).not.toHaveText('Not during this session');
});

test('same version: up-to-date, no pill', async () => {
  const userDataDir = tempUserData();
  // The current version is only known once the app runs: answer 404 first.
  const a = await launch(userDataDir, hookEnv(60_000));
  const current = (await updateStatus(a.page)).currentVersion;
  expect(current).toMatch(/^\d+\.\d+\.\d+$/);
  expect((await updateStatus(a.page)).state).toBe('idle');
  expect(server.requests.length).toBe(0);

  server.release(`v${current}`);
  await openSettings(a.page);
  await expect(a.page.getByTestId('updates-current-version')).toHaveText(current);
  await a.page.getByTestId('updates-check-now').click();
  await expect(a.page.getByTestId('updates-state')).toHaveAttribute('data-state', 'up-to-date');
  await expect(a.page.getByTestId('updates-state')).toContainText(`TermHub ${current} is the latest version.`);
  await expect(a.page.getByTestId('update-pill')).toBeHidden();
  expect(server.requests.length).toBe(1);

  // Drafts / pre-releases / foreign pages are ignored (still up-to-date).
  server.reply = {
    status: 200,
    body: JSON.stringify({ tag_name: 'v99.0.0', html_url: 'https://evil.example/x', draft: false, prerelease: false }),
  };
  await a.page.getByTestId('updates-check-now').click();
  await expect.poll(() => server.requests.length).toBe(2);
  await expect(a.page.getByTestId('updates-state')).toHaveAttribute('data-state', 'up-to-date');
  await expect(a.page.getByTestId('update-pill')).toBeHidden();
});

test('disabled in Settings: persisted, and no request at all after a relaunch until re-enabled', async () => {
  server.release('v99.0.0');
  const userDataDir = tempUserData();
  const a = await launch(userDataDir, hookEnv(60_000));
  await openSettings(a.page);
  const toggle = a.page.getByTestId('updates-enabled-toggle');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(a.page.getByTestId('updates-state')).toHaveAttribute('data-state', 'disabled');
  await expect(a.page.getByTestId('updates-check-now')).toBeDisabled();
  await quit(a);
  expect(server.requests.length).toBe(0);

  // Relaunch with an immediate first check: still nothing is requested.
  const b = await launch(userDataDir, hookEnv(0));
  await settle(2_000);
  expect(await updateStatus(b.page)).toMatchObject({ enabled: false, state: 'disabled', latest: null });
  // An explicit API call is refused too (state unchanged, no request).
  expect(unwrap(await callApi<UpdateStatus>(b.page, 'updates', 'checkNow'), 'checkNow').state).toBe('disabled');
  await settle(300);
  expect(server.requests.length).toBe(0);
  await expect(b.page.getByTestId('update-pill')).toBeHidden();

  // Re-enabling checks right away.
  await openSettings(b.page);
  await b.page.getByTestId('updates-enabled-toggle').click();
  await expect(b.page.getByTestId('updates-state')).toHaveAttribute('data-state', 'available');
  await expect(b.page.getByTestId('update-pill')).toBeVisible();
  expect(server.requests.length).toBe(1);

  // Invalid payloads are refused by Main.
  const bad = await callApi(b.page, 'updates', 'setEnabled', { enabled: 'no' });
  expect(bad.ok).toBe(false);
});

test('server errors and malformed answers: error state with a stable code, the app keeps working', async () => {
  server.reply = { status: 500, body: 'boom' };
  const userDataDir = tempUserData();
  const a = await launch(userDataDir, hookEnv(0));
  await expect.poll(async () => (await updateStatus(a.page)).errorCode, { timeout: 15_000 }).toBe('HTTP_500');
  await openSettings(a.page);
  const state = a.page.getByTestId('updates-state');
  await expect(state).toHaveAttribute('data-state', 'error');
  await expect(state).toHaveAttribute('data-error-code', 'HTTP_500');
  await expect(state).toContainText('HTTP 500');

  for (const [reply, code] of [
    [{ status: 200, body: '<html>not json' }, 'INVALID_RESPONSE'],
    [{ status: 200, body: JSON.stringify({ tag_name: 3 }) }, 'INVALID_RESPONSE'],
    [{ status: 403, body: '{"message":"API rate limit exceeded"}' }, 'HTTP_403'],
  ] as const) {
    server.reply = reply;
    await a.page.getByTestId('updates-check-now').click();
    await expect(state).toHaveAttribute('data-error-code', code);
  }
  await expect(a.page.getByTestId('update-pill')).toBeHidden();

  // Network failure: the server is gone.
  await server.stop();
  try {
    await a.page.getByTestId('updates-check-now').click();
    await expect(state).toHaveAttribute('data-error-code', 'NETWORK');
  } finally {
    await server.start();
  }

  // The app is unaffected: the tmux engine is still reported; logs hold neither the URL nor the body.
  await expect(a.page.getByTestId('status-pill')).toHaveAttribute('data-status', 'ok');
  const logs = a.logs.join('');
  expect(logs).toContain('update check failed');
  expect(logs).not.toContain('/repos/Aziz-dev-disign/termhub/releases/latest');
  expect(logs).not.toContain('API rate limit');
});

test('development build without the hook: unsupported, no request', async () => {
  server.release('v99.0.0');
  const a = await launch(tempUserData(), { TERMHUB_UPDATE_INITIAL_DELAY_MS: '0' });
  await settle(1_000);
  expect(await updateStatus(a.page)).toMatchObject({ enabled: true, state: 'unsupported', latest: null });
  expect(unwrap(await callApi<UpdateStatus>(a.page, 'updates', 'checkNow'), 'checkNow').state).toBe('unsupported');
  await openSettings(a.page);
  await expect(a.page.getByTestId('updates-state')).toHaveAttribute('data-state', 'unsupported');
  await expect(a.page.getByTestId('updates-check-now')).toBeDisabled();
  await expect(a.page.getByTestId('update-pill')).toBeHidden();
  expect(server.requests.length).toBe(0);
});
