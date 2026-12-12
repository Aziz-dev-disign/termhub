/**
 * Phase 6 acceptance tests: Workspace (tabs, split panes, layout persistence,
 * Cmd+K palette, terminal context menu, sidebar expansion) —
 * IMPLEMENTATION_PLAN.md §9, CAHIER_DES_CHARGES.md §8 and §14, CLAUDE.md §5.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket, real shells and processes. The only stub is the native
 * folder picker (dialog.showOpenDialog in Main), which Playwright cannot drive.
 * Assertions check the REAL tmux state (clients per session, client sizes,
 * control-mode flag, processes alive), not only the DOM.
 *
 * Isolation: every test has its own tmux socket (uniqueSocketName) and its
 * own user-data dir; afterEach kills only that test server and removes its
 * socket file. The real `termhub` socket and the user's data are never touched.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, projectItem, quitAndWait, unwrap, type Project } from '../helpers/projects';
import { ensureProject, listing, refreshSessions, sessionItemById, sessionsApi } from '../helpers/sessions';
import { TmuxHelper, isPidAlive, parentPid, uniqueSocketName } from '../helpers/tmux';
import {
  activePane,
  activeTab,
  allAttachedPanes,
  allPaneInfos,
  attachProcesses,
  attachedPanes,
  clickMenuClosePane,
  dividers,
  createShellApi,
  dbLayout,
  expectClientCounts,
  focusPane,
  menuItemInfo,
  paneBySession,
  paneInfos,
  paneRowLines,
  paneRows,
  panes,
  pickInPicker,
  pickerItem,
  psRows,
  sidebarProjectSessionItem,
  tabIds,
  tabs,
  tmuxClients,
  typeInPane,
  windowCount,
  writeRawLayout,
} from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e6-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2e6'));
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${testInfo.testId.slice(0, 8)}-`)));
});

test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus && current) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
    const clients = await tmuxClients(tmux).catch((e) => String(e));
    await testInfo.attach('tmux-clients.json', { body: JSON.stringify(clients, null, 2), contentType: 'application/json' });
  }
  await quitAndWait(current).catch(() => undefined);
  current = undefined;
  await tmux.killServer();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function launch(): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  return current;
}

async function relaunch(): Promise<LaunchedApp> {
  await quitAndWait(current);
  current = undefined;
  return launch();
}

interface Setup {
  launched: LaunchedApp;
  page: Page;
  project: Project;
  s: TermHubSession[];
}

/** Launch, make a project and `names.length` shell sessions (API, nothing shown yet). */
async function setup(names: string[]): Promise<Setup> {
  const launched = await launch();
  const project = await ensureProject(launched);
  const s: TermHubSession[] = [];
  for (const name of names) s.push(await createShellApi(launched.page, project.id, name, tmux));
  for (const x of s) await waitForShell(tmux, x.tmuxSessionName);
  // Nothing is shown and nothing is attached before the user opens something.
  // (selecting the project shows the project view; the workspace stays mounted.)
  await expect(launched.page.getByTestId('workspace-empty')).toHaveCount(1);
  await expect(tabs(launched.page)).toHaveCount(0);
  await expectClientCounts(tmux, {});
  return { launched, page: launched.page, project, s };
}

const tmuxOf = (x: TermHubSession): string => x.tmuxSessionName;

