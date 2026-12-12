/**
 * Phase 7 acceptance tests: READ-ONLY Git status — IMPLEMENTATION_PLAN.md §10,
 * CLAUDE.md §8 ("Les informations Git affichées correspondent à l'état réel du
 * dépôt", lecture seule, ne pas bloquer l'interface).
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique test socket, real shells, and REAL git repositories created in temp
 * folders with an isolated git config (GIT_CONFIG_GLOBAL=/dev/null,
 * GIT_CONFIG_NOSYSTEM=1, fixed author, no signing, no hooks). Every expected
 * value is computed with the git CLI itself (porcelain v1 + plumbing, i.e.
 * independently of TermHub's porcelain v2 parser) and compared with the UI
 * (`statusbar-git` / `git-panel` data attributes and `git-file` rows).
 *
 * Stubs: the native folder picker only. TERMHUB_GIT_PATH (test hook) points to
 * a wrapper that logs argv / sleeps then execs the real git, or to a missing /
 * non-executable file.
 *
 * Focus: in Playwright's Electron, document.hasFocus() is always true and
 * BrowserWindow blur()/focus() never reach the page, so window focus loss /
 * regain is EMULATED with the renderer's own signals (hasFocus() + blur/focus
 * DOM events). See helpers/git.ts emulateBlur / emulateFocus.
 *
 * Isolation: every test has its own tmux socket and user-data dir; afterEach
 * kills only that server and removes its socket. Repositories live under a
 * per-run temp root. The real `termhub` socket, the user's userData, git
 * config and repositories are never touched.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TermHubSession } from '../../packages/shared/src/ipc';
import { launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import {
  cliTruth,
  commitAll,
  emulateBlur,
  emulateFocus,
  expectGitDirUntouched,
  expectGitMatches,
  expectPanelMatches,
  git,
  gitPanel,
  makeRepo,
  panelFiles,
  refreshPanel,
  snapshotGitDir,
  statusBarGit,
  write,
  writeGitWrapper,
} from '../helpers/git';
import { createProjectViaUi, listProjects, projectItem, quitAndWait, unwrap, type Project } from '../helpers/projects';
import { refreshSessions, sessionItemById, sessionsApi } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';
import { activePane, focusPane, paneBySession, paneRows, panes, pickInPicker, tmuxClients, typeInPane } from '../helpers/workspace';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let reposDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e7-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2e7'));
  const id = testInfo.testId.slice(0, 8);
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${id}-`)));
  reposDir = realpathSync(mkdtempSync(path.join(tmpRoot, `repos-${id}-`)));
  // The temp root must not be inside a repository (else "not a repository" cases are meaningless).
  expect(cliTruth(reposDir).isRepo, 'temp root must not be inside a Git repository').toBe(false);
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

test.afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function launch(env?: Record<string, string>): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir, env });
  await waitForReady(current.page);
  return current;
}

/** Create a project through the UI for `dir` and make sure it is selected (project view shown). */
async function addProject(launched: LaunchedApp, dir: string): Promise<Project> {
  const p = await createProjectViaUi(launched.page, launched.app, dir);
  await selectProject(launched.page, p);
  return p;
}

async function selectProject(page: Page, p: Project): Promise<void> {
  const item = projectItem(page, p.id);
  // Phase 8: after a relaunch the restored Workspace stays shown even though the
  // project is selected: click to open the project view in that case too.
  if ((await item.getAttribute('data-selected')) !== 'true' || !(await gitPanel(page).isVisible())) await item.click();
  await expect(item).toHaveAttribute('data-selected', 'true');
  await expect(gitPanel(page)).toBeVisible();
}

/** Shell session through the real IPC (optionally in another directory); listed in the sidebar. */
async function createShell(page: Page, projectId: string, name: string, workingDirectory?: string): Promise<TermHubSession> {
  const s = unwrap(
    await sessionsApi.create(page, {
      projectId,
      name,
      agentType: 'shell',
      startup: { mode: 'shell' },
      cols: 100,
      rows: 30,
      ...(workingDirectory ? { workingDirectory } : {}),
    }),
    `sessions.create(${name})`,
  );
  await refreshSessions(page);
  await expect(sessionItemById(page, s.id)).toBeVisible();
  await waitForShell(tmux, s.tmuxSessionName);
  return s;
}

