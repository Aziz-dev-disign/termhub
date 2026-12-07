/**
 * Live tabs (instant session switching): the LIVE_WORKSPACE_TABS (6) most
 * recently SHOWN tabs stay mounted (hidden xterms: visibility:hidden + inert)
 * and keep their tmux control client attached. Switching between live tabs is
 * a visibility toggle: same xterm, same client, no attach, no loader. The 7th
 * most recent tab is suspended (detached, unmounted) and re-attaches when shown.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket per test, real shells. Assertions check the REAL tmux
 * state (clients per session, client pids and sizes, pane processes), and the
 * renderer at every animation frame of a switch (rAF sampler in the page).
 *
 * Isolation (parallel-safe): own tmux socket + own user-data dir per test;
 * afterEach kills only that test server. The real `termhub` socket is never used.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import { createProjectViaUi, projectItem, quitAndWait } from '../helpers/projects';
import { ensureProject, sessionItemById } from '../helpers/sessions';
import { TmuxHelper, isPidAlive, uniqueSocketName } from '../helpers/tmux';
import {
  activePane,
  activeTab,
  paneRowLines,
  createShellApi,
  dbLayout,
  expectClientCounts,
  paneBySession,
  paneRows,
  tabIds,
  tabPanel,
  tabPanels,
  tabs,
  tmuxClients,
  typeInPane,
  type TmuxClient,
} from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-live-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2elt'));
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

const LIVE = 6;
const tmuxOf = (x: TermHubSession): string => x.tmuxSessionName;

function note(type: string, description: string): void {
  test.info().annotations.push({ type, description });
  console.log(`[live-tabs] ${type}: ${description}`);
}

async function launch(): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  return current;
}

interface Setup {
  launched: LaunchedApp;
  page: Page;
  s: TermHubSession[];
}

/** Launch, make a project and shell sessions (API, nothing shown). */
async function setup(names: string[]): Promise<Setup> {
  const launched = await launch();
  const project = await ensureProject(launched);
  const s: TermHubSession[] = [];
  for (const name of names) s.push(await createShellApi(launched.page, project.id, name, tmux));
  for (const x of s) await waitForShell(tmux, tmuxOf(x));
  await expect(tabs(launched.page)).toHaveCount(0);
  await expectClientCounts(tmux, {});
  return { launched, page: launched.page, s };
}