/** Open a session from the sidebar (shows it in the active pane) and wait until attached. */
async function openFromSidebar(page: Page, x: TermHubSession): Promise<Locator> {
  await sessionItemById(page, x.id).click();
  const pane = paneBySession(page, x.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  // Ready = attached AND loader lifted (the first terminal of a fresh profile
  // may be re-attached once at its fitted size before the loader goes).
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  return pane;
}

/** New tab (Cmd+T) showing `x`, picked in the empty pane's picker. */
async function openInNewTab(page: Page, x: TermHubSession): Promise<void> {
  const before = await tabs(page).count();
  await page.keyboard.press('Meta+t');
  await expect(tabs(page)).toHaveCount(before + 1);
  await expect(activePane(page)).toHaveAttribute('data-pane-state', 'empty');
  await pickInPicker(page, x.id);
}

/** Split the active pane (Cmd+D row / Cmd+Shift+D column) and show `x` in the new pane. */
async function splitWith(page: Page, direction: 'row' | 'column', x: TermHubSession): Promise<void> {
  const before = await panes(page).count();
  await page.keyboard.press(direction === 'row' ? 'Meta+d' : 'Meta+Shift+d');
  await expect(panes(page)).toHaveCount(before + 1);
  await expect(activePane(page)).toHaveAttribute('data-pane-state', 'empty');
  await pickInPicker(page, x.id);
  await expect(paneBySession(page, x.id)).toHaveAttribute('data-active', 'true');
}

async function expectNoErrorBanner(page: Page): Promise<void> {
  await expect(page.getByTestId('error-banner')).toHaveCount(0);
  await expect(page.getByTestId('terminal-attach-error')).toHaveCount(0);
}

/** Every tmux client is a CONTROL client spawned by THIS app's main process. */
async function expectClientsOwnedByApp(launched: LaunchedApp): Promise<void> {
  const mainPid = launched.app.process().pid;
  for (const c of await tmuxClients(tmux)) {
    expect(c.control, `client ${c.name} of ${c.session} should be a control-mode client`).toBe(true);
    expect(await parentPid(c.pid), `client ${c.name} should be a child of the main process`).toBe(mainPid);
  }
}

// ---------------------------------------------------------------------------
// 1. Tabs: live tabs stay attached; hidden output is lossless
// ---------------------------------------------------------------------------

// Live tabs (LIVE_WORKSPACE_TABS = 6): the most recently shown tabs keep their
// xterm (hidden) and their tmux client, so switching tabs is a visibility
// toggle. Before live tabs only the visible tab had a client; the suspended
// (detached) re-attach path is covered by live-tabs.spec.ts (7 tabs) and by the
// close + re-open step of the next test.
test('tabs: live tabs keep one client each; a process in a hidden tab keeps running, output lossless', async () => {
  test.setTimeout(120_000);
  const { launched, page, s } = await setup(['Alpha', 'Beta', 'Gamma']);
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];
  const pids = await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))));

  const all = { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 };
  await openFromSidebar(page, a);
  await expect(tabs(page)).toHaveCount(1);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1 });
  await openInNewTab(page, b);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await openInNewTab(page, c);
  await expect(tabs(page)).toHaveCount(3);
  await expectClientCounts(tmux, all);
  await expectClientsOwnedByApp(launched);
  // One pane shown; the hidden live tabs keep their (hidden) xterm: one per tab.
  await expect(panes(page)).toHaveCount(1);
  await expect(page.locator('.xterm')).toHaveCount(3);
  await expect(page.locator('.xterm').filter({ visible: true })).toHaveCount(1);

  const ids = await tabIds(page);
  const clientIdA = await paneBySession(page, a.id).getAttribute('data-client-id');
  // Click a tab: a visibility toggle, no client attached or detached.
  await tabs(page).nth(0).getByTestId('tab-select-btn').click();
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[0]!);
  await expectClientCounts(tmux, all);
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-client-id', clientIdA!);

  // Start a process in A, then hide A's tab while it is still printing.
  const pane = paneBySession(page, a.id);
  await typeInPane(
    page,
    pane,
    'for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo TICK_$i; sleep 0.3; done; echo LOOP_DONE_$((5*5))',
  );
  await expect.poll(() => tmux.capturePane(tmuxOf(a)), { timeout: 10_000 }).toContain('TICK_1');
  await page.keyboard.press('Meta+2');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[1]!);
  await expectClientCounts(tmux, all, 'switching to tab 2 keeps every live tab attached');
  expect(await tmux.capturePane(tmuxOf(a)), 'the loop must still be running when A is hidden').not.toContain(
    'LOOP_DONE_25',
  );
  // The process finishes while A's tab is hidden (A keeps exactly one client).
  await expect.poll(() => tmux.capturePane(tmuxOf(a)), { timeout: 15_000 }).toContain('LOOP_DONE_25');
  expect(await tmux.clientCount(tmuxOf(a))).toBe(1);

  // Next tab (Cmd+Shift+]) then back to tab 1 (Cmd+1): the output produced while hidden is all there.
  await page.keyboard.press('Meta+Shift+BracketRight');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[2]!);
  await expectClientCounts(tmux, all);
  await page.keyboard.press('Meta+1');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[0]!);
  await expectClientCounts(tmux, all);
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-client-id', clientIdA!);
  const rows = paneRows(paneBySession(page, a.id));
  await expect(rows).toContainText('LOOP_DONE_25');
  const lines = await paneRowLines(paneBySession(page, a.id));
  for (let i = 1; i <= 12; i++) expect(lines, `line TICK_${i} after re-attach`).toContain(`TICK_${i}`);
  expect(lines).toContain('LOOP_DONE_25');
  await expectClientsOwnedByApp(launched);

  // Nothing was killed: same sessions, same shells.
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
  for (const pid of pids) expect(isPidAlive(pid)).toBe(true);
  await expectNoErrorBanner(page);
});

// Live tabs: showing the tab again is a visibility toggle (same xterm). The
// snapshot path (fresh attach) is still checked: explicit Detach, then the
// session re-opened from the sidebar (re-attached in the same pane). The
// "re-open in a NEW tab" variant is in live-tabs.spec.ts (known bug).
test('tabs: a full screen with scrollback is shown exactly when its tab is shown again and after a fresh re-attach (no line lost at the bottom)', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Full', 'Other']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const pane = await openFromSidebar(page, a);
  // More output than the screen holds: the snapshot must stitch history + screen.
  await typeInPane(page, pane, 'seq 1 300; echo LAST_LINE_$((1+1))');
  await expect(paneRows(pane)).toContainText('LAST_LINE_2');
  const before = await paneRowLines(pane);
  expect(before.slice(-2)[0]).toBe('LAST_LINE_2');

  await openInNewTab(page, b);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await page.keyboard.press('Meta+1');
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await expect
    .poll(() => paneRowLines(paneBySession(page, a.id)), { message: 'same screen when shown again' })
    .toEqual(before);

  // Fresh attach: explicit Detach of A, re-open A from the sidebar (same pane, new client + snapshot).
  const oldClient = await paneBySession(page, a.id).getAttribute('data-client-id');
  await page.getByTestId('detach-btn').click();
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 });
  await openFromSidebar(page, a);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await expect(paneBySession(page, a.id)).not.toHaveAttribute('data-client-id', oldClient!);
  await expect
    .poll(() => paneRowLines(paneBySession(page, a.id)), { message: 'same screen after re-attach' })
    .toEqual(before);
});

// ---------------------------------------------------------------------------
// 2. Close pane / close tab (button, native menu, real Cmd+W): detach only
// ---------------------------------------------------------------------------

