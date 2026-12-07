/**
 * Phase 9 security regression tests (security audit follow-up: L1, L2, L6,
 * L9a, I2, I4, I9, plus "tmux unavailable").
 *
 * Real, non-simulated: the built Electron app (production `app://` renderer,
 * real CSP headers, real preload, real IPC), real SQLite, real tmux on a
 * unique test socket. The only stub is `shell.openExternal` in Main (recorded,
 * never opens a browser) to prove that nothing is ever opened externally.
 *
 * Parallel-safe isolation: every test has its own tmux socket and its own
 * user-data dir (own termhub.db, own single-instance lock); afterEach kills
 * only that test's tmux server. The real `termhub` socket and the user's data
 * are never touched.
 *
 * Covered by unit tests instead (not duplicated here): SenderValidator with
 * child frames / wrong origins (security/sender.test.ts), app:// handler edge
 * cases (security/app-protocol.test.ts), the per-renderer client cap
 * (services/terminal-service.test.ts), log redaction (logger.test.ts).
 */
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionsListing, SystemInfo, TermHubSession, AttachResult } from '../../packages/shared/src/ipc';
import type { IpcResult } from '../../packages/shared/src/result';
import { APP_DIR, launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectApi, expectErrorCode, listProjects, projectsApi, unwrap } from '../helpers/projects';
import { callApi, sessionsApi } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

let tmux: TmuxHelper;
let current: LaunchedApp | undefined;
const tempDirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

test.beforeEach(async () => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_p9s'));
  await tmux.killServer();
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
  }
  if (current) await current.app.close().catch(() => undefined);
  current = undefined;
  await tmux.killServer();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function launch(env?: Record<string, string>, userDataDir = tempDir('termhub-e2e-p9s-userdata-')): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir, ...(env ? { env } : {}) });
  return current;
}

/** Replaces `shell.openExternal` in Main by a recorder (never opens a browser). */
async function stubOpenExternal(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] };
    g.__opened = [];
    shell.openExternal = async (url: string) => {
      g.__opened.push(url);
    };
  });
}

async function openedExternally(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
}

function mainLogs(launched: LaunchedApp): string {
  return launched.logs.filter((l) => l.startsWith('[main:')).join('');
}

const EXPECTED_CSP_DIRECTIVES = [
  "default-src 'self'",
  "script-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'self'",
];

test('app:// responses carry the production CSP; path traversal never escapes the renderer root', async () => {
  const { page } = await launch();
  await waitForReady(page);
  expect(page.url()).toBe('app://termhub/index.html');

  const probe = await page.evaluate(async () => {
    const res = await fetch('app://termhub/index.html');
    return { status: res.status, csp: res.headers.get('content-security-policy'), nosniff: res.headers.get('x-content-type-options') };
  });
  expect(probe.status).toBe(200);
  expect(probe.nosniff).toBe('nosniff');
  const directives = (probe.csp ?? '').split(';').map((d) => d.trim());
  for (const directive of EXPECTED_CSP_DIRECTIVES) expect(directives).toContain(directive);
  expect(probe.csp).not.toContain('unsafe-eval');
  expect(directives.find((d) => d.startsWith('script-src'))).toBe("script-src 'self'");

  // The CSP is enforced on the live document: an inline script is refused.
  const inlineRan = await page.evaluate(async () => {
    const w = window as unknown as { __inline?: boolean };
    const s = document.createElement('script');
    s.textContent = 'window.__inline = true;';
    document.body.appendChild(s);
    await new Promise((r) => setTimeout(r, 100));
    s.remove();
    return w.__inline === true;
  });
  expect(inlineRan).toBe(false);

  const attempts = [
    'app://termhub/../../etc/passwd',
    'app://termhub/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/passwd',
    'app://termhub/%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fetc%2fpasswd',
    'app://termhub/..%2f..%2f..%2f..%2fetc%2fpasswd',
    'app://termhub/%2e%2e%2fmain%2findex.js',
    'app://termhub/..%2fpreload%2findex.js',
    'app://termhub/%252e%252e%252fmain%252findex.js',
    'app://evil/index.html',
  ];
  const results = await page.evaluate(async (urls) => {
    const out: Array<{ url: string; status: number; body: string }> = [];
    for (const url of urls) {
      try {
        const res = await fetch(url);
        out.push({ url, status: res.status, body: res.status === 200 ? (await res.text()).slice(0, 200) : '' });
      } catch (err) {
        out.push({ url, status: -1, body: String(err) });
      }
    }
    return out;
  }, attempts);
  for (const r of results) {
    expect(r.status, `${r.url} must not be served`).not.toBe(200);
    expect(r.body).not.toContain('root:');
  }
});