/** Sidebar click (new rule: a session not shown opens in a NEW tab) and wait until attached + painted. */
async function openFromSidebar(page: Page, x: TermHubSession): Promise<Locator> {
  await sessionItemById(page, x.id).click();
  const pane = paneBySession(page, x.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(pane.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  return pane;
}

async function tabIdOf(page: Page, x: TermHubSession): Promise<string> {
  const id = await paneBySession(page, x.id).evaluate(
    (el) =>
      (el as unknown as { closest(s: string): { getAttribute(n: string): string | null } | null })
        .closest('[data-testid="tab-panel"]')
        ?.getAttribute('data-tab-id') ?? '',
  );
  expect(id, `tab of ${x.name}`).toBeTruthy();
  return id;
}

async function clientOf(x: TermHubSession): Promise<TmuxClient[]> {
  return (await tmuxClients(tmux)).filter((c) => c.session === tmuxOf(x));
}

/** Text content of a pane's xterm rows (works for hidden live tabs too). */
async function rowsText(page: Page, x: TermHubSession): Promise<string> {
  return paneRows(paneBySession(page, x.id)).evaluate((e) =>
    ((e as unknown as { textContent: string | null }).textContent ?? '').replace(/ /g, ' '),
  );
}

async function selectTab(page: Page, tabId: string): Promise<void> {
  await page.locator(`[data-testid="tab"][data-tab-id="${tabId}"]`).getByTestId('tab-select-btn').click();
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', tabId);
}

// --- rAF switch probe (runs in the renderer) -------------------------------

interface ProbeFrame {
  t: number;
  tab: string | null;
  panes: number;
  missingTerm: boolean;
  loader: boolean;
  text: string;
}

interface ProbeState {
  down: number | null;
  frames: ProbeFrame[];
  stop: boolean;
}

/** Records, at every animation frame, what the SHOWN tab panel displays (for `ms`). */
async function armProbe(page: Page, ms = 1500): Promise<void> {
  await page.evaluate((duration) => {
    type El = {
      getAttribute(n: string): string | null;
      querySelector(s: string): El | null;
      querySelectorAll(s: string): ArrayLike<El>;
      textContent: string | null;
    };
    const g = globalThis as unknown as {
      __probe?: ProbeState;
      document: El;
      performance: { now(): number };
      requestAnimationFrame(cb: (t: number) => void): number;
      addEventListener(t: string, cb: (e: { timeStamp: number }) => void, o: unknown): void;
    };
    const st: ProbeState = { down: null, frames: [], stop: false };
    g.__probe = st;
    g.addEventListener(
      'pointerdown',
      (e) => {
        if (st.down === null) st.down = e.timeStamp;
      },
      { capture: true, once: true },
    );
    const t0 = g.performance.now();
    const tick = (): void => {
      const panel = g.document.querySelector('[data-testid="tab-panel"][data-shown="true"]');
      const paneEls = panel ? Array.from(panel.querySelectorAll('[data-testid="pane"]')) : [];
      st.frames.push({
        t: g.performance.now(),
        tab: panel?.getAttribute('data-tab-id') ?? null,
        panes: paneEls.length,
        missingTerm: paneEls.some((p) => p.querySelector('[data-testid="terminal-container"]') === null),
        loader: panel?.querySelector('[data-testid="terminal-attaching"]') != null,
        text: (panel?.querySelector('.xterm-rows')?.textContent ?? '').replace(/ /g, ' '),
      });
      if (!st.stop && g.performance.now() - t0 < duration) g.requestAnimationFrame(tick);
    };
    g.requestAnimationFrame(tick);
  }, ms);
}

async function readProbe(page: Page): Promise<ProbeState> {
  await page.waitForTimeout(50);
  return page.evaluate(() => {
    const g = globalThis as unknown as { __probe?: ProbeState };
    if (!g.__probe) throw new Error('probe not armed');
    g.__probe.stop = true;
    return g.__probe;
  });
}

interface SwitchResult {
  latencyMs: number;
  frames: number;
}

/**
 * Click the tab of `to` with the probe armed. Every frame must show a tab
 * panel whose panes all have a terminal, no loader, and the content of the
 * shown tab only (`markers`: tab id -> its marker). Returns pointerdown ->
 * first frame showing `to`'s content.
 */
async function probedSwitch(page: Page, toTabId: string, markers: Record<string, string>): Promise<SwitchResult> {
  await armProbe(page);
  await page.locator(`[data-testid="tab"][data-tab-id="${toTabId}"]`).getByTestId('tab-select-btn').click();
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', toTabId);
  const probe = await readProbe(page);
  expect(probe.down, 'pointerdown observed').not.toBeNull();
  const all = Object.values(markers);
  for (const f of probe.frames) {
    expect(f.tab, 'a tab panel is shown at every frame').not.toBeNull();
    expect(f.panes, 'the shown tab has its pane at every frame').toBeGreaterThan(0);
    expect(f.missingTerm, 'never a shown pane without terminal-container').toBe(false);
    expect(f.loader, 'no loader when switching between live tabs').toBe(false);
    const own = markers[f.tab!];
    expect(own, `unexpected shown tab ${f.tab}`).toBeDefined();
    expect(f.text, `frame shows the marker of its tab ${f.tab}`).toContain(own!);
    for (const m of all.filter((x) => x !== own)) expect(f.text, `tab ${f.tab} never shows ${m}`).not.toContain(m);
  }
  const first = probe.frames.find((f) => f.t >= probe.down! && f.tab === toTabId);
  expect(first, 'a frame shows the selected tab').toBeDefined();
  return { latencyMs: first!.t - probe.down!, frames: probe.frames.length };
}

/** Records whether a loader ever appears in the document (MutationObserver), from now on. */
async function watchLoader(page: Page): Promise<void> {
  await page.evaluate(() => {
    const g = globalThis as unknown as {
      __loaderSeen?: boolean;
      document: { querySelector(s: string): unknown; body: unknown };
      MutationObserver: new (cb: () => void) => { observe(t: unknown, o: unknown): void };
    };
    g.__loaderSeen = g.document.querySelector('[data-testid="terminal-attaching"]') != null;
    new g.MutationObserver(() => {
      if (g.document.querySelector('[data-testid="terminal-attaching"]') != null) g.__loaderSeen = true;
    }).observe(g.document.body, { childList: true, subtree: true });
  });
}

const loaderSeen = (page: Page): Promise<boolean> =>
  page.evaluate(() => (globalThis as unknown as { __loaderSeen?: boolean }).__loaderSeen === true);

// ---------------------------------------------------------------------------
// 1. A -> B -> A between live tabs: no re-attach, same xterm, < 100 ms
// ---------------------------------------------------------------------------

test('A->B->A between live tabs: same xterm + client, no detach, no loader, correct content at every frame, < 100 ms', async () => {
  test.setTimeout(120_000);
  const { page, s } = await setup(['Alpha', 'Beta']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const pids = await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))));

  const pa = await openFromSidebar(page, a);
  await typeInPane(page, pa, 'clear; echo MARK_ALPHA_$((20+1))');
  await expect(paneRows(pa)).toContainText('MARK_ALPHA_21');
  const pb = await openFromSidebar(page, b);
  await expect(tabs(page)).toHaveCount(2);
  await typeInPane(page, pb, 'clear; echo MARK_BETA_$((20+2))');
  await expect(paneRows(pb)).toContainText('MARK_BETA_22');
  const [ta, tb] = [await tabIdOf(page, a), await tabIdOf(page, b)];
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });

  const clientIds = { a: await pa.getAttribute('data-client-id'), b: await pb.getAttribute('data-client-id') };
  const clientPids = { a: (await clientOf(a))[0]!.pid, b: (await clientOf(b))[0]!.pid };
  // Sample the tmux clients continuously during the switches: never a detach.
  let minClients = Infinity;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      minClients = Math.min(minClients, (await tmuxClients(tmux)).length);
      await new Promise((r) => setTimeout(r, 25));
    }
  })();

  const markers = { [ta]: 'MARK_ALPHA_21', [tb]: 'MARK_BETA_22' };
  const latencies: number[] = [];
  for (let round = 0; round < 5; round++) {
    for (const to of [ta, tb]) latencies.push((await probedSwitch(page, to, markers)).latencyMs);
  }
  sampling = false;
  await sampler;
  note('switch-latency-ms', latencies.map((n) => n.toFixed(1)).join(', '));
  note('switch-latency-max-ms', Math.max(...latencies).toFixed(1));
  for (const l of latencies) expect(l, 'pointerdown -> correct content').toBeLessThan(100);
  expect(minClients, 'both clients stay attached during the switches').toBe(2);

  // Same xterm (client id), same tmux client process, same pane processes.
  await expect(pa).toHaveAttribute('data-client-id', clientIds.a!);
  await expect(pb).toHaveAttribute('data-client-id', clientIds.b!);
  expect((await clientOf(a)).map((c) => c.pid)).toEqual([clientPids.a]);
  expect((await clientOf(b)).map((c) => c.pid)).toEqual([clientPids.b]);
  expect(await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))))).toEqual(pids);
  await expect(page.locator('.xterm')).toHaveCount(2);
});