async function openFromSidebar(page: Page, s: TermHubSession): Promise<Locator> {
  await sessionItemById(page, s.id).click();
  const pane = paneBySession(page, s.id);
  await expect(pane).toHaveAttribute('data-pane-state', 'attached', { timeout: 15_000 });
  return pane;
}

/** Real current directory of the session's shell, as tmux reports it. */
async function paneCwd(s: TermHubSession): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${s.tmuxSessionName}:`, '#{pane_current_path}']);
  return r.stdout.trim();
}

async function cdInPane(page: Page, pane: Locator, s: TermHubSession, dir: string): Promise<void> {
  await typeInPane(page, pane, `cd '${dir}'`);
  await expect.poll(() => paneCwd(s), { message: `shell of ${s.name} should be in ${dir}`, timeout: 10_000 }).toBe(dir);
}

/**
 * Window focus lost then regained (emulated, see header): the renderer refreshes
 * every watched target. Waits past Main's 1.5 s per-directory cache first, so a
 * refresh triggered here really re-runs git (callers then assert with a SHORT
 * timeout, well under the 10 s polling period, to prove the trigger worked).
 */
const TRIGGERED = 4_000;
async function focusRoundTrip(page: Page): Promise<void> {
  await page.waitForTimeout(1_600);
  await emulateBlur(page);
  await emulateFocus(page);
}

// ---------------------------------------------------------------------------
// 1. Project repositories: every change kind == git CLI
// ---------------------------------------------------------------------------

test('project Git panel + status bar == git CLI: clean, all change kinds, untracked dir, unborn, not a repo, missing folder', async () => {
  test.setTimeout(150_000);
  const repo = makeRepo(path.join(reposDir, 'kinds'), {
    files: {
      'README.md': '# kinds\n',
      'mod-unstaged.txt': 'a\n',
      'mod-both.txt': 'a\n',
      'del-unstaged.txt': 'a\n',
      'del-staged.txt': 'a\n',
      'rename-me.txt': 'rename me, a long enough content for rename detection\n',
      'type-change.txt': 'a\n',
      'src/deep/file.ts': 'export const x = 1;\n',
    },
  });
  const launched = await launch();
  const { page } = launched;

  // --- Clean repository.
  const pKinds = await addProject(launched, repo);
  const clean = cliTruth(repo);
  expect(clean).toMatchObject({ isRepo: true, branch: 'main', clean: true, sync: 'none', mainBranch: 'main' });
  await expectPanelMatches(page, clean, 'clean repo');
  const bar = statusBarGit(page);
  await expect(bar).toHaveAttribute('data-target', 'project');
  await expectGitMatches(bar, clean, 'clean repo (status bar)');
  await expect(page.getByTestId('statusbar-git-dirty')).toHaveCount(0);
  await expect(gitPanel(page).getByTestId('git-checked-at')).toHaveAttribute('data-checked-at', /^\d{13}$/);
  // Read-only panel: Refresh is the ONLY action on the repository; the only
  // other button navigates to the (read-only) Changes view.
  await expect(gitPanel(page).getByRole('button')).toHaveCount(2);
  await expect(gitPanel(page).getByTestId('git-panel-open-changes')).toBeVisible();
  await expect(gitPanel(page).getByTestId('git-refresh-btn')).toBeVisible();

  // --- Every change kind, made by a real git CLI outside TermHub.
  write(repo, 'mod-unstaged.txt', 'a\nb\n');
  write(repo, 'mod-both.txt', 'a\nstaged\n');
  git(repo, ['add', 'mod-both.txt']);
  write(repo, 'mod-both.txt', 'a\nstaged\nunstaged\n');
  rmSync(path.join(repo, 'del-unstaged.txt'));
  git(repo, ['rm', '-q', 'del-staged.txt']);
  git(repo, ['mv', 'rename-me.txt', 'renamed.txt']);
  write(repo, 'added-staged.txt', 'new\n');
  git(repo, ['add', 'added-staged.txt']);
  rmSync(path.join(repo, 'type-change.txt'));
  symlinkSync('README.md', path.join(repo, 'type-change.txt'));
  write(repo, 'src/deep/file.ts', 'export const x = 2;\n');
  write(repo, 'untracked.txt', 'u\n');
  write(repo, 'untracked-dir/a.txt', 'u\n');
  write(repo, 'untracked-dir/b.txt', 'u\n');
  write(repo, 'name with spaces é.txt', 'u\n');

  const dirty = cliTruth(repo);
  expect(new Set(dirty.files.map((f) => f.kind))).toEqual(
    new Set(['modified', 'added', 'deleted', 'renamed', 'type-changed', 'untracked']),
  );
  // Staleness is expected until a refresh: the panel still shows the clean state.
  await expect(gitPanel(page)).toHaveAttribute('data-clean', 'true');
  await refreshPanel(page);
  await expectPanelMatches(page, dirty, 'dirty repo');
  // Same key: the status bar (project target) shows the same, with the dirty dot.
  await expectGitMatches(bar, dirty, 'dirty repo (status bar)');
  await expect(page.getByTestId('statusbar-git-dirty')).toBeVisible();
  // Untracked directory = one entry (--untracked-files=normal), unicode/space path byte-exact.
  expect((await panelFiles(page)).map((f) => f.path)).toEqual(
    expect.arrayContaining(['untracked-dir/', 'name with spaces é.txt', 'renamed.txt']),
  );
  await expect(gitPanel(page)).toContainText(`${dirty.staged} staged · ${dirty.unstaged} unstaged`);
  await expect(gitPanel(page)).toContainText(`${dirty.changed} changed · ${dirty.untracked} untracked`);

  // --- Unborn repository (no commit yet) with an untracked file.
  const unborn = makeRepo(path.join(reposDir, 'unborn'), { branch: 'trunk', commit: false, files: { 'first.txt': 'x\n' } });
  await addProject(launched, unborn);
  const unbornTruth = cliTruth(unborn);
  expect(unbornTruth).toMatchObject({ branch: 'trunk', untracked: 1, mainBranch: null });
  await expectPanelMatches(page, unbornTruth, 'unborn repo');
  await expectGitMatches(bar, unbornTruth, 'unborn repo (status bar)');

  // --- Plain folder: not a repository.
  const plain = path.join(reposDir, 'plain');
  mkdirSync(plain);
  writeFileSync(path.join(plain, 'notes.txt'), 'x\n');
  await addProject(launched, plain);
  await expectGitMatches(gitPanel(page), cliTruth(plain), 'plain folder (panel)');
  await expectGitMatches(bar, cliTruth(plain), 'plain folder (status bar)');
  await expect(gitPanel(page)).toContainText('Not a Git repository');
  await expect(gitPanel(page).getByTestId('git-file')).toHaveCount(0);

  // --- Back to the first project: still the dirty truth (per-project state, no mix-up).
  await selectProject(page, pKinds);
  await expectPanelMatches(page, cliTruth(repo), 'dirty repo again');

  // --- The project folder disappears: "missing" (not an error, not a stale repo).
  rmSync(plain, { recursive: true, force: true });
  await selectProject(page, (await projectByPath(page, plain))!);
  await refreshPanel(page);
  await expect(gitPanel(page)).toHaveAttribute('data-git-state', 'missing');
  await expect(bar).toHaveAttribute('data-git-state', 'missing');
  await expect(gitPanel(page).getByTestId('git-file')).toHaveCount(0);
});

async function projectByPath(page: Page, dir: string): Promise<Project | undefined> {
  return (await listProjects(page)).find((p) => p.path === dir);
}

// ---------------------------------------------------------------------------
// 2. Sync information from LOCAL refs only; never fetches
// ---------------------------------------------------------------------------

test('sync: tracking ahead/behind, no upstream, gone upstream, detached HEAD, main branch — local refs only, never fetches', async () => {
  test.setTimeout(150_000);
  // A local bare "origin" (file path: no network at all).
  const origin = path.join(reposDir, 'origin.git');
  mkdirSync(origin);
  git(origin, ['init', '-q', '--bare', '-b', 'main']);
  const pusher = makeRepo(path.join(reposDir, 'pusher'), { files: { 'a.txt': '1\n' } });
  git(pusher, ['remote', 'add', 'origin', origin]);
  git(pusher, ['push', '-q', '-u', 'origin', 'main']);
  git(pusher, ['push', '-q', 'origin', 'main:feature']);

  // tracking: clone (origin/HEAD -> main), 2 commits pushed by someone else and fetched, 1 local commit.
  const tracking = path.join(reposDir, 'tracking');
  git(reposDir, ['clone', '-q', origin, tracking]);
  for (const n of [2, 3]) {
    write(pusher, 'a.txt', `${n}\n`);
    commitAll(pusher, `remote ${n}`);
  }
  git(pusher, ['push', '-q', 'origin', 'main']);
  git(tracking, ['fetch', '-q', 'origin']);
  rmSync(path.join(tracking, '.git', 'FETCH_HEAD'), { force: true }); // fixture's own fetch, not the app's
  write(tracking, 'local.txt', 'local\n');
  commitAll(tracking, 'local 1');
  // One more remote commit that is NOT fetched: TermHub must keep reporting behind 2 (no fetch).
  write(pusher, 'a.txt', '4\n');
  commitAll(pusher, 'remote 4');
  git(pusher, ['push', '-q', 'origin', 'main']);

  // gone: branch tracking origin/feature whose remote-tracking ref was removed locally.
  const gone = path.join(reposDir, 'gone');
  git(reposDir, ['clone', '-q', origin, gone]);
  git(gone, ['switch', '-q', '-c', 'feature', '--track', 'origin/feature']);
  git(gone, ['update-ref', '-d', 'refs/remotes/origin/feature']);

  // none: local-only repo on "master" (main branch fallback), no remote.
  const none = makeRepo(path.join(reposDir, 'none'), { branch: 'master' });
  // detached HEAD.
  const detached = makeRepo(path.join(reposDir, 'detached'));
  write(detached, 'b.txt', 'b\n');
  commitAll(detached, 'second');
  git(detached, ['switch', '-q', '--detach', 'HEAD~1']);

  const cases: Array<{ name: string; dir: string; expect: Record<string, unknown> }> = [
    { name: 'tracking', dir: tracking, expect: { branch: 'main', sync: 'tracking', ahead: 1, behind: 2, mainBranch: 'main' } },
    { name: 'gone', dir: gone, expect: { branch: 'feature', sync: 'gone', mainBranch: 'main' } },
    { name: 'none', dir: none, expect: { branch: 'master', sync: 'none', mainBranch: 'master' } },
    { name: 'detached', dir: detached, expect: { branch: '', detached: true, sync: 'none', mainBranch: 'main' } },
  ];
  const truths = cases.map((c) => {
    const t = cliTruth(c.dir);
    expect(t, `fixture ${c.name}`).toMatchObject(c.expect);
    return t;
  });
  const snapshots = cases.map((c) => snapshotGitDir(c.dir));

  const launched = await launch();
  const { page } = launched;
  const bar = statusBarGit(page);
  for (const [i, c] of cases.entries()) {
    await addProject(launched, c.dir);
    await refreshPanel(page);
    await expectPanelMatches(page, truths[i]!, c.name);
    await expectGitMatches(bar, truths[i]!, `${c.name} (status bar)`);
  }
  // Human labels for sync / detached.
  await expect(gitPanel(page)).toContainText(/detached/i);

  await quitAndWait(current);
  current = undefined;
  for (const [i, c] of cases.entries()) expectGitDirUntouched(c.dir, snapshots[i]!, c.name);
  // Still behind 2 by local refs, although origin has 3 new commits: nothing was fetched.
  expect(git(tracking, ['rev-list', '--count', 'HEAD..origin/main']).trim()).toBe('2');
  expect(git(origin, ['rev-list', '--count', 'main']).trim()).toBe('4');
});

// ---------------------------------------------------------------------------
// 3. Conflicts and large change sets
// ---------------------------------------------------------------------------

test('conflicted files are "unmerged" (neither staged nor unstaged), counted in conflicted and changed; >500 files truncated with complete counts', async () => {
  test.setTimeout(120_000);
  const repo = makeRepo(path.join(reposDir, 'conflict'), { files: { 'c.txt': 'base\n', 'other.txt': 'o\n' } });
  git(repo, ['switch', '-q', '-c', 'topic']);
  write(repo, 'c.txt', 'topic\n');
  commitAll(repo, 'topic');
  git(repo, ['switch', '-q', 'main']);
  write(repo, 'c.txt', 'main\n');
  write(repo, 'other.txt', 'o2\n');
  commitAll(repo, 'main');
  expect(() => git(repo, ['merge', '-q', 'topic'])).toThrow(/exit 1/);
  write(repo, 'after-conflict.txt', 'u\n');
  const truth = cliTruth(repo);
  expect(truth.conflicted).toBe(1);
  expect(truth.files.find((f) => f.path === 'c.txt')).toEqual({ path: 'c.txt', kind: 'unmerged', staged: false, unstaged: false });

  const big = makeRepo(path.join(reposDir, 'big'));
  for (let i = 0; i < 520; i++) write(big, `gen/file-${String(i).padStart(4, '0')}.txt`, `${i}\n`);
  write(big, 'README.md', '# changed\n');
  const bigTruth = cliTruth(big);
  // gen/ is ONE untracked directory entry with "normal": make the files individually visible.
  expect(bigTruth.untracked).toBe(1);
  git(big, ['add', 'gen']);
  const bigStaged = cliTruth(big);
  expect(bigStaged.changed).toBe(521);

  const launched = await launch();
  const { page } = launched;
  await addProject(launched, repo);
  await expectPanelMatches(page, truth, 'conflict');
  await expect(gitPanel(page)).toContainText('1 conflicted');
  await expect(gitPanel(page).locator('[data-testid="git-file"][data-path="c.txt"]')).toHaveAttribute('data-kind', 'unmerged');
  await expectGitMatches(statusBarGit(page), truth, 'conflict (status bar)');

  await addProject(launched, big);
  const panel = gitPanel(page);
  await expectGitMatches(panel, bigStaged, 'big (panel)');
  await expect(panel.getByTestId('git-file')).toHaveCount(500);
  await expect(panel.getByTestId('git-files-truncated')).toBeVisible();
  await expect(panel.getByTestId('git-files-truncated')).toContainText('500 of 521');
  await expect(panel).toHaveAttribute('data-changed', '521');
  // Every listed row is a real change reported by git.
  const truthPaths = new Set(bigStaged.files.map((f) => f.path));
  for (const f of await panelFiles(page)) expect(truthPaths.has(f.path), `${f.path} is a real change`).toBe(true);
});

// ---------------------------------------------------------------------------
// 4. Status bar follows the active pane's session and the shell's `cd`
// ---------------------------------------------------------------------------

test("status bar follows the active pane's session and its shell's current directory (cd); click opens the Git panel", async () => {
  test.setTimeout(150_000);
  const repoA = makeRepo(path.join(reposDir, 'repo-a'), { branch: 'alpha', files: { 'sub/x.txt': 'x\n' } });
  const repoB = makeRepo(path.join(reposDir, 'repo-b'), { branch: 'beta' });
  const repoC = makeRepo(path.join(reposDir, 'repo-c'), { branch: 'gamma' });
  write(repoC, 'dirty.txt', 'u\n');
  const plain = path.join(reposDir, 'plain-dir');
  mkdirSync(plain);

  const launched = await launch();
  const { page } = launched;
  const project = await addProject(launched, repoA);
  const s1 = await createShell(page, project.id, 'In A');
  const s2 = await createShell(page, project.id, 'In B', repoB);
  const bar = statusBarGit(page);

  // Pane 1: session in repo A.
  const pane1 = await openFromSidebar(page, s1);
  await expect(bar).toHaveAttribute('data-target', 'session');
  await expectGitMatches(bar, cliTruth(repoA), 'pane 1 (A)');

  // Split: pane 2 shows the session in repo B, and becomes active.
  await page.keyboard.press('Meta+d');
  await expect(panes(page)).toHaveCount(2);
  await pickInPicker(page, s2.id);
  await expect(paneBySession(page, s2.id)).toHaveAttribute('data-active', 'true');
  await expectGitMatches(bar, cliTruth(repoB), 'pane 2 (B)');
  // Back to pane 1.
  await focusPane(pane1);
  await expectGitMatches(bar, cliTruth(repoA), 'pane 1 again (A)');

  // `cd` in the shell of pane 1: the status bar follows the REAL current directory (tmux pane_current_path).
  await cdInPane(page, pane1, s1, repoC);
  await focusRoundTrip(page);
  await expectGitMatches(bar, cliTruth(repoC), 'after cd to C', TRIGGERED);
  await expect(page.getByTestId('statusbar-git-dirty')).toBeVisible();

  await cdInPane(page, pane1, s1, plain);
  await focusRoundTrip(page);
  await expectGitMatches(bar, cliTruth(plain), 'after cd to a plain folder', TRIGGERED);

  await cdInPane(page, pane1, s1, path.join(repoA, 'sub'));
  await focusRoundTrip(page);
  await expectGitMatches(bar, cliTruth(path.join(repoA, 'sub')), 'after cd to A/sub', TRIGGERED);
  await expect(bar).toHaveAttribute('data-branch', 'alpha');

  // Pane 2's shell did not move: still B.
  await focusPane(paneBySession(page, s2.id));
  await expectGitMatches(bar, cliTruth(repoB), 'pane 2 unchanged');

  // Polling also follows a `cd` without any explicit trigger (≤ 10 s period).
  await cdInPane(page, paneBySession(page, s2.id), s2, repoC);
  await expect(bar).toHaveAttribute('data-branch', 'gamma', { timeout: 15_000 });

  // Click: project view, Git panel in view, about the project folder (repo A).
  await bar.click();
  const panel = gitPanel(page);
  await expect(panel).toBeVisible();
  await expect(panel).toBeInViewport();
  await expectPanelMatches(page, cliTruth(repoA), 'panel after status bar click');
  await expect(projectItem(page, project.id)).toHaveAttribute('data-selected', 'true');
});

// ---------------------------------------------------------------------------
// 5. Change made by a real shell inside a TermHub session
// ---------------------------------------------------------------------------

test('a change made by a real shell inside a TermHub session is reflected after refresh (status bar and panel)', async () => {
  test.setTimeout(120_000);
  const repo = makeRepo(path.join(reposDir, 'shell-edit'), { files: { 'README.md': '# r\n', 'keep.txt': 'k\n' } });
  const launched = await launch();
  const { page } = launched;
  const project = await addProject(launched, repo);
  await expectPanelMatches(page, cliTruth(repo), 'initial');
  const s = await createShell(page, project.id, 'Editor');
  const pane = await openFromSidebar(page, s);
  const bar = statusBarGit(page);
  await expectGitMatches(bar, cliTruth(repo), 'initial (status bar, session)');
  await expect(bar).toHaveAttribute('data-clean', 'true');

  await typeInPane(page, pane, "printf 'more\\n' >> README.md && rm keep.txt && echo hi > from-shell.txt && echo EDIT_$((6*7))");
  await expect.poll(() => tmux.capturePane(s.tmuxSessionName), { timeout: 10_000 }).toContain('EDIT_42');
  expect(existsSync(path.join(repo, 'from-shell.txt'))).toBe(true);
  const truth = cliTruth(repo);
  expect(truth.files.map((f) => `${f.kind}:${f.path}`)).toEqual(['modified:README.md', 'untracked:from-shell.txt', 'deleted:keep.txt']);

  await focusRoundTrip(page);
  await expectGitMatches(bar, truth, 'after shell edit (status bar)', TRIGGERED);
  await expect(page.getByTestId('statusbar-git-dirty')).toBeVisible();

  await bar.click();
  await refreshPanel(page);
  await expectPanelMatches(page, truth, 'after shell edit (panel)');
  expect(readFileSync(path.join(repo, 'README.md'), 'utf8')).toBe('# r\nmore\n');
});

// ---------------------------------------------------------------------------
// 6. Refresh policy: polling only while visible and focused, refresh on focus
// ---------------------------------------------------------------------------

test('refresh policy: periodic while focused, paused while unfocused, immediate on focus regain; explicit Refresh', async () => {
  test.setTimeout(120_000);
  const repo = makeRepo(path.join(reposDir, 'policy'));
  const launched = await launch();
  const { page } = launched;
  await addProject(launched, repo);
  const panel = gitPanel(page);
  await expectPanelMatches(page, cliTruth(repo), 'initial');

  // Focused: an external change shows up by itself within the 10 s period.
  write(repo, 'poll-1.txt', '1\n');
  await expect(panel).toHaveAttribute('data-untracked', '1', { timeout: 14_000 });

  // Unfocused: no refresh at all, for longer than one period.
  await emulateBlur(page);
  const checkedBefore = await panel.getByTestId('git-checked-at').getAttribute('data-checked-at');
  write(repo, 'poll-2.txt', '2\n');
  await page.waitForTimeout(12_500);
  await expect(panel).toHaveAttribute('data-untracked', '1');
  expect(await panel.getByTestId('git-checked-at').getAttribute('data-checked-at')).toBe(checkedBefore);

  // Focus regained: refreshed at once (well under the period).
  const t0 = Date.now();
  await emulateFocus(page);
  await expect(panel).toHaveAttribute('data-untracked', '2', { timeout: 5_000 });
  expect(Date.now() - t0).toBeLessThan(5_000);
  await expectPanelMatches(page, cliTruth(repo), 'after focus');

  // Explicit Refresh (forced, bypasses Main's 1.5 s cache) right after a change.
  write(repo, 'poll-3.txt', '3\n');
  await refreshPanel(page);
  await expect(panel).toHaveAttribute('data-untracked', '3');
  write(repo, 'poll-4.txt', '4\n');
  await refreshPanel(page);
  await expectPanelMatches(page, cliTruth(repo), 'after two quick Refresh');
});

// ---------------------------------------------------------------------------
// 7. Read-only proof
// ---------------------------------------------------------------------------

test('read-only: .git untouched (stale index included), no lock, no FETCH_HEAD; every git command the app ran is read-only', async () => {
  test.setTimeout(120_000);
  const repo = makeRepo(path.join(reposDir, 'readonly'), { files: { 'README.md': '# ro\n', 'a.txt': 'a\n', 'b.txt': 'b\n' } });
  write(repo, 'a.txt', 'a changed\n');
  git(repo, ['add', 'a.txt']);
  write(repo, 'u.txt', 'u\n');
  // Stale index: b.txt's mtime changes, its content does not. A plain `git status` would
  // refresh (rewrite) the index; with --no-optional-locks it must not.
  const future = new Date(Date.now() + 60_000);
  utimesSync(path.join(repo, 'b.txt'), future, future);
  const truth = cliTruth(repo);
  expect(truth.files.map((f) => f.path)).toEqual(['a.txt', 'u.txt']); // b.txt is NOT a change
  const before = snapshotGitDir(repo);
  const head = git(repo, ['rev-parse', 'HEAD']).trim();

  const logFile = path.join(tmpRoot, `git-argv-${Date.now()}.log`);
  const wrapper = writeGitWrapper(path.join(tmpRoot, `git-logging-${Date.now()}`), logFile);
  const launched = await launch({ TERMHUB_GIT_PATH: wrapper });
  const { page } = launched;
  const project = await addProject(launched, repo);
  await expectPanelMatches(page, truth, 'read-only repo');
  for (let i = 0; i < 3; i++) await refreshPanel(page);
  // Session target too (live shell directory).
  const s = await createShell(page, project.id, 'RO');
  await openFromSidebar(page, s);
  await expectGitMatches(statusBarGit(page), truth, 'read-only repo (session)');
  await focusRoundTrip(page);
  await expect(statusBarGit(page)).toHaveAttribute('data-loading', 'false');
  await quitAndWait(current);
  current = undefined;

  expectGitDirUntouched(repo, before, 'read-only repo');
  expect(git(repo, ['rev-parse', 'HEAD']).trim()).toBe(head);
  expect(cliTruth(repo)).toEqual(truth);

  const lines = readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
  expect(lines.length, 'the app ran git through TERMHUB_GIT_PATH').toBeGreaterThan(0);
  const allowed = [
    /^rev-parse --show-toplevel$/,
    // M1: configured filter drivers are listed (reading config runs nothing) so status can disable them.
    /^config -z --get-regexp \^filter\\\.$/,
    /^status --porcelain=v2 --branch -z --untracked-files=normal --ignore-submodules=all$/,
    /^symbolic-ref --quiet --short refs\/remotes\/origin\/HEAD$/,
    /^rev-parse --verify --quiet refs\/heads\/(main|master)$/,
  ];
  const prefix = /^--no-optional-locks -c core\.fsmonitor=false -C (\/\S.*?) (rev-parse|config|status|symbolic-ref)( .*)?$/;
  const seen = new Set<string>();
  for (const line of lines) {
    const m = prefix.exec(line);
    expect(m, `git invocation must carry --no-optional-locks / fsmonitor off / -C: "${line}"`).not.toBeNull();
    const dir = m![1]!;
    expect(dir === repo, `git only ran in the inspected repo (got ${dir})`).toBe(true);
    const sub = `${m![2]}${m![3] ?? ''}`;
    expect(allowed.some((r) => r.test(sub)), `allowed read-only subcommand: "${sub}"`).toBe(true);
    seen.add(m![2]!);
    expect(line).not.toMatch(/\b(fetch|pull|push|commit|checkout|switch|reset|add|merge|rebase|gc|update-index|stash)\b/);
  }
  expect([...seen].sort()).toEqual(['config', 'rev-parse', 'status', 'symbolic-ref']);
});

// ---------------------------------------------------------------------------
// 8. Slow git never blocks the interface
// ---------------------------------------------------------------------------

test('slow git: the status bar shows loading while the terminal keeps accepting input', async () => {
  test.setTimeout(120_000);
  const repoA = makeRepo(path.join(reposDir, 'slow-a'), { branch: 'slow-a' });
  const repoB = makeRepo(path.join(reposDir, 'slow-b'), { branch: 'slow-b' });
  write(repoB, 'u.txt', 'u\n');
  const logFile = path.join(tmpRoot, `git-slow-${Date.now()}.log`);
  const wrapper = writeGitWrapper(path.join(tmpRoot, `git-slow-${Date.now()}`), logFile, 6);
  const launched = await launch({ TERMHUB_GIT_PATH: wrapper });
  const { page } = launched;
  const project = await addProject(launched, repoA);
  await expect(gitPanel(page)).toHaveAttribute('data-git-state', 'repository', { timeout: 20_000 });
  const s = await createShell(page, project.id, 'Slow', repoB);

  // Opening the session switches the status bar to a NEW directory: a 6 s git run starts.
  const pane = await openFromSidebar(page, s);
  const bar = statusBarGit(page);
  await expect(bar).toHaveAttribute('data-target', 'session');
  await expect(bar).toHaveAttribute('data-loading', 'true', { timeout: 3_000 });
  const t0 = Date.now();

  // Meanwhile the terminal is fully interactive (keystrokes -> tmux -> shell -> xterm).
  await typeInPane(page, pane, 'echo TYPED_WHILE_GIT_$((20+3))');
  await expect.poll(() => tmux.capturePane(s.tmuxSessionName), { timeout: 4_000 }).toContain('TYPED_WHILE_GIT_23');
  await expect(paneRows(pane)).toContainText('TYPED_WHILE_GIT_23', { timeout: 2_000 });
  expect(Date.now() - t0, 'the echo round trip happened while git was still running').toBeLessThan(5_000);
  await expect(bar).toHaveAttribute('data-loading', 'true');

  // Then the real status arrives.
  await expectGitMatches(bar, cliTruth(repoB), 'slow repo B');
  await expect(bar).toHaveAttribute('data-loading', 'false');
  expect(Date.now() - t0).toBeGreaterThan(3_000);
});

// ---------------------------------------------------------------------------
// 9. Git unavailable
// ---------------------------------------------------------------------------

test('TERMHUB_GIT_PATH missing or not executable: "unavailable" everywhere, terminals unaffected', async () => {
  test.setTimeout(120_000);
  const repo = makeRepo(path.join(reposDir, 'nogit'));

  // (a) Path that does not exist.
  let launched = await launch({ TERMHUB_GIT_PATH: path.join(tmpRoot, 'does-not-exist', 'git') });
  let page = launched.page;
  const project = await addProject(launched, repo);
  await expect(gitPanel(page)).toHaveAttribute('data-git-state', 'unavailable');
  await expect(gitPanel(page)).toContainText('Git unavailable');
  await expect(statusBarGit(page)).toHaveAttribute('data-git-state', 'unavailable');
  await expect(statusBarGit(page)).toContainText('Git unavailable');
  await expect(gitPanel(page).getByTestId('git-file')).toHaveCount(0);
  await refreshPanel(page);
  await expect(gitPanel(page)).toHaveAttribute('data-git-state', 'unavailable');
  // A shell session still works.
  const s = await createShell(page, project.id, 'No git');
  const pane = await openFromSidebar(page, s);
  await expect(statusBarGit(page)).toHaveAttribute('data-git-state', 'unavailable');
  await typeInPane(page, pane, 'echo STILL_OK_$((40+2))');
  await expect.poll(() => tmux.capturePane(s.tmuxSessionName), { timeout: 10_000 }).toContain('STILL_OK_42');
  await quitAndWait(current);
  current = undefined;

  // (b) Existing but non-executable file.
  const notExec = path.join(tmpRoot, `git-not-exec-${Date.now()}`);
  writeFileSync(notExec, '#!/bin/sh\nexit 0\n');
  chmodSync(notExec, 0o644);
  launched = await launch({ TERMHUB_GIT_PATH: notExec });
  page = launched.page;
  await selectProject(page, project);
  await expect(gitPanel(page)).toHaveAttribute('data-git-state', 'unavailable');
  await expect(statusBarGit(page)).toHaveAttribute('data-git-state', 'unavailable');
});
