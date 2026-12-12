/**
 * Agent Intelligence phase 1 — File Changes Explorer acceptance tests.
 *
 * Real, non-simulated: the built Electron app, real SQLite, real tmux on a
 * unique socket, and REAL git repositories in temp folders (isolated git
 * config, see helpers/git.ts). Expected values come from the git CLI.
 *
 * Proves, on the real app:
 * - every change kind is listed in the right group; a file changed both in
 *   the index and in the worktree appears twice with two distinct diffs;
 * - binary / too-large / conflict / not-a-repository / git unavailable states;
 * - search, filters, keyboard navigation, selection kept across a refresh,
 *   outdated diff refreshed;
 * - copy path (clipboard) and reveal (TERMHUB_REVEAL_FAKE hook, never Finder);
 * - READ-ONLY: `.git` is byte-for-byte untouched and the worktree files are
 *   unchanged after browsing every entry;
 * - a hostile repository (external diff, diff driver, textconv, filters,
 *   fsmonitor, pager) never runs any of its programs while being explored.
 *
 * Isolation: own tmux socket and user-data dir per test; repositories under a
 * per-run temp root. Never the real `termhub` socket, userData or repositories.
 */
import { expect, test, type Page } from '@playwright/test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, waitForReady, type LaunchedApp } from '../helpers/app';
import { cliTruth, expectGitDirUntouched, git, makeRepo, snapshotGitDir, write } from '../helpers/git';
import { createProjectViaUi, projectItem, quitAndWait, type Project } from '../helpers/projects';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

let tmux: TmuxHelper;
let tmpRoot: string;
let userDataDir: string;
let reposDir: string;
let current: LaunchedApp | undefined;

test.beforeAll(() => {
  tmpRoot = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'termhub-e2e-changes-')));
});

test.beforeEach(async ({}, testInfo) => {
  tmux = new TmuxHelper(uniqueSocketName('termhub_e2ech'));
  const id = testInfo.testId.slice(0, 8);
  userDataDir = realpathSync(mkdtempSync(path.join(tmpRoot, `ud-${id}-`)));
  reposDir = realpathSync(mkdtempSync(path.join(tmpRoot, `repos-${id}-`)));
  expect(cliTruth(reposDir).isRepo, 'temp root must not be inside a Git repository').toBe(false);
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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function launch(env: Record<string, string> = {}, lang?: string): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, {
    userDataDir,
    env: { TERMHUB_REVEAL_FAKE: '1', ...env },
    ...(lang ? { lang, env: { TERMHUB_REVEAL_FAKE: '1', TERMHUB_SYSTEM_LANGUAGES_FAKE: lang, ...env } } : {}),
  });
  await waitForReady(current.page);
  return current;
}

async function addProject(launched: LaunchedApp, dir: string): Promise<Project> {
  const p = await createProjectViaUi(launched.page, launched.app, dir);
  const item = projectItem(launched.page, p.id);
  if ((await item.getAttribute('data-selected')) !== 'true') await item.click();
  await expect(item).toHaveAttribute('data-selected', 'true');
  return p;
}

async function openChanges(page: Page): Promise<void> {
  await page.getByTestId('nav-changes').click();
  await expect(page.getByTestId('changes-view')).toBeVisible();
}

async function refresh(page: Page): Promise<void> {
  // Past Main's 1.5 s cache is irrelevant: Refresh forces.
  await page.getByTestId('changes-refresh').click();
  await expect(page.getByTestId('changes-refresh')).toHaveAttribute('data-busy', 'false', { timeout: 15_000 });
}

const entries = (page: Page) => page.getByTestId('changes-entry');
const entry = (page: Page, area: string, p: string) =>
  page.locator(`[data-testid="changes-entry"][data-area="${area}"][data-path="${p}"]`);

async function listed(page: Page): Promise<string[]> {
  return entries(page).evaluateAll((els) =>
    els.map((e) => `${e.getAttribute('data-area')}:${e.getAttribute('data-kind')}:${e.getAttribute('data-path')}`),
  );
}

async function selectEntry(page: Page, area: string, p: string) {
  await entry(page, area, p).click();
  const viewer = page.getByTestId('diff-viewer');
  await expect(viewer).toHaveAttribute('data-path', p);
  await expect(viewer).toHaveAttribute('data-area', area);
  await expect(viewer).not.toHaveAttribute('data-kind', 'loading', { timeout: 15_000 });
  return viewer;
}