// ---------------------------------------------------------------------------
// 2. Scrollback + scroll position kept
// ---------------------------------------------------------------------------

test('scrollback and scroll position of a hidden live tab are kept across a switch', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Scroll', 'Other']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const pa = await openFromSidebar(page, a);
  await typeInPane(page, pa, 'seq 1 2000; echo SEQ_END_$((1+1))');
  await expect(paneRows(pa)).toContainText('SEQ_END_2');

  const term = pa.getByTestId('terminal-container');
  const box = (await term.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, -1500);
    await page.waitForTimeout(60);
  }
  // The wheel moves a few lines per event: page up through the history too.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+PageUp');
  const viewport = pa.locator('.xterm-viewport');
  const firstRow = async (): Promise<string> =>
    paneRows(pa)
      .locator(':scope > div')
      .first()
      .evaluate((e) => ((e as unknown as { textContent: string | null }).textContent ?? '').trim());
  await expect.poll(firstRow, { message: 'scrolled up into the history' }).toMatch(/^\d+$/);
  await page.waitForTimeout(300);
  const before = { top: await viewport.evaluate((e) => (e as unknown as { scrollTop: number }).scrollTop), row: await firstRow() };
  expect(Number(before.row)).toBeLessThan(1900);
  note('scroll-before', JSON.stringify(before));

  const ta = await tabIdOf(page, a);
  await openFromSidebar(page, b);
  await page.waitForTimeout(300);
  await selectTab(page, ta);
  await page.waitForTimeout(300);
  const after = { top: await viewport.evaluate((e) => (e as unknown as { scrollTop: number }).scrollTop), row: await firstRow() };
  note('scroll-after', JSON.stringify(after));
  expect(after.row, 'same first visible row').toBe(before.row);
  expect(after.top, 'same viewport scrollTop').toBe(before.top);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
});