test('navigation, window.open and target=_blank links are blocked; nothing is opened externally', async () => {
  const { app, page } = await launch();
  await waitForReady(page);
  await stubOpenExternal(app);

  const opened = await page.evaluate(() => window.open('https://example.invalid/popup') === null);
  expect(opened).toBe(true);

  await page.evaluate(() => {
    const a = document.createElement('a');
    a.href = 'https://example.invalid/blank';
    a.target = '_blank';
    a.textContent = 'x';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  await page.evaluate(() => {
    const a = document.createElement('a');
    a.href = 'http://user:pw@example.invalid/same-window';
    document.body.appendChild(a);
    a.click();
    a.remove();
  });
  await page.evaluate(() => {
    window.location.href = 'https://example.invalid/location';
  });
  await page.waitForTimeout(700);

  expect(page.url()).toBe('app://termhub/index.html');
  expect(app.windows()).toHaveLength(1);
  expect(await openedExternally(app)).toEqual([]);
  // The document was never replaced and the app is still alive and usable. (Read
  // through evaluate: Playwright's locators wait for the cancelled navigation.)
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()))).toEqual([
    'app://termhub/index.html',
  ]);
  expect(await page.evaluate(() => document.querySelector('[data-testid="status-pill"]')?.getAttribute('data-status'))).toBe('ok');
  const info = await callApi<SystemInfo>(page, 'system', 'getInfo');
  expect(info.ok).toBe(true);
  const logs = mainLogs(current!);
  expect(logs).toContain('navigation blocked');
  expect(logs).toContain('window.open denied');
  expect(logs).not.toContain('example.invalid');
});