test('close pane / close tab (buttons, native menu, real Cmd+W) only detach; the window stays open', async () => {
  test.setTimeout(120_000);
  const { launched, page, s } = await setup(['One', 'Two', 'Three']);
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];
  const { app } = launched;

  // The native menu owns Cmd+W ("Close Pane"); "Close Window" moved to Cmd+Shift+W.
  const closePane = await menuItemInfo(app, 'close-pane');
  expect(closePane?.accelerator).toMatch(/^(CmdOrCtrl|CommandOrControl|Cmd|Command)\+W$/);

  // A long-running process in each session.
  await openFromSidebar(page, a);
  await splitWith(page, 'row', b);
  await splitWith(page, 'column', c);
  for (const x of s) await typeInPane(page, paneBySession(page, x.id), 'sleep 1000');
  await expect.poll(async () => Promise.all(s.map((x) => paneCommandOf(x)))).toEqual(['sleep', 'sleep', 'sleep']);
  const pids = await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))));
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 });

  // 1) Pane close button (header) on C.
  await paneBySession(page, c.id).getByTestId('pane-close-btn').click();
  await expect(panes(page)).toHaveCount(2);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });

  // 2) Native menu item "Close Pane" closes exactly the active pane (B).
  await focusPane(paneBySession(page, b.id));
  await clickMenuClosePane(app);
  await expect(panes(page)).toHaveCount(1);
  await expect(paneBySession(page, a.id)).toHaveCount(1);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1 });

  // 3) A real Cmd+W key press closes exactly ONE pane (menu + keydown are deduplicated).
  await splitWith(page, 'row', b);
  await splitWith(page, 'row', c);
  await expect(panes(page)).toHaveCount(3);
  await focusPane(paneBySession(page, c.id));
  // Known limitation (reported): the renderer deduplicates menu + keydown closes
  // with a 250 ms TIME window, so a Cmd+W pressed < 250 ms after the previous
  // close (the menu click above, when the machine is fast) is swallowed.
  // Leave a real-user gap; the guarantee tested is "one press closes one pane".
  await page.waitForTimeout(300);
  await page.keyboard.press('Meta+w');
  await expect(panes(page)).toHaveCount(2);
  await page.waitForTimeout(600); // a duplicate close would land within this window
  await expect(panes(page)).toHaveCount(2);
  await expect(paneBySession(page, c.id)).toHaveCount(0);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });

  // 4) Tab close button closes the whole tab (both panes detached).
  await openInNewTab(page, c);
  await expect(tabs(page)).toHaveCount(2);
  await tabs(page).nth(0).getByTestId('tab-close-btn').click({ force: true }); // hover-revealed on inactive tabs
  await expect(tabs(page)).toHaveCount(1);
  await expectClientCounts(tmux, { [tmuxOf(c)]: 1 });

  // 5) Cmd+W on the last pane closes the last tab; another Cmd+W does NOT close the window.
  await focusPane(paneBySession(page, c.id));
  await page.keyboard.press('Meta+w');
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.getByTestId('workspace-empty')).toBeVisible();
  await expectClientCounts(tmux, {});
  await page.keyboard.press('Meta+w');
  await clickMenuClosePane(app);
  await page.waitForTimeout(500);
  expect(await windowCount(app)).toBe(1);
  await expect(page.getByTestId('status-pill')).toBeVisible();

  // Nothing was killed: sessions, shells and their `sleep` processes are alive.
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
  for (const pid of pids) expect(isPidAlive(pid)).toBe(true);
  expect(await Promise.all(s.map((x) => paneCommandOf(x)))).toEqual(['sleep', 'sleep', 'sleep']);
  for (const x of s) expect((await listing(page)).sessions.find((y) => y.id === x.id)?.status).toBe(x.status);
  await expectNoErrorBanner(page);
});