// ---------------------------------------------------------------------------
// 3. Background output in a hidden live tab
// ---------------------------------------------------------------------------

test('background output: a hidden live tab keeps rendering its output; shown again with the latest line, no attach', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Ticker', 'Front']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const pa = await openFromSidebar(page, a);
  const clientId = await pa.getAttribute('data-client-id');
  await typeInPane(page, pa, 'clear; for i in $(seq 1 15); do echo BG_TICK_$i; sleep 0.2; done; echo BG_DONE_$((4*4))');
  await expect(paneRows(pa)).toContainText('BG_TICK_1');
  const ta = await tabIdOf(page, a);
  await openFromSidebar(page, b);
  expect(await tmux.capturePane(tmuxOf(a)), 'still running when hidden').not.toContain('BG_DONE_16');
  await expect.poll(() => tmux.capturePane(tmuxOf(a)), { timeout: 15_000 }).toContain('BG_DONE_16');
  // The HIDDEN xterm already has it (it was written in the background).
  await expect.poll(() => rowsText(page, a), { message: 'hidden xterm updated in the background' }).toContain('BG_DONE_16');
  await expect(tabPanel(page, ta)).toHaveAttribute('data-shown', 'false');

  await watchLoader(page);
  await armProbe(page, 600);
  await selectTab(page, ta);
  const probe = await readProbe(page);
  const shownFrames = probe.frames.filter((f) => f.tab === ta);
  expect(shownFrames.length).toBeGreaterThan(0);
  for (const f of shownFrames) expect(f.text, 'latest tick there at the first shown frame').toContain('BG_DONE_16');
  expect(await loaderSeen(page), 'no attach loader').toBe(false);
  await expect(pa).toHaveAttribute('data-client-id', clientId!);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
});

// ---------------------------------------------------------------------------
// 4. Input isolation
// ---------------------------------------------------------------------------

test('input isolation: typing in the shown tab never reaches a hidden live tab', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Hidden', 'Shown']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const pa = await openFromSidebar(page, a);
  await typeInPane(page, pa, 'echo A_READY');
  const pb = await openFromSidebar(page, b);
  await expect(tabPanel(page, await tabIdOf(page, a))).toHaveAttribute('data-shown', 'false');

  // Click + type into B.
  await typeInPane(page, pb, 'echo ISO_CLICK_$((3+4))');
  await expect.poll(() => tmux.capturePane(tmuxOf(b))).toContain('ISO_CLICK_7');
  // Keyboard switch A -> B, then type WITHOUT clicking: focus follows the shown tab.
  await page.keyboard.press('Meta+1');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', await tabIdOf(page, a));
  await page.keyboard.press('Meta+2');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', await tabIdOf(page, b));
  await page.waitForTimeout(300);
  await page.keyboard.type('echo ISO_KEYS_$((5+6))', { delay: 5 });
  await page.keyboard.press('Enter');
  await expect.poll(() => tmux.capturePane(tmuxOf(b)), { message: 'typed keys reach the shown tab' }).toContain('ISO_KEYS_11');

  await page.waitForTimeout(500);
  const capA = await tmux.capturePane(tmuxOf(a), 2000);
  expect(capA, 'nothing typed reaches the hidden live tab').not.toContain('ISO_');
  expect(await rowsText(page, a)).not.toContain('ISO_');
  // The hidden panel is inert and aria-hidden.
  const hidden = tabPanel(page, await tabIdOf(page, a));
  await expect(hidden).toHaveAttribute('aria-hidden', 'true');
  expect(await hidden.evaluate((e) => (e as unknown as { inert: boolean }).inert)).toBe(true);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
});