test('IPC: foreign sender rejected, destructive/oversized/nested/extra-key payloads refused', async () => {
  const launched = await launch();
  const { app, page } = launched;
  await waitForReady(page);

  // 1. A webContents TermHub did not create (same preload, same app:// origin) -> FORBIDDEN_SENDER.
  const preload = path.join(APP_DIR, 'out', 'preload', 'index.js');
  const foreign = await app.evaluate(async ({ BrowserWindow }, preloadPath) => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { preload: preloadPath, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    try {
      await win.loadURL('app://termhub/index.html');
      return (await win.webContents.executeJavaScript('window.termhub.system.getInfo()')) as unknown;
    } finally {
      win.destroy();
    }
  }, preload);
  expect(foreign).toMatchObject({ ok: false, error: { code: 'FORBIDDEN_SENDER' } });

  // 2. projects:delete without confirm -> VALIDATION_ERROR, the project stays.
  const folder = tempDir('termhub-e2e-p9s-project-');
  const project = await createProjectApi(page, { path: folder });
  expectErrorCode(await projectsApi.delete(page, { id: project.id } as never), 'VALIDATION_ERROR', 'delete w/o confirm');
  expectErrorCode(
    await projectsApi.delete(page, { id: project.id, confirm: false } as never),
    'VALIDATION_ERROR',
    'delete confirm:false',
  );
  expect((await listProjects(page)).some((p) => p.id === project.id)).toBe(true);

  // 3. Strict schemas: unknown keys are refused.
  expectErrorCode(
    await callApi(page, 'workspace', 'selectProject', { projectId: project.id, extra: 1 }),
    'VALIDATION_ERROR',
    'extra key',
  );

  // 4. Deeply nested payload -> VALIDATION_ERROR IpcResult (not an Electron error).
  const nested = await page.evaluate(async () => {
    let node: unknown = { type: 'pane', paneId: 'p', target: { kind: 'empty' } };
    // ~800 levels: below contextBridge's own 1000-level limit, far above MAX_IPC_PAYLOAD_DEPTH (64).
    for (let i = 0; i < 400; i += 1) {
      node = { type: 'split', direction: 'row', ratio: 0.5, first: node, second: { type: 'pane', paneId: `q${i}`, target: { kind: 'empty' } } };
    }
    const layout = { version: 1, tabs: [{ id: 't', root: node, activePaneId: 'p' }], activeTabId: 't' };
    const api = (window as unknown as { termhub: { workspace: { saveLayout(req: unknown): Promise<unknown> } } }).termhub;
    try {
      return await api.workspace.saveLayout({ layout });
    } catch (err) {
      return { thrown: String(err) };
    }
  });
  expect(nested).toEqual({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Payload too deeply nested' } });

  // 5. terminal:write over MAX_WRITE_LENGTH and out-of-bounds terminal:resize are dropped.
  const created = await sessionsApi.create(page, {
    projectId: project.id,
    agentType: 'shell',
    startup: { mode: 'shell' },
    cols: 80,
    rows: 24,
  });
  const session = unwrap(created as IpcResult<TermHubSession>, 'sessions.create');
  await waitForShell(tmux, session.tmuxSessionName);
  const { clientId } = unwrap(
    await callApi<AttachResult>(page, 'terminal', 'attach', { sessionName: session.tmuxSessionName, cols: 80, rows: 24 }),
    'terminal.attach',
  );
  await page.evaluate((id) => {
    const api = (window as unknown as { termhub: { terminal: { write(r: unknown): void; resize(r: unknown): void } } }).termhub;
    api.terminal.write({ clientId: id, data: `echo ${'Z'.repeat(1024 * 1024 + 1)}` });
    api.terminal.resize({ clientId: id, cols: 5000, rows: 24 });
    api.terminal.resize({ clientId: id, cols: 100, rows: 0 });
    api.terminal.resize({ clientId: id, cols: 100, rows: 30, extra: true });
    api.terminal.write({ clientId: id, data: 'echo SEC_$((20+22))\r' });
  }, clientId);
  await expect.poll(async () => tmux.capturePane(session.tmuxSessionName), { timeout: 10_000 }).toContain('SEC_42');
  expect(await tmux.capturePane(session.tmuxSessionName)).not.toContain('ZZZZZZZZZZ');
  const width = (await tmux.run(['display-message', '-p', '-t', `=${session.tmuxSessionName}:`, '#{window_width}x#{window_height}'])).stdout.trim();
  expect(width).toBe('80x24');
  const logs = mainLogs(launched);
  expect(logs).toMatch(/ignored invalid message[\s\S]*terminal:write/);
  expect(logs).toMatch(/ignored invalid message[\s\S]*terminal:resize/);
  expect(logs).not.toContain('ZZZZZZZZZZ');

  unwrap(await callApi(page, 'terminal', 'detach', { clientId }), 'terminal.detach');
  unwrap(await sessionsApi.stop(page, { id: session.id, confirm: true }), 'sessions.stop');
  expect(await tmux.hasSession(session.tmuxSessionName)).toBe(false);
});

test('userData directory is tightened to 0700 at startup', async () => {
  const userDataDir = tempDir('termhub-e2e-p9s-mode-');
  chmodSync(userDataDir, 0o755);
  const { page } = await launch(undefined, userDataDir);
  await waitForReady(page);
  await expect.poll(() => statSync(userDataDir).mode & 0o777).toBe(0o700);
  expect(mainLogs(current!)).toContain('userData directory permissions tightened');
});

test('tmux unavailable: the app starts, says so clearly, projects work, session actions are refused cleanly', async () => {
  const missing = path.join(tempDir('termhub-e2e-p9s-notmux-'), 'bin', 'tmux');
  mkdirSync(path.dirname(missing), { recursive: true });
  const launched = await launch({ TERMHUB_TMUX_PATH: missing });
  const { page } = launched;
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  const pill = page.getByTestId('status-pill');
  await expect(pill).toHaveAttribute('data-status', 'error', { timeout: 15_000 });
  await expect(pill).toContainText(/tmux/i);

  const info = unwrap(await callApi<SystemInfo>(page, 'system', 'getInfo'), 'system.getInfo');
  expect(info.tmux.available).toBe(false);
  if (!info.tmux.available) {
    expect(info.tmux.reason).toMatch(/tmux was not found/);
    expect(info.tmux.reason).not.toContain('/');
  }
  expect(info.database.status).toBe('ready');

  // Projects keep working.
  const folder = tempDir('termhub-e2e-p9s-project-');
  const project = await createProjectApi(page, { path: folder });
  expect((await listProjects(page)).map((p) => p.id)).toContain(project.id);

  // Session listing answers (not reconciled); terminal actions are refused with TMUX_NOT_FOUND.
  const list = unwrap(await callApi<SessionsListing>(page, 'sessions', 'list'), 'sessions.list');
  expect(list.reconciled).toBe(false);
  expectErrorCode(
    await sessionsApi.create(page, { projectId: project.id, agentType: 'shell', startup: { mode: 'shell' }, cols: 80, rows: 24 }),
    'TMUX_NOT_FOUND',
    'sessions.create',
  );
  expectErrorCode(
    await callApi(page, 'terminal', 'attach', { sessionName: 'termhub_nope', cols: 80, rows: 24 }),
    'TMUX_NOT_FOUND',
    'terminal.attach',
  );
  expect(list.sessions).toEqual([]);

  // Nothing was started on the test socket; the app is still responsive.
  expect(await tmux.listSessions()).toEqual([]);
  unwrap(await projectsApi.delete(page, { id: project.id, confirm: true }), 'projects.delete');
  expect(pageErrors).toEqual([]);
  expect(mainLogs(launched)).not.toContain(missing);
});