async function diffLines(page: Page): Promise<string[]> {
  return page
    .getByTestId('diff-line')
    .evaluateAll((els) => els.map((e) => `${e.getAttribute('data-type')}|${(e.querySelector('[data-diff-text]') ?? e).textContent ?? ''}`));
}

async function revealed(launched: LaunchedApp): Promise<string[]> {
  return launched.app.evaluate(() => (globalThis as unknown as { __termhubRevealed?: string[] }).__termhubRevealed ?? []);
}

function writeMarkerScript(dir: string, name: string, marker: string, tail = 'cat'): string {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/sh\necho ran >> '${marker}'\n${tail}\n`);
  chmodSync(file, 0o755);
  return file;
}

// ---------------------------------------------------------------------------
// 1. Every change kind, staged vs unstaged, read-only proof
// ---------------------------------------------------------------------------

test('lists every change kind in its group; staged and unstaged versions of one file are distinct; nothing is modified', async () => {
  test.setTimeout(150_000);
  const repo = makeRepo(path.join(reposDir, 'kinds'), {
    files: {
      'README.md': '# kinds\n',
      'both.txt': 'one\ntwo\nthree\n',
      'unstaged.txt': 'a\n',
      'del-staged.txt': 'gone\n',
      'del-unstaged.txt': 'gone too\n',
      'rename-me.txt': 'rename me, a long enough content for rename detection\nline 2\nline 3\n',
      'image.bin': 'x',
    },
  });
  // both.txt: one change staged, another on top in the worktree (MM).
  write(repo, 'both.txt', 'one\nTWO-staged\nthree\n');
  git(repo, ['add', 'both.txt']);
  write(repo, 'both.txt', 'one\nTWO-staged\nthree\nfour-unstaged\n');
  write(repo, 'unstaged.txt', 'a\nb\n');
  git(repo, ['rm', '-q', 'del-staged.txt']);
  rmSync(path.join(repo, 'del-unstaged.txt'));
  git(repo, ['mv', 'rename-me.txt', 'renamed.txt']);
  write(repo, 'image.bin', '\u0000\u0001\u0002binary\u0000');
  write(repo, 'notes/new file é.md', '# hello\nworld\n');
  const big = Array.from({ length: 6000 }, (_, i) => `line ${i}`).join('\n') + '\n';
  write(repo, 'big.txt', big);

  const filesBefore = Object.fromEntries(
    ['both.txt', 'unstaged.txt', 'renamed.txt', 'image.bin', 'notes/new file é.md', 'big.txt'].map((f) => [
      f,
      readFileSync(path.join(repo, f), 'latin1'),
    ]),
  );
  const gitBefore = snapshotGitDir(repo);

  const launched = await launch();
  const { page } = launched;
  const p = await addProject(launched, repo);
  await openChanges(page);
  await expect(page.getByTestId('changes-view')).toHaveAttribute('data-project-id', p.id);
  await expect(page.getByTestId('changes-totals')).toHaveAttribute('data-files', /\d+/, { timeout: 15_000 });

  const all = await listed(page);
  expect(all).toEqual(
    expect.arrayContaining([
      'staged:modified:both.txt',
      'unstaged:modified:both.txt',
      'unstaged:modified:unstaged.txt',
      'staged:deleted:del-staged.txt',
      'unstaged:deleted:del-unstaged.txt',
      'staged:renamed:renamed.txt',
      'unstaged:modified:image.bin',
      'untracked:untracked:notes/new file é.md',
      'untracked:untracked:big.txt',
    ]),
  );
  // Group order: staged entries before unstaged before untracked.
  const areas = all.map((s) => s.split(':')[0]);
  expect(areas).toEqual([...areas].sort((a, b) => ['conflicted', 'staged', 'unstaged', 'untracked'].indexOf(a!) - ['conflicted', 'staged', 'unstaged', 'untracked'].indexOf(b!)));
  await expect(entry(page, 'staged', 'renamed.txt')).toHaveAttribute('data-original-path', 'rename-me.txt');

  // Staged diff of both.txt: index vs HEAD, without the worktree-only line.
  let viewer = await selectEntry(page, 'staged', 'both.txt');
  await expect(viewer).toHaveAttribute('data-kind', 'text');
  await expect(viewer).toHaveAttribute('data-base', 'index-vs-head');
  let lines = await diffLines(page);
  expect(lines).toContain('removed|two');
  expect(lines).toContain('added|TWO-staged');
  expect(lines.join('\n')).not.toContain('four-unstaged');

  // Unstaged diff of the same file: worktree vs index, only the worktree change.
  viewer = await selectEntry(page, 'unstaged', 'both.txt');
  await expect(viewer).toHaveAttribute('data-base', 'worktree-vs-index');
  lines = await diffLines(page);
  expect(lines).toContain('added|four-unstaged');
  expect(lines.join('\n')).not.toContain('removed|two');

  // Rename: diffed through both paths (not shown as a pure addition).
  viewer = await selectEntry(page, 'staged', 'renamed.txt');
  await expect(viewer).toHaveAttribute('data-kind', 'text');
  expect((await diffLines(page)).filter((l) => l.startsWith('added|')).length).toBe(0);

  // Deleted (unstaged): only removals, reveal disabled (not on disk).
  viewer = await selectEntry(page, 'unstaged', 'del-unstaged.txt');
  lines = await diffLines(page);
  expect(lines).toContain('removed|gone too');
  expect(lines.some((l) => l.startsWith('added|'))).toBe(false);
  await expect(page.getByTestId('changes-reveal')).toBeDisabled();

  // Binary.
  viewer = await selectEntry(page, 'unstaged', 'image.bin');
  await expect(viewer).toHaveAttribute('data-kind', 'binary');
  await expect(page.getByTestId('diff-binary')).toBeVisible();

  // Untracked, Unicode + space in the path.
  viewer = await selectEntry(page, 'untracked', 'notes/new file é.md');
  await expect(viewer).toHaveAttribute('data-base', 'untracked');
  expect(await diffLines(page)).toEqual(['added|# hello', 'added|world']);

  // > MAX_DIFF_LINES lines: truncated, explicitly.
  viewer = await selectEntry(page, 'untracked', 'big.txt');
  await expect(page.getByTestId('diff-truncated')).toBeVisible();

  // Copy path (relative then absolute) -> clipboard.
  await selectEntry(page, 'unstaged', 'unstaged.txt');
  await page.getByTestId('changes-copy-path').click();
  await page.getByTestId('changes-copy-relative').click();
  await expect.poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('unstaged.txt');
  // Wait for the first menu's close animation to end before reopening it.
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByTestId('changes-copy-path').click();
  await page.getByTestId('changes-copy-absolute').click();
  await expect.poll(() => launched.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(path.join(repo, 'unstaged.txt'));

  // Reveal: Main resolves the entry itself; the fake hook records instead of opening Finder.
  await page.getByTestId('changes-reveal').click();
  await expect.poll(() => revealed(launched)).toEqual([path.join(repo, 'unstaged.txt')]);

  // No "open file" action anywhere in the view.
  await expect(page.getByTestId('changes-view').getByRole('button', { name: /^open$/i })).toHaveCount(0);

  // READ-ONLY: browsing everything + a forced refresh touched neither .git nor the files.
  await refresh(page);
  expectGitDirUntouched(repo, gitBefore, 'after browsing every entry');
  for (const [f, content] of Object.entries(filesBefore)) {
    expect(readFileSync(path.join(repo, f), 'latin1'), `${f} unchanged`).toBe(content);
  }
  expect(git(repo, ['stash', 'list'])).toBe('');
});

// ---------------------------------------------------------------------------
// 2. Search, filters, keyboard, refresh with kept selection + outdated diff
// ---------------------------------------------------------------------------

test('search, filters, keyboard navigation; a refresh keeps the selection and refreshes its diff', async () => {
  test.setTimeout(120_000);
  const repo = makeRepo(path.join(reposDir, 'ux'), { files: { 'a.txt': '1\n', 'b.txt': '1\n', 'src/c.ts': 'x\n' } });
  write(repo, 'a.txt', '1\n2\n');
  write(repo, 'b.txt', '1\n2\n');
  write(repo, 'src/c.ts', 'y\n');
  write(repo, 'new.md', 'n\n');

  const launched = await launch();
  const { page } = launched;
  await addProject(launched, repo);
  await openChanges(page);
  await expect(entries(page)).toHaveCount(4, { timeout: 15_000 });

  // Search by path token.
  await page.getByTestId('changes-search').fill('src');
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first()).toHaveAttribute('data-path', 'src/c.ts');
  await page.getByTestId('changes-search').fill('');
  await expect(entries(page)).toHaveCount(4);

  // Filter chip: untracked only.
  await page.getByTestId('changes-filter-untracked').click();
  await expect(entries(page)).toHaveCount(1);
  await expect(entries(page).first()).toHaveAttribute('data-path', 'new.md');
  await page.getByTestId('changes-filter-untracked').click();
  await expect(entries(page)).toHaveCount(4);

  // Keyboard: select the first entry, move down with the arrow key.
  await entries(page).first().click();
  const firstPath = await entries(page).first().getAttribute('data-path');
  await page.keyboard.press('ArrowDown');
  const second = entries(page).nth(1);
  await expect(second).toHaveAttribute('data-selected', 'true');
  expect(await second.getAttribute('data-path')).not.toBe(firstPath);

  // Select b.txt, change it outside TermHub, refresh: still selected, diff shows the new content.
  await selectEntry(page, 'unstaged', 'b.txt');
  expect(await diffLines(page)).toContain('added|2');
  write(repo, 'b.txt', '1\n2\n3-external\n');
  await refresh(page);
  await expect(entry(page, 'unstaged', 'b.txt')).toHaveAttribute('data-selected', 'true');
  await expect.poll(() => diffLines(page), { timeout: 10_000 }).toContain('added|3-external');
  await expect(page.getByTestId('diff-viewer')).not.toHaveAttribute('data-outdated', 'true');

  // The selected file disappears (reverted outside TermHub): selection cleared, explicit notice.
  git(repo, ['checkout', '--', 'b.txt']);
  await refresh(page);
  await expect(entry(page, 'unstaged', 'b.txt')).toHaveCount(0);
  await expect(page.getByTestId('changes-selection-gone')).toBeVisible();
});

// ---------------------------------------------------------------------------
// 3. Conflicts, not a repository, git unavailable, French UI
// ---------------------------------------------------------------------------

test('conflicts are listed with their type and no diff; not-a-repository and git-unavailable states are explicit', async () => {
  test.setTimeout(150_000);
  const repo = makeRepo(path.join(reposDir, 'conflict'), { files: { 'c.txt': 'base\n' } });
  git(repo, ['checkout', '-q', '-b', 'other']);
  write(repo, 'c.txt', 'theirs\n');
  git(repo, ['commit', '-qam', 'theirs']);
  git(repo, ['checkout', '-q', 'main']);
  write(repo, 'c.txt', 'ours\n');
  git(repo, ['commit', '-qam', 'ours']);
  try {
    git(repo, ['merge', '-q', 'other']);
  } catch {
    // expected: conflict
  }
  const plain = path.join(reposDir, 'plain');
  write(plain, 'file.txt', 'not a repo\n');

  const launched = await launch();
  const { page } = launched;
  await addProject(launched, repo);
  await openChanges(page);
  await expect(entry(page, 'conflicted', 'c.txt')).toBeVisible({ timeout: 15_000 });
  const viewer = await selectEntry(page, 'conflicted', 'c.txt');
  await expect(viewer).toHaveAttribute('data-kind', 'conflict');
  await expect(page.getByTestId('diff-conflict')).toContainText(/both modified/i);

  await addProject(launched, plain);
  await openChanges(page);
  await expect(page.getByTestId('changes-state')).toHaveAttribute('data-state', 'not-repository', { timeout: 15_000 });

  await quitAndWait(current);
  current = undefined;
  const launched2 = await launch({ TERMHUB_GIT_PATH: path.join(reposDir, 'no-such-git') });
  await launched2.page.getByTestId('nav-changes').click();
  await expect(launched2.page.getByTestId('changes-state')).toHaveAttribute('data-state', 'unavailable', { timeout: 15_000 });
});

test('French interface', async () => {
  test.setTimeout(90_000);
  const repo = makeRepo(path.join(reposDir, 'fr'), { files: { 'a.txt': '1\n' } });
  write(repo, 'a.txt', '1\n2\n');
  git(repo, ['add', 'a.txt']);
  write(repo, 'z.txt', 'new\n');
  const launched = await launch({ TERMHUB_SYSTEM_LANGUAGES_FAKE: 'fr-FR' }, 'fr-FR');
  const { page } = launched;
  await addProject(launched, repo);
  await expect(page.getByTestId('nav-changes')).toContainText('Changements');
  await openChanges(page);
  await expect(page.getByTestId('changes-group-staged')).toContainText(/Indexés/);
  await expect(page.getByTestId('changes-group-untracked')).toContainText(/Non suivis/);
  await selectEntry(page, 'staged', 'a.txt');
  await expect(page.getByTestId('diff-base')).toContainText('Index ↔ HEAD');
});

// ---------------------------------------------------------------------------
// 4. Hostile repository: no repository-controlled program ever runs
// ---------------------------------------------------------------------------

test('a hostile repository (external diff, diff driver, textconv, filters, fsmonitor, pager, hooks) never runs a program while explored', async () => {
  test.setTimeout(150_000);
  const scripts = path.join(reposDir, 'scripts');
  write(scripts, '.keep', '');
  const marker = path.join(reposDir, 'MARKER');
  const evil = (name: string, tail?: string) => writeMarkerScript(scripts, name, marker, tail);

  const repo = makeRepo(path.join(reposDir, 'hostile'), { files: { 'a.txt': 'one\n', 'b.txt': 'one\n', 'c.dat': 'one\n' } });
  write(repo, '.gitattributes', '*.txt diff=evil filter=evil\n*.dat diff=evil2\n');
  git(repo, ['add', '.gitattributes']);
  git(repo, ['commit', '-qm', 'attrs']);
  const hooks = path.join(reposDir, 'hooks');
  for (const h of ['pre-commit', 'post-checkout', 'post-index-change', 'reference-transaction', 'fsmonitor-watchman']) {
    write(hooks, h, '');
    writeMarkerScript(hooks, h, marker, 'exit 0');
  }
  for (const [k, v] of [
    ['diff.external', evil('external')],
    ['diff.evil.command', evil('command')],
    ['diff.evil.textconv', evil('textconv')],
    ['diff.evil.cachetextconv', 'true'],
    ['diff.evil2.textconv', evil('textconv2')],
    ['filter.evil.clean', evil('clean')],
    ['filter.evil.smudge', evil('smudge')],
    ['filter.evil.process', evil('process', 'exit 1')],
    ['filter.evil.required', 'true'],
    ['core.fsmonitor', evil('fsmonitor', 'exit 0')],
    ['core.pager', evil('pager')],
    ['pager.diff', evil('pagerdiff')],
    ['core.hooksPath', hooks],
  ] as const) {
    git(repo, ['config', k, v]);
  }
  // Staged + unstaged + untracked changes, with stat-dirty files (forces re-hashing through filters).
  write(repo, 'a.txt', 'one\ntwo\n');
  git(repo, ['-c', 'filter.evil.clean=', '-c', 'filter.evil.smudge=', '-c', 'filter.evil.process=', '-c', 'filter.evil.required=false', 'add', 'a.txt']);
  write(repo, 'a.txt', 'one\ntwo\nthree\n');
  write(repo, 'b.txt', 'one\nchanged\n');
  write(repo, 'c.dat', 'one\nchanged\n');
  write(repo, 'u.txt', 'untracked\n');
  rmSync(marker, { force: true });
  const gitBefore = snapshotGitDir(repo);

  const launched = await launch();
  const { page } = launched;
  await addProject(launched, repo);
  await openChanges(page);
  await expect(entries(page).first()).toBeVisible({ timeout: 15_000 });
  for (const s of await listed(page)) {
    const [area, , p] = s.split(':') as [string, string, string];
    await selectEntry(page, area, p);
  }
  await refresh(page);
  expect(existsSync(marker), 'no repository-controlled program ran').toBe(false);
  expectGitDirUntouched(repo, gitBefore, 'hostile repository explored');

  // Symlink pointing outside the repository: listed, never followed.
  symlinkSync('/etc/hosts', path.join(repo, 'link-out'));
  await refresh(page);
  await selectEntry(page, 'untracked', 'link-out');
  await expect(page.getByTestId('diff-symlink')).toBeVisible();
  expect((await diffLines(page)).join('\n')).not.toMatch(/localhost/);
  expect(existsSync(marker)).toBe(false);
});