// ---------------------------------------------------------------------------
// 5. 7 tabs: the least recently shown one is suspended
// ---------------------------------------------------------------------------

test('7 tabs: exactly 6 live (attached); the 7th most recent is detached + unmounted, re-attaches losslessly when shown', async () => {
  test.setTimeout(180_000);
  const names = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const { page, s } = await setup(names);
  const pids = await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))));
  for (const [i, x] of s.entries()) {
    const p = await openFromSidebar(page, x);
    if (i === 0) {
      await typeInPane(page, p, 'seq 1 60; echo T1_END_$((9*9))');
      await expect(paneRows(p)).toContainText('T1_END_81');
    }
  }
  await expect(tabs(page)).toHaveCount(7);
  const t1Tab = await tabIds(page).then((ids) => ids[0]!);
  const t1Lines = await tmux.capturePane(tmuxOf(s[0]!));

  const want = (except: number): Record<string, number> =>
    Object.fromEntries(s.filter((_, i) => i !== except).map((x) => [tmuxOf(x), 1]));
  await expectClientCounts(tmux, want(0), 'T2..T7 attached, T1 suspended');
  await expect(tabPanels(page)).toHaveCount(LIVE);
  await expect(tabPanel(page, t1Tab)).toHaveCount(0);
  await expect(paneBySession(page, s[0]!.id)).toHaveCount(0);
  expect(isPidAlive(pids[0]!), 'T1 process alive').toBe(true);

  // Show T1: loader, then its content (snapshot lossless); now T2 is suspended.
  await watchLoader(page);
  await page.keyboard.press('Meta+1');
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', t1Tab);
  const p1 = paneBySession(page, s[0]!.id);
  await expect(p1).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(p1.getByTestId('terminal-attaching')).toHaveCount(0, { timeout: 15_000 });
  expect(await loaderSeen(page), 'the re-attach shows the loader').toBe(true);
  await expect(paneRows(p1)).toContainText('T1_END_81');
  const rows = await rowsText(page, s[0]!);
  for (const l of t1Lines.split('\n').map((x) => x.trim()).filter((x) => /^(5\d|60|T1_END_81)$/.test(x))) {
    expect(rows, `line ${l} restored`).toContain(l);
  }
  await expectClientCounts(tmux, want(1), 'T1, T3..T7 attached, T2 suspended');
  await expect(tabPanels(page)).toHaveCount(LIVE);
  await expect(paneBySession(page, s[1]!.id)).toHaveCount(0);
  for (const pid of pids) expect(isPidAlive(pid)).toBe(true);
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
});

// ---------------------------------------------------------------------------
// 6. Restored layout after relaunch: only the shown tab is attached
// ---------------------------------------------------------------------------

test('restored layout with 3 tabs: only the shown tab attaches after relaunch; others attach when shown', async () => {
  test.setTimeout(120_000);
  let { launched, page, s } = await setup(['R1', 'R2', 'R3']);
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];
  for (const x of s) await openFromSidebar(page, x);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 });
  const ids = await tabIds(page);
  await page.waitForTimeout(800); // > save debounce
  await quitAndWait(launched);
  current = undefined;
  await expectClientCounts(tmux, {});
  expect(dbLayout(userDataDir)?.activeTabId).toBe(ids[2]);

  launched = await launch();
  page = launched.page;
  await expect(tabs(page)).toHaveCount(3);
  await expect(paneBySession(page, c.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(tabPanels(page)).toHaveCount(1);
  await expectClientCounts(tmux, { [tmuxOf(c)]: 1 });
  await page.waitForTimeout(1500);
  await expectClientCounts(tmux, { [tmuxOf(c)]: 1 }, 'tabs never shown since launch stay detached');

  await page.keyboard.press('Meta+1');
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(c)]: 1 });
  await expect(tabPanels(page)).toHaveCount(2);
  await page.keyboard.press('Meta+2');
  await expect(paneBySession(page, b.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1, [tmuxOf(c)]: 1 });
});