async function paneCommandOf(x: TermHubSession): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${x.tmuxSessionName}:`, '#{pane_current_command}']);
  return r.stdout.trim();
}

// ---------------------------------------------------------------------------
// 3. Split view: 4 panes max, own client + size each, input isolation, divider
// ---------------------------------------------------------------------------

interface PaneGeometry {
  sessionId: string;
  screenWidth: number;
  rowCount: number;
}

async function paneGeometry(page: Page): Promise<PaneGeometry[]> {
  return panes(page).evaluateAll((els) =>
    els.map((e) => {
      const el = e as unknown as {
        getAttribute(n: string): string | null;
        querySelector(s: string): { getBoundingClientRect(): { width: number }; children: { length: number } } | null;
      };
      return {
        sessionId: el.getAttribute('data-session-id') ?? '',
        screenWidth: el.querySelector('.xterm-screen')?.getBoundingClientRect().width ?? 0,
        rowCount: el.querySelector('.xterm-rows')?.children.length ?? 0,
      };
    }),
  );
}

/**
 * Each pane's tmux client has the size of ITS xterm: rows = rendered rows,
 * and xterm's screen width / client_width is the same cell width for every
 * pane (same font), i.e. client_width = that pane's cols.
 */
async function expectClientSizesMatchPanes(page: Page, s: TermHubSession[]): Promise<void> {
  await expect
    .poll(
      async () => {
        const geo = await paneGeometry(page);
        const clients = await tmuxClients(tmux);
        const problems: string[] = [];
        const cells: number[] = [];
        for (const g of geo) {
          const x = s.find((y) => y.id === g.sessionId);
          const cl = clients.filter((c) => c.session === x?.tmuxSessionName);
          if (!x || cl.length !== 1) {
            problems.push(`${g.sessionId}: ${cl.length} clients`);
            continue;
          }
          const client = cl[0]!;
          if (client.height !== g.rowCount) problems.push(`${x.name}: height ${client.height} != rows ${g.rowCount}`);
          cells.push(g.screenWidth / client.width);
        }
        const spread = cells.length ? Math.max(...cells) - Math.min(...cells) : 0;
        if (spread > 0.05) problems.push(`cell widths differ: ${cells.map((n) => n.toFixed(3)).join(',')}`);
        return problems;
      },
      { message: 'every pane client should have its own pane size', timeout: 15_000 },
    )
    .toEqual([]);
}

test('split view: up to 4 panes (5th refused), own client and size each, input to the active pane only, divider drag resizes', async () => {
  test.setTimeout(150_000);
  const { launched, page, s } = await setup(['North', 'South', 'East', 'West', 'Extra']);
  const [a, b, c, d, e] = s as [TermHubSession, TermHubSession, TermHubSession, TermHubSession, TermHubSession];

  await openFromSidebar(page, a);
  const singleWidth = (await tmuxClients(tmux))[0]!.width;
  await splitWith(page, 'row', b);
  await expect(dividers(page)).toHaveAttribute('data-direction', 'row');
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await expectClientSizesMatchPanes(page, [a, b]);
  // Side by side: each client is roughly half of the single pane's width.
  await expect
    .poll(async () => (await tmuxClients(tmux)).find((x) => x.session === tmuxOf(a))?.width ?? 0)
    .toBeLessThan(singleWidth * 0.6);

  // Divider drag: ratio changes, A's client shrinks, B's grows.
  const divider = dividers(page);
  const ratio0 = Number(await divider.getAttribute('data-ratio'));
  const widthOf = async (x: TermHubSession): Promise<number> =>
    (await tmuxClients(tmux)).find((y) => y.session === tmuxOf(x))?.width ?? 0;
  const [wa0, wb0] = [await widthOf(a), await widthOf(b)];
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 200, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await divider.getAttribute('data-ratio'))).toBeLessThan(ratio0 - 0.1);
  await expect.poll(() => widthOf(a), { message: "A's client should shrink" }).toBeLessThan(wa0 - 10);
  await expect.poll(() => widthOf(b), { message: "B's client should grow" }).toBeGreaterThan(wb0 + 10);
  await expectClientSizesMatchPanes(page, [a, b]);
  // Clamped to SPLIT_RATIO_MIN (0.15).
  const box2 = (await divider.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.mouse.move(2, box2.y + box2.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(divider).toHaveAttribute('data-ratio', '0.150');

  // Up to 4 panes: split B (column) with C, then C (row) with D.
  await splitWith(page, 'column', c);
  await splitWith(page, 'row', d);
  await expect(panes(page)).toHaveCount(4);
  await expect(activeTab(page)).toHaveAttribute('data-pane-count', '4');
  await expect(dividers(page)).toHaveCount(3);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1, [tmuxOf(d)]: 1 });
  await expectClientsOwnedByApp(launched);
  await expectClientSizesMatchPanes(page, [a, b, c, d]);
  const clientIds = (await paneInfos(page)).map((p) => p.clientId);
  expect(new Set(clientIds).size, 'each pane has its own client id').toBe(4);
  expect(clientIds.every((id) => id.length > 0)).toBe(true);

  // 5th split refused (both directions): still 4 panes, E never attached.
  await page.keyboard.press('Meta+d');
  await expect(page.getByTestId('error-banner')).toHaveAttribute('data-error-code', 'PANE_LIMIT');
  await page.keyboard.press('Meta+Shift+d');
  await page.waitForTimeout(400);
  await expect(panes(page)).toHaveCount(4);
  expect(await tmux.clientCount(tmuxOf(e))).toBe(0);
  await page.getByTestId('error-banner').getByRole('button', { name: 'Dismiss error' }).click();

  // Typing goes to the active pane only.
  for (const target of [c, a]) {
    const marker = `ONLY_${target.name.toUpperCase()}`;
    await typeInPane(page, paneBySession(page, target.id), `echo ${marker}_$((6*7))`);
    await expect.poll(() => tmux.capturePane(tmuxOf(target))).toContain(`${marker}_42`);
    await expect(paneRows(paneBySession(page, target.id))).toContainText(`${marker}_42`);
    for (const other of [a, b, c, d].filter((x) => x.id !== target.id)) {
      expect(await tmux.capturePane(tmuxOf(other)), `input must not leak into ${other.name}`).not.toContain(marker);
    }
  }
  await expectNoErrorBanner(page);
});

// ---------------------------------------------------------------------------
// 4. One session per pane
// ---------------------------------------------------------------------------

test('one session per pane: opening a session already shown focuses its tab/pane, never a second client', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Left', 'Right', 'Solo']);
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];

  await openFromSidebar(page, a);
  await splitWith(page, 'row', b);
  await openInNewTab(page, c);
  const ids = await tabIds(page);
  // Live tabs: tab 1 (A | B) stays attached while tab 2 (C) is shown.
  const all = { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 };
  await expectClientCounts(tmux, all);

  // A (hidden tab 1) from the sidebar: tab 1 becomes active with A's pane active; C keeps its pane.
  await sessionItemById(page, a.id).click();
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[0]!);
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-active', 'true');
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached');
  await expect(tabs(page)).toHaveCount(2);
  await expectClientCounts(tmux, all);

  // B (same tab, other pane) via the palette: focuses B's pane, no new tab, no new client.
  await page.keyboard.press('Meta+k');
  await page.getByTestId('command-palette-input').fill('Right');
  await expect(page.locator(`[data-testid="command-palette-item"][data-id="${b.id}"]`)).toBeVisible();
  await page.locator(`[data-testid="command-palette-item"][data-id="${b.id}"]`).click();
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-active', 'true');
  await expect(tabs(page)).toHaveCount(2);
  await expectClientCounts(tmux, all);

  // C via the palette with Option ("show in the current pane" since live tabs; was "new tab"):
  // already shown → focuses tab 2, never a duplicate or a third tab.
  await page.keyboard.press('Meta+k');
  await page.getByTestId('command-palette-input').fill('Solo');
  await page.locator(`[data-testid="command-palette-item"][data-id="${c.id}"]`).click({ modifiers: ['Alt'] });
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[1]!);
  await expect(tabs(page)).toHaveCount(2);
  await expectClientCounts(tmux, all);

  // An empty pane's picker never lists sessions shown elsewhere.
  await page.keyboard.press('Meta+d');
  await expect(page.getByTestId('pane-session-picker')).toBeVisible();
  for (const x of [a, b, c]) await expect(pickerItem(page, x.id)).toHaveCount(0);
  await expectNoErrorBanner(page);
});

// ---------------------------------------------------------------------------
// 5. Layout persistence across a full quit
// ---------------------------------------------------------------------------

// Live tabs: before the quit every shown tab stays attached; after the relaunch
// only the visible tab attaches, the others attach when shown (and then stay live).
test('layout persistence: tabs, splits, ratios and active pane restored after a full quit; only visible panes attached', async () => {
  test.setTimeout(180_000);
  let { launched, page, s } = await setup(['Web', 'Api', 'Worker', 'Db', 'Scratch']);
  const [a, b, c, d, e] = s as [TermHubSession, TermHubSession, TermHubSession, TermHubSession, TermHubSession];

  // Tab 1: A | B (ratio dragged), tab 2: C / D (stacked), tab 3: E.
  await openFromSidebar(page, a);
  await splitWith(page, 'row', b);
  await openInNewTab(page, c);
  await splitWith(page, 'column', d);
  await openInNewTab(page, e);
  await page.keyboard.press('Meta+1');
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1, [tmuxOf(d)]: 1, [tmuxOf(e)]: 1 });
  const divider = dividers(page);
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 150, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Number(await divider.getAttribute('data-ratio'))).toBeLessThan(0.45);
  const ratio = (await divider.getAttribute('data-ratio'))!;
  await typeInPane(page, paneBySession(page, a.id), 'echo BEFORE_QUIT_$((10+1))');
  await expect(paneRows(paneBySession(page, a.id))).toContainText('BEFORE_QUIT_11');
  await focusPane(paneBySession(page, b.id)); // active pane = B
  const ids = await tabIds(page);
  const shellPids = await Promise.all([a, b, d].map((x) => tmux.panePid(tmuxOf(x))));

  // Delete E (stop + delete, explicit) while its tab is hidden: its pane becomes empty.
  unwrap(await sessionsApi.stop(page, { id: e.id, confirm: true }), 'stop E');
  unwrap(await sessionsApi.delete(page, { id: e.id, confirm: true }), 'delete E');
  await refreshSessions(page);
  await page.waitForTimeout(800); // > save debounce
  const tmuxBefore = (await tmux.listSessions()).sort();
  expect(tmuxBefore).toEqual([a, b, c, d].map(tmuxOf).sort());

  // Full quit: tmux sessions survive, no client left.
  await quitAndWait(launched);
  current = undefined;
  expect((await tmux.listSessions()).sort()).toEqual(tmuxBefore);
  await expectClientCounts(tmux, {});
  const saved = dbLayout(userDataDir);
  expect(saved?.tabs.map((t) => t.id)).toEqual(ids);
  expect(saved?.activeTabId).toBe(ids[0]);
  // C is stopped while TermHub is closed (its process ends).
  await tmux.run(['kill-session', '-t', `=${tmuxOf(c)}`]);

  launched = await launch();
  page = launched.page;
  await expect(tabs(page)).toHaveCount(3);
  expect(await tabIds(page)).toEqual(ids);
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[0]!);
  await expect(activeTab(page)).toHaveAttribute('data-pane-count', '2');
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-active', 'true');
  await expect(dividers(page)).toHaveAttribute('data-direction', 'row');
  await expect(dividers(page)).toHaveAttribute('data-ratio', ratio);
  // Visible panes re-attached (history intact), hidden ones (D) NOT attached.
  await expect(paneRows(paneBySession(page, a.id))).toContainText('BEFORE_QUIT_11');
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await expectClientsOwnedByApp(launched);
  await page.waitForTimeout(1000);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });

  // Tab 2: C ended (ended panel, never restarted), D attached on show.
  await page.keyboard.press('Meta+2');
  await expect(activeTab(page)).toHaveAttribute('data-pane-count', '2');
  await expect(dividers(page).and(page.locator('[data-direction="column"]'))).toHaveCount(1);
  await expect(paneBySession(page, c.id)).toHaveAttribute('data-pane-state', 'ended', { timeout: 15_000 });
  await expect(paneBySession(page, c.id).getByTestId('session-ended-panel')).toBeVisible();
  await expect(paneBySession(page, d.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(d)]: 1 });

  // Tab 3: E was deleted → empty pane (session picker).
  await page.keyboard.press('Meta+3');
  await expect(panes(page)).toHaveCount(1);
  await expect(activePane(page)).toHaveAttribute('data-pane-state', 'empty');
  await expect(page.getByTestId('pane-session-picker').filter({ visible: true })).toBeVisible();
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(d)]: 1 });

  // Restore never created, restarted or relaunched anything.
  expect((await tmux.listSessions()).sort()).toEqual([a, b, d].map(tmuxOf).sort());
  for (const pid of shellPids) expect(isPidAlive(pid)).toBe(true);
  expect((await listing(page)).sessions.find((x) => x.id === c.id)?.status).not.toBe('running');
  await expectNoErrorBanner(page);
});

test('layout change made right before quitting is persisted (no debounce loss on quit)', async () => {
  test.setTimeout(90_000);
  let { launched, page, s } = await setup(['First', 'Second']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  await openFromSidebar(page, a);
  await openInNewTab(page, b);
  await page.waitForTimeout(700); // the 2-tab layout (tab 2 active) is saved
  const ids = await tabIds(page);
  // Switch back to tab 1 and quit right away (as a user pressing Cmd+1 then Cmd+Q).
  await page.keyboard.press('Meta+1');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[0]!);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 }); // live tabs
  await quitAndWait(launched);
  current = undefined;
  expect(dbLayout(userDataDir)?.activeTabId, 'the active tab at quit is the one saved').toBe(ids[0]);

  launched = await launch();
  page = launched.page;
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ids[0]!);
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1 });
});

async function expectDefaultLayoutAfterCorruption(label: string, raw: string): Promise<void> {
  const { launched, page, s } = await setup(['Survivor']);
  const [a] = s as [TermHubSession];
  await openFromSidebar(page, a);
  await page.waitForTimeout(600); // > save debounce
  await quitAndWait(launched);
  current = undefined;
  writeRawLayout(userDataDir, raw);

  const next = await launch();
  const p = next.page;
  // Default layout = the Phase 4 fallback: the last active session in one tab, attached (it is live).
  await expect(tabs(p), label).toHaveCount(1);
  await expect(paneBySession(p, a.id), label).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1 });
  await expect(p.getByTestId('sidebar')).toBeVisible();
  const logs = next.logs.join('');
  expect(logs, `${label}: no renderer crash`).not.toContain('[renderer:pageerror]');
  expect(logs, `${label}: the stored content is never logged`).not.toMatch(/SECRET_LAYOUT_MARKER/);
  expect(await tmux.hasSession(tmuxOf(a))).toBe(true);
}

test('corrupted layout (not JSON) in SQLite: the app starts with the default layout, no crash, content never logged', async () => {
  test.setTimeout(90_000);
  await expectDefaultLayoutAfterCorruption('not JSON', '{"version":1,"tabs":[SECRET_LAYOUT_MARKER_1');
});

test('schema-invalid layout JSON in SQLite: the app starts with the default layout, no crash, content never logged', async () => {
  test.setTimeout(90_000);
  await expectDefaultLayoutAfterCorruption(
    'schema-invalid (duplicate pane ids)',
    JSON.stringify({
      version: 1,
      activeTabId: 't1',
      marker: 'SECRET_LAYOUT_MARKER_2',
      tabs: [
        {
          id: 't1',
          activePaneId: 'p1',
          root: {
            type: 'split',
            direction: 'row',
            ratio: 0.5,
            first: { type: 'pane', paneId: 'p1', target: { kind: 'empty' } },
            second: { type: 'pane', paneId: 'p1', target: { kind: 'empty' } },
          },
        },
      ],
    }),
  );
});

// ---------------------------------------------------------------------------
// 6. Cmd+K palette, Cmd+Shift+K clear, terminal context menu
// ---------------------------------------------------------------------------

test('Cmd+K palette: search by name and by project path, Enter opens, actions work, Esc closes', async () => {
  test.setTimeout(120_000);
  const { launched, page, s } = await setup(['alpha-build', 'beta-logs']);
  const [, b] = s as [TermHubSession, TermHubSession];
  const otherDir = path.join(userDataDir, 'e2e-projects', 'zqx-unique-folder');
  mkdirSync(otherDir, { recursive: true });
  const other = await createProjectViaUi(page, launched.app, otherDir);
  const g = unwrap(
    await sessionsApi.create(page, {
      projectId: other.id,
      name: 'gamma',
      agentType: 'shell',
      startup: { mode: 'shell' },
      cols: 80,
      rows: 24,
    }),
    'create gamma',
  );
  await refreshSessions(page);
  await waitForShell(tmux, g.tmuxSessionName);

  const palette = page.getByTestId('command-palette');
  const input = page.getByTestId('command-palette-input');
  const item = (id: string): Locator => page.locator(`[data-testid="command-palette-item"][data-id="${id}"]`);

  // By name, Enter opens it (first result selected).
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  await expect(input).toBeFocused();
  await input.fill('beta');
  await expect(page.getByTestId('command-palette-item').first()).toHaveAttribute('data-id', b.id);
  await expect(page.getByTestId('command-palette-item').first()).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 });

  // By project path: the session of that project is listed; arrows + Enter open it.
  await page.getByTestId('nav-search').click();
  await expect(palette).toBeVisible();
  await input.fill('zqx-unique-folder');
  // The terminal attached just before must not take the focus from the
  // palette: the query and the arrows are for the palette, not the shell.
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('zqx-unique-folder');
  await expect(item(g.id)).toBeVisible();
  await expect(item(g.id)).toHaveAttribute('data-kind', 'session');
  await expect(item(other.id)).toHaveAttribute('data-kind', 'project');
  const selectedItem = page.locator('[data-testid="command-palette-item"][data-selected="true"]');
  for (let i = 0; i < 5 && (await item(g.id).getAttribute('data-selected')) !== 'true'; i++) {
    const before = await selectedItem.getAttribute('data-index');
    await page.keyboard.press('ArrowDown');
    // Wait for the move to render before deciding to press again.
    if (before !== null) await expect(selectedItem).not.toHaveAttribute('data-index', before);
  }
  await expect(item(g.id)).toHaveAttribute('data-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(paneBySession(page, g.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  // Enter opens a session not shown in a NEW tab (live tabs): B's tab stays attached.
  await expect(tabs(page)).toHaveCount(2);
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1, [tmuxOf(g as TermHubSession)]: 1 });

  // No result.
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  await expect(input).toBeFocused();
  await input.fill('zzzz-nothing-matches-this-qqq');
  await expect(page.getByTestId('command-palette-empty')).toBeVisible();
  // Esc closes, nothing opened or typed.
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();

  // Actions: Settings, New session…
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  await input.fill('settings');
  await expect(item('settings')).toHaveAttribute('data-kind', 'action');
  await item('settings').click();
  await expect(palette).toBeHidden();
  await expect(page.getByTestId('nav-settings')).toHaveAttribute('data-active', 'true');
  await page.getByTestId('nav-workspace').click();
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  await input.fill('new session');
  await expect(item('new-session')).toBeVisible();
  await item('new-session').click();
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toBeHidden();

  // Selecting a project result shows the project.
  await page.keyboard.press('Meta+k');
  await expect(palette).toBeVisible();
  await input.fill('zqx-unique');
  await item(other.id).click();
  await expect(projectItem(page, other.id)).toHaveAttribute('data-selected', 'true');
  expect(launched.logs.join('')).not.toContain('[renderer:pageerror]');
});

test('Cmd+Shift+K clears the terminal, Cmd+K does not; context menu Copy / Paste / Select all / Clear / Find', async () => {
  test.setTimeout(120_000);
  const { launched, page, s } = await setup(['Clear']);
  const [a] = s as [TermHubSession];
  const pane = await openFromSidebar(page, a);
  const rows = paneRows(pane);

  await typeInPane(page, pane, 'echo CLEAR_ME_$((7*3))');
  await expect(rows).toContainText('CLEAR_ME_21');

  // Cmd+K opens the palette and does NOT clear (nor type a "k").
  await page.keyboard.press('Meta+k');
  await expect(page.getByTestId('command-palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('command-palette')).toBeHidden();
  await expect(rows).toContainText('CLEAR_ME_21');
  await typeInPane(page, pane, 'echo AFTER_K_$((2+3))');
  await expect.poll(() => tmux.capturePane(tmuxOf(a))).toContain('AFTER_K_5');
  expect(await tmux.capturePane(tmuxOf(a))).not.toMatch(/command not found/);

  // Cmd+Shift+K clears the local terminal (tmux history is untouched).
  await focusPane(pane);
  await page.keyboard.press('Meta+Shift+k');
  await expect(rows).not.toContainText('CLEAR_ME_21');
  expect(await tmux.capturePane(tmuxOf(a))).toContain('CLEAR_ME_21');

  // Context menu: Paste goes through Main (webContents.paste) into the shell.
  await launched.app.evaluate(({ clipboard }) => clipboard.writeText('echo PASTED_$((3*4))'));
  const term = pane.getByTestId('terminal-container');
  await term.click({ button: 'right' });
  await expect(page.getByTestId('terminal-context-menu')).toBeVisible();
  await page.getByTestId('terminal-menu-paste').click();
  await expect(page.getByTestId('terminal-context-menu')).toBeHidden();
  await expect.poll(() => tmux.capturePane(tmuxOf(a)), { message: 'pasted text reaches the shell' }).toContain(
    'echo PASTED_$((3*4))',
  );
  await focusPane(pane);
  await page.keyboard.press('Enter');
  await expect.poll(() => tmux.capturePane(tmuxOf(a))).toContain('PASTED_12');
  await expect(rows).toContainText('PASTED_12');

  // Select all + Copy → the clipboard holds the terminal text.
  await launched.app.evaluate(({ clipboard }) => clipboard.writeText(''));
  await term.click({ button: 'right' });
  await page.getByTestId('terminal-menu-select-all').click();
  await term.click({ button: 'right' });
  await expect(page.getByTestId('terminal-menu-copy')).toBeEnabled();
  await page.getByTestId('terminal-menu-copy').click();
  await expect.poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText())).toContain('PASTED_12');

  // Clear from the menu.
  await term.click({ button: 'right' });
  await page.getByTestId('terminal-menu-clear').click();
  await expect(rows).not.toContainText('PASTED_12');

  // Find opens the search overlay.
  await term.click({ button: 'right' });
  await page.getByTestId('terminal-menu-find').click();
  await expect(page.getByTestId('terminal-search')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terminal-search')).toBeHidden();
  await expectNoErrorBanner(page);
});

// ---------------------------------------------------------------------------
// 7. External kill of an attached session
// ---------------------------------------------------------------------------

test('external kill of an attached session: its pane shows "ended", no error banner, no retry, other panes unaffected', async () => {
  test.setTimeout(90_000);
  const { launched, page, s } = await setup(['Victim', 'Bystander']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  await openFromSidebar(page, a);
  await splitWith(page, 'row', b);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  const bClientId = await paneBySession(page, b.id).getAttribute('data-client-id');
  expect(bClientId).toBeTruthy();

  await tmux.run(['kill-session', '-t', `=${tmuxOf(a)}`]);
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'ended', { timeout: 15_000 });
  await expect(paneBySession(page, a.id).getByTestId('session-ended-panel')).toBeVisible();
  // Over a few listing cycles: no banner, no attach retried for the dead session.
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(750);
    await expectNoErrorBanner(page);
    await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'ended');
  }
  await refreshSessions(page);
  await page.waitForTimeout(500);
  await expectNoErrorBanner(page);
  expect(launched.logs.join('')).not.toMatch(/Attaching failed/);
  expect((await attachProcesses(tmux)).filter((p) => p.command.includes(tmuxOf(a)))).toEqual([]);

  // B is untouched: same client, still attached, still usable.
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-pane-state', 'attached');
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-client-id', bClientId!);
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 });
  await typeInPane(page, paneBySession(page, b.id), 'echo STILL_ALIVE_$((9*9))');
  await expect.poll(() => tmux.capturePane(tmuxOf(b))).toContain('STILL_ALIVE_81');
});

// ---------------------------------------------------------------------------
// 8. Sidebar: expansion, quick create; new-session placement
// ---------------------------------------------------------------------------

test('sidebar: expanding a project lists its sessions; quick create opens the dialog prefilled; new sessions open in a new tab or the picking pane', async () => {
  test.setTimeout(120_000);
  const { launched, page, project, s } = await setup(['first', 'second']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const sidebar = page.getByTestId('sidebar');

  // Expand / collapse.
  const row = projectItem(page, project.id);
  const expand = row.getByTestId('project-expand-btn');
  if ((await expand.getAttribute('data-expanded')) === 'true') await expand.click();
  await expect(expand).toHaveAttribute('data-expanded', 'false');
  await expect(sidebar.locator(`[data-testid="project-sessions-inline"][data-project-id="${project.id}"]`)).toHaveCount(0);
  await expand.click();
  await expect(expand).toHaveAttribute('data-expanded', 'true');
  const inline = sidebar.locator(`[data-testid="project-sessions-inline"][data-project-id="${project.id}"]`);
  await expect(inline).toHaveAttribute('data-count', '2');
  await expect(sidebarProjectSessionItem(page, a.id)).toBeVisible();
  await expect(sidebarProjectSessionItem(page, b.id)).toBeVisible();
  // Clicking an inline session opens it in the workspace.
  await sidebarProjectSessionItem(page, b.id).click();
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 });
  await expand.click();
  await expect(expand).toHaveAttribute('data-expanded', 'false');
  await expect(inline).toHaveCount(0);

  // Quick create on ANOTHER project: dialog prefilled with that project.
  const otherDir = path.join(userDataDir, 'e2e-projects', 'quick-proj');
  mkdirSync(otherDir, { recursive: true });
  const other = await createProjectViaUi(page, launched.app, otherDir);
  const otherRow = projectItem(page, other.id);
  await expect(otherRow).toBeVisible();
  await otherRow.hover();
  await otherRow.getByTestId('project-quick-session-btn').click();
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await expect(page.getByTestId('new-session-project')).toHaveValue(other.id);
  await page.getByTestId('new-session-name').fill('quick-one');
  const before = new Set((await listing(page)).sessions.map((x) => x.id));
  await page.getByTestId('new-session-submit').click();
  await expect(page.getByTestId('new-session-dialog')).toBeHidden({ timeout: 15_000 });
  let created: TermHubSession | undefined;
  await expect
    .poll(async () => (created = (await listing(page)).sessions.find((x) => !before.has(x.id)))?.id, { timeout: 15_000 })
    .toBeTruthy();
  expect(created!.projectId).toBe(other.id);
  // A NEW session opens in a NEW tab (B keeps its pane, and its client: live tab).
  await expect(tabs(page)).toHaveCount(2);
  await expect(paneBySession(page, created!.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1, [created!.tmuxSessionName]: 1 });

  // "New session…" from an empty pane's picker: the session opens in THAT pane.
  await page.keyboard.press('Meta+t');
  await expect(tabs(page)).toHaveCount(3);
  await page.getByTestId('pane-session-picker-new').click();
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await page.getByTestId('new-session-name').fill('from-picker');
  const before2 = new Set((await listing(page)).sessions.map((x) => x.id));
  await page.getByTestId('new-session-submit').click();
  await expect(page.getByTestId('new-session-dialog')).toBeHidden({ timeout: 15_000 });
  let created2: TermHubSession | undefined;
  await expect
    .poll(async () => (created2 = (await listing(page)).sessions.find((x) => !before2.has(x.id)))?.id, { timeout: 15_000 })
    .toBeTruthy();
  await expect(tabs(page)).toHaveCount(3);
  await expect(panes(page)).toHaveCount(1);
  await expect(paneBySession(page, created2!.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, {
    [tmuxOf(b)]: 1,
    [created!.tmuxSessionName]: 1,
    [created2!.tmuxSessionName]: 1,
  });
  await expectNoErrorBanner(page);
});

// ---------------------------------------------------------------------------
// 9. No leaks
// ---------------------------------------------------------------------------

// Live tabs: the expectation is "one client per attached pane of the LIVE tabs"
// (shown + hidden live), one xterm per such pane, never a duplicate client.
test('no leaks: after many tab switches and pane/tab closes, control clients = attached panes of live tabs', async () => {
  test.setTimeout(180_000);
  const { launched, page, s } = await setup(['L1', 'L2', 'L3', 'L4', 'L5', 'L6']);
  const [a, b, c, d, e, f] = s as TermHubSession[] as [
    TermHubSession,
    TermHubSession,
    TermHubSession,
    TermHubSession,
    TermHubSession,
    TermHubSession,
  ];
  const mainPid = launched.app.process().pid!;

  await openFromSidebar(page, a);
  await splitWith(page, 'row', b);
  await splitWith(page, 'column', c);
  await splitWith(page, 'row', d);
  await openInNewTab(page, e);
  await openInNewTab(page, f);
  await expect(tabs(page)).toHaveCount(3);

  const visibleExpectation = async (): Promise<void> => {
    // Settle first: no pane still attaching (otherwise the snapshot races the attach).
    await expect(page.locator('[data-testid="pane"][data-pane-state="attaching"]')).toHaveCount(0, { timeout: 15_000 });
    const infos = await allPaneInfos(page);
    const want: Record<string, number> = {};
    for (const p of infos) if (p.state === 'attached') want[p.tmuxName] = 1;
    await expectClientCounts(tmux, want);
    await expect(page.locator('.xterm'), 'one xterm per attached pane').toHaveCount(
      infos.filter((p) => p.state === 'attached').length,
    );
  };

  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(`Meta+${(i % 3) + 1}`);
    await expect(activeTab(page)).toHaveAttribute('data-tab-id', (await tabIds(page))[i % 3]!);
    await expect(attachedPanes(page)).toHaveCount(i % 3 === 0 ? 4 : 1, { timeout: 15_000 });
  }
  await visibleExpectation();

  // Close panes one by one in tab 1, then tab 2 and tab 3.
  await page.keyboard.press('Meta+1');
  await expect(attachedPanes(page)).toHaveCount(4, { timeout: 15_000 });
  for (const x of [d, b, c]) {
    await paneBySession(page, x.id).getByTestId('pane-close-btn').click();
    await expect(paneBySession(page, x.id)).toHaveCount(0);
    await visibleExpectation();
  }
  await page.keyboard.press('Meta+2');
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(e)]: 1, [tmuxOf(f)]: 1 });
  await activeTab(page).getByTestId('tab-close-btn').click();
  await expect(tabs(page)).toHaveCount(2);
  await visibleExpectation();

  // Expected end state: exactly the visible attached pane(s), all control clients of the app.
  await expectClientsOwnedByApp(launched);
  const attachProcs = await attachProcesses(tmux);
  expect(attachProcs.every((p) => p.ppid === mainPid)).toBe(true);
  expect(attachProcs.length).toBe(await allAttachedPanes(page).count());

  // Closing everything: no client and no attach process left; sessions all alive.
  while ((await tabs(page).count()) > 0) {
    await activeTab(page).getByTestId('tab-close-btn').click();
  }
  await expectClientCounts(tmux, {});
  await expect.poll(async () => (await attachProcesses(tmux)).map((p) => p.command), { timeout: 10_000 }).toEqual([]);
  await expect
    .poll(
      async () =>
        (await psRows()).filter((r) => r.ppid === mainPid && r.command.includes('attach-session')).map((r) => r.command),
      { timeout: 10_000 },
    )
    .toEqual([]);
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
});