// ---------------------------------------------------------------------------
// 7. Project change never detaches / kills anything
// ---------------------------------------------------------------------------

test('selecting another project in the sidebar never detaches or kills anything; the workspace is unchanged', async () => {
  test.setTimeout(90_000);
  const { launched, page, s } = await setup(['P1', 'P2']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  await openFromSidebar(page, a);
  await openFromSidebar(page, b);
  const firstProject = await ensureProject(launched);
  const otherDir = path.join(userDataDir, 'e2e-projects', 'other-proj');
  mkdirSync(otherDir, { recursive: true });
  const other = await createProjectViaUi(page, launched.app, otherDir);

  const snapshot = async (): Promise<unknown> => ({
    clients: (await tmuxClients(tmux)).map((c) => `${c.session}:${c.pid}`).sort(),
    clientIds: [await paneBySession(page, a.id).getAttribute('data-client-id'), await paneBySession(page, b.id).getAttribute('data-client-id')],
    tabs: await tabIds(page),
    active: await activeTab(page).getAttribute('data-tab-id'),
  });
  const before = await snapshot();
  const pids = await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))));

  for (const id of [other.id, firstProject.id, other.id]) {
    await projectItem(page, id).click();
    await expect(projectItem(page, id)).toHaveAttribute('data-selected', 'true');
    await page.waitForTimeout(500);
    expect(await snapshot()).toEqual(before);
  }
  await page.getByTestId('nav-workspace').click();
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', (before as { active: string }).active);
  expect(await snapshot()).toEqual(before);
  expect(await Promise.all(s.map((x) => tmux.panePid(tmuxOf(x))))).toEqual(pids);
  expect((await tmux.listSessions()).sort()).toEqual(s.map(tmuxOf).sort());
});

// ---------------------------------------------------------------------------
// 8. Explicit Detach in a live tab stays detached across switches
// ---------------------------------------------------------------------------

test('explicit Detach in a live tab: stays detached when switching away and back (no auto re-attach)', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Det', 'Keep']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  await openFromSidebar(page, a);
  const ta = await tabIdOf(page, a);
  await openFromSidebar(page, b);
  await selectTab(page, ta);
  await page.getByTestId('detach-btn').click();
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 });
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'detached');

  await page.keyboard.press('Meta+2');
  await expect(activeTab(page)).not.toHaveAttribute('data-tab-id', ta);
  await page.waitForTimeout(500);
  await selectTab(page, ta);
  await page.waitForTimeout(1500);
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'detached');
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 }, 'a user Detach is never undone by a tab switch');
  // Explicit re-open (sidebar click on a session shown in a pane) attaches it again.
  await sessionItemById(page, a.id).click();
  await expect(paneBySession(page, a.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await expect(tabs(page)).toHaveCount(2);
});

// ---------------------------------------------------------------------------
// 9. Sidebar placement: new tab / Option-click active pane / focus when shown
// ---------------------------------------------------------------------------

test('sidebar: click on a session not shown -> new tab; Option-click -> active pane; click on a shown session focuses it', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['S1', 'S2', 'S3']);
  const [a, b, c] = s as [TermHubSession, TermHubSession, TermHubSession];
  await openFromSidebar(page, a);
  await expect(tabs(page)).toHaveCount(1);
  const ta = await tabIdOf(page, a);

  await openFromSidebar(page, b);
  await expect(tabs(page)).toHaveCount(2, { timeout: 5_000 });
  const tb = await tabIdOf(page, b);
  expect(tb).not.toBe(ta);
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', tb);

  // Option-click: C replaces what the ACTIVE pane shows (B), no new tab; B is detached.
  await sessionItemById(page, c.id).click({ modifiers: ['Alt'] });
  await expect(paneBySession(page, c.id)).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  await expect(tabs(page)).toHaveCount(2);
  expect(await tabIdOf(page, c)).toBe(tb);
  await expect(paneBySession(page, b.id)).toHaveCount(0);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(c)]: 1 });

  // Click on A (shown in tab 1): focuses tab 1 + its pane, no new tab, no second client.
  await sessionItemById(page, a.id).click();
  await expect(activeTab(page)).toHaveAttribute('data-tab-id', ta);
  await expect(activePane(page)).toHaveAttribute('data-session-id', a.id);
  await expect(tabs(page)).toHaveCount(2);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(c)]: 1 });
  expect(await tmux.hasSession(tmuxOf(b)), 'B is never killed').toBe(true);
});

// ---------------------------------------------------------------------------
// 10. Window resize while a tab is hidden
// ---------------------------------------------------------------------------

test('window resize while a tab is hidden: its client never shrinks to 0/tiny; shown again, its size matches the pane', async () => {
  test.setTimeout(120_000);
  const { launched, page, s } = await setup(['Wide', 'Front']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  await openFromSidebar(page, a);
  const ta = await tabIdOf(page, a);
  await openFromSidebar(page, b);

  let minW = Infinity;
  let minH = Infinity;
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      const c = (await clientOf(a))[0];
      if (c) {
        minW = Math.min(minW, c.width);
        minH = Math.min(minH, c.height);
      }
      await new Promise((r) => setTimeout(r, 30));
    }
  })();
  const sizeOf = async (x: TermHubSession): Promise<{ w: number; h: number }> => {
    const c = (await clientOf(x))[0];
    return { w: c?.width ?? 0, h: c?.height ?? 0 };
  };
  const initial = await sizeOf(a);
  for (const [w, h] of [
    [900, 600],
    [1400, 900],
    [1000, 700],
  ] as const) {
    await launched.app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size[0], size[1]),
      [w, h] as const,
    );
    await page.waitForTimeout(600);
  }
  // B (shown) follows the window; then show A.
  await expect.poll(async () => (await sizeOf(b)).w).not.toBe(initial.w);
  await selectTab(page, ta);
  await expect
    .poll(async () => JSON.stringify(await sizeOf(a)), { message: "A's client = the same full-size pane as B" })
    .toBe(JSON.stringify(await sizeOf(b)));
  const rowsCount = await paneRows(paneBySession(page, a.id)).evaluate(
    (e) => (e as unknown as { children: { length: number } }).children.length,
  );
  expect((await sizeOf(a)).h, 'client height = rendered rows').toBe(rowsCount);
  sampling = false;
  await sampler;
  note('hidden-client-min-size', `${minW}x${minH} (initial ${initial.w}x${initial.h})`);
  expect(minW, 'never a 0/tiny width while hidden').toBeGreaterThan(20);
  expect(minH, 'never a 0/tiny height while hidden').toBeGreaterThan(5);
});

// ---------------------------------------------------------------------------
// 11. Re-open a closed session in a NEW tab: same screen (KNOWN PRODUCT BUG)
// ---------------------------------------------------------------------------

// Regression: a session re-opened in a NEW pane (new tab, never measured)
// used to be attached at an estimated size one row off the size the
// terminal then fitted to, and the line above the prompt was lost. The
// estimate now reuses exact fitted sizes and a mismatch re-attaches at the
// fitted size before the loader is lifted.
test('re-open a closed session in a new tab: the screen is restored exactly (no line lost above the prompt)', async () => {
  test.setTimeout(90_000);
  const { page, s } = await setup(['Full', 'Other']);
  const [a, b] = s as [TermHubSession, TermHubSession];
  const pa = await openFromSidebar(page, a);
  await typeInPane(page, pa, 'seq 1 300; echo LAST_LINE_$((1+1))');
  await expect(paneRows(pa)).toContainText('LAST_LINE_2');
  const before = await paneRowLines(pa);
  expect(before.slice(-2)[0]).toBe('LAST_LINE_2');
  await openFromSidebar(page, b);
  await selectTab(page, await tabIdOf(page, a));
  await activeTab(page).getByTestId('tab-close-btn').click();
  await expectClientCounts(tmux, { [tmuxOf(b)]: 1 });
  await openFromSidebar(page, a); // new tab (B's tab is active and not empty)
  await expect(tabs(page)).toHaveCount(2);
  await expectClientCounts(tmux, { [tmuxOf(a)]: 1, [tmuxOf(b)]: 1 });
  await expect
    .poll(() => paneRowLines(paneBySession(page, a.id)), { message: 'same screen after re-open in a new tab', timeout: 5_000 })
    .toEqual(before);
});
