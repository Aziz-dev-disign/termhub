/**
 * Phase 7 (read-only Git) E2E helpers: REAL temp repositories built with an
 * isolated git configuration, the "CLI truth" (expected values computed with
 * git itself, independently of TermHub's porcelain v2 parser), `.git`
 * snapshots for the read-only proof, git wrapper scripts for
 * TERMHUB_GIT_PATH, and locators for the status bar segment / Git panel.
 *
 * Isolation: every git command run by the tests uses GIT_CONFIG_GLOBAL=/dev/null,
 * GIT_CONFIG_NOSYSTEM=1, a fixed author/committer, no signing, no hooks and
 * GIT_OPTIONAL_LOCKS=0 (so the TESTS' own `git status` never refreshes the
 * index behind the read-only proof). Repositories live in temp folders only;
 * the user's real repositories and git config are never touched.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// Isolated git
// ---------------------------------------------------------------------------

/** Resolved once: the git the tests use (the same one the app finds on a standard macOS PATH). */
export const REAL_GIT = resolveRealGit();

function resolveRealGit(): string {
  for (const candidate of ['/opt/homebrew/bin/git', '/usr/local/bin/git', '/usr/bin/git']) {
    if (existsSync(candidate)) return candidate;
  }
  return 'git';
}

/** Environment of every git command run by the tests (no inherited GIT_*, isolated config). */
export function isolatedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith('GIT_')) env[k] = v;
  }
  return {
    ...env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'TermHub E2E',
    GIT_AUTHOR_EMAIL: 'e2e@termhub.invalid',
    GIT_COMMITTER_NAME: 'TermHub E2E',
    GIT_COMMITTER_EMAIL: 'e2e@termhub.invalid',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
  };
}

/** Fixed `-c` options (repos must not depend on any global config). */
const FIXED_CONFIG = [
  '-c', 'user.name=TermHub E2E',
  '-c', 'user.email=e2e@termhub.invalid',
  '-c', 'commit.gpgsign=false',
  '-c', 'tag.gpgsign=false',
  '-c', 'init.defaultBranch=main',
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
  '-c', 'advice.detachedHead=false',
];

/** Run git in `dir` (argv, no shell). Throws with stderr on failure. */
export function git(dir: string, args: string[]): string {
  try {
    return execFileSync(REAL_GIT, [...FIXED_CONFIG, '-C', dir, ...args], {
      env: isolatedGitEnv(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (err) {
    const e = err as { stderr?: string; status?: number };
    throw new Error(`git ${args.join(' ')} failed in ${dir} (exit ${e.status}): ${e.stderr ?? String(err)}`);
  }
}

/** Like `git` but returns null instead of throwing (exit code != 0). */
export function gitTry(dir: string, args: string[]): string | null {
  try {
    return git(dir, args);
  } catch {
    return null;
  }
}

export function write(dir: string, rel: string, content: string): void {
  const file = path.join(dir, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** `git init -b <branch>` + one commit with `files` (default: README.md). */
export function makeRepo(
  dir: string,
  opts: { branch?: string; files?: Record<string, string>; commit?: boolean } = {},
): string {
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '-b', opts.branch ?? 'main']);
  const files = opts.files ?? { 'README.md': '# fixture\n' };
  for (const [rel, content] of Object.entries(files)) write(dir, rel, content);
  if (opts.commit !== false) {
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'initial']);
  }
  return dir;
}

export function commitAll(dir: string, message: string): void {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', message]);
}

// ---------------------------------------------------------------------------
// CLI truth (independent of TermHub's parser: porcelain v1 + plumbing)
// ---------------------------------------------------------------------------

export interface ExpectedFile {
  path: string;
  kind: string;
  staged: boolean;
  unstaged: boolean;
}

export interface CliTruth {
  isRepo: boolean;
  branch: string; // '' when detached
  detached: boolean;
  clean: boolean;
  changed: number;
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  sync: 'none' | 'gone' | 'tracking';
  ahead?: number;
  behind?: number;
  mainBranch: string | null;
  files: ExpectedFile[];
}

const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

function kindOf(xy: string): string {
  if (UNMERGED.has(xy)) return 'unmerged';
  if (xy.includes('R')) return 'renamed';
  if (xy.includes('C')) return 'copied';
  if (xy.includes('A')) return 'added';
  if (xy.includes('D')) return 'deleted';
  if (xy.includes('T')) return 'type-changed';
  return 'modified';
}

/** What git itself says about `dir` (porcelain v1 -z, symbolic-ref, for-each-ref, rev-list). */
export function cliTruth(dir: string): CliTruth {
  const top = gitTry(dir, ['rev-parse', '--show-toplevel']);
  const empty: CliTruth = {
    isRepo: false, branch: '', detached: false, clean: true, changed: 0, staged: 0, unstaged: 0,
    untracked: 0, conflicted: 0, sync: 'none', mainBranch: null, files: [],
  };
  if (top === null) return empty;

  const raw = git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
  const tokens = raw.split('\0');
  const files: ExpectedFile[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    if (t.length < 4) continue;
    const xy = t.slice(0, 2);
    const p = t.slice(3);
    if (xy[0] === 'R' || xy[0] === 'C') i++; // next token = original path
    if (xy === '??') {
      files.push({ path: p, kind: 'untracked', staged: false, unstaged: false });
      continue;
    }
    if (xy === '!!') continue;
    const kind = kindOf(xy);
    const unmerged = kind === 'unmerged';
    files.push({
      path: p,
      kind,
      staged: !unmerged && xy[0] !== ' ',
      unstaged: !unmerged && xy[1] !== ' ',
    });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const tracked = files.filter((f) => f.kind !== 'untracked');

  const sym = gitTry(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const branch = sym === null ? '' : sym.trim();
  const detached = sym === null;

  let sync: CliTruth['sync'] = 'none';
  let ahead: number | undefined;
  let behind: number | undefined;
  if (!detached) {
    const upstream = git(dir, ['for-each-ref', '--format=%(upstream)', `refs/heads/${branch}`]).trim();
    if (upstream) {
      if (gitTry(dir, ['rev-parse', '--verify', '--quiet', upstream]) === null) {
        sync = 'gone';
      } else {
        sync = 'tracking';
        const [a, b] = git(dir, ['rev-list', '--left-right', '--count', `HEAD...${upstream}`]).trim().split(/\s+/);
        ahead = Number(a);
        behind = Number(b);
      }
    }
  }

  let mainBranch: string | null = null;
  const originHead = gitTry(dir, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (originHead !== null && originHead.trim()) mainBranch = originHead.trim().replace(/^origin\//, '');
  else if (gitTry(dir, ['rev-parse', '--verify', '--quiet', 'refs/heads/main']) !== null) mainBranch = 'main';
  else if (gitTry(dir, ['rev-parse', '--verify', '--quiet', 'refs/heads/master']) !== null) mainBranch = 'master';

  return {
    isRepo: true,
    branch,
    detached,
    clean: files.length === 0,
    changed: tracked.length,
    staged: tracked.filter((f) => f.staged).length,
    unstaged: tracked.filter((f) => f.unstaged).length,
    untracked: files.length - tracked.length,
    conflicted: tracked.filter((f) => f.kind === 'unmerged').length,
    sync,
    ahead,
    behind,
    mainBranch,
    files,
  };
}

// ---------------------------------------------------------------------------
// Read-only proof
// ---------------------------------------------------------------------------

/** relpath -> "type:size:mtimeMs" for every entry under `<repo>/.git` (recursive, lstat). */
export function snapshotGitDir(repo: string): Record<string, string> {
  const root = path.join(repo, '.git');
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = lstatSync(full);
      const rel = path.relative(root, full);
      if (st.isDirectory()) {
        out[rel] = `d:${st.mtimeMs}`;
        walk(full);
      } else {
        out[rel] = `${st.isSymbolicLink() ? 'l' : 'f'}:${st.size}:${st.mtimeMs}`;
      }
    }
  };
  walk(root);
  return out;
}

/** Assert `.git` is byte-for-byte untouched (same entries, sizes, mtimes) and has no lock / FETCH_HEAD. */
export function expectGitDirUntouched(repo: string, before: Record<string, string>, what: string): void {
  const after = snapshotGitDir(repo);
  expect(existsSync(path.join(repo, '.git', 'index.lock')), `${what}: no index.lock`).toBe(false);
  expect(existsSync(path.join(repo, '.git', 'FETCH_HEAD')), `${what}: no FETCH_HEAD (never fetched)`).toBe(false);
  expect(after, `${what}: .git must be unchanged (entries, sizes, mtimes)`).toEqual(before);
}

// ---------------------------------------------------------------------------
// TERMHUB_GIT_PATH wrappers
// ---------------------------------------------------------------------------

/**
 * Executable wrapper used as TERMHUB_GIT_PATH: appends its argv (one line per
 * invocation) to `logFile`, sleeps `statusDelaySec` when the subcommand is
 * `status`, then execs the real git with the same argv and environment.
 */
export function writeGitWrapper(file: string, logFile: string, statusDelaySec = 0): string {
  const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;
  const script = [
    '#!/bin/bash',
    `printf '%s\\n' "$*" >> ${q(logFile)}`,
    `if [ ${statusDelaySec} -gt 0 ]; then for a in "$@"; do if [ "$a" = status ]; then sleep ${statusDelaySec}; fi; done; fi`,
    `exec ${q(REAL_GIT)} "$@"`,
    '',
  ].join('\n');
  writeFileSync(file, script);
  chmodSync(file, 0o755);
  return file;
}

// ---------------------------------------------------------------------------
// Locators + UI assertions
// ---------------------------------------------------------------------------

export const statusBarGit = (page: Page): Locator => page.getByTestId('statusbar-git');
export const gitPanel = (page: Page): Locator => page.getByTestId('git-panel');

/** Wait until `loc` (status bar segment or Git panel) shows the CLI truth of its directory. */
export async function expectGitMatches(loc: Locator, truth: CliTruth, what: string, timeout = 15_000): Promise<void> {
  if (!truth.isRepo) {
    await expect(loc, `${what}: not a repository`).toHaveAttribute('data-git-state', 'not-repository', { timeout });
    return;
  }
  await expect(loc, `${what}: repository`).toHaveAttribute('data-git-state', 'repository', { timeout });
  const expected: Record<string, string> = {
    'data-branch': truth.branch,
    'data-detached': String(truth.detached),
    'data-clean': String(truth.clean),
    'data-changed': String(truth.changed),
    'data-untracked': String(truth.untracked),
    'data-sync': truth.sync,
  };
  if (truth.sync === 'tracking') {
    expected['data-ahead'] = String(truth.ahead);
    expected['data-behind'] = String(truth.behind);
  }
  const names = Object.keys(expected);
  await expect
    .poll(
      async () => {
        const got: Record<string, string | null> = {};
        for (const n of names) got[n] = await loc.getAttribute(n);
        return got;
      },
      { message: `${what}: attributes == git CLI truth`, timeout },
    )
    .toEqual(expected);
  if (truth.sync !== 'tracking') {
    expect(await loc.getAttribute('data-ahead'), `${what}: no ahead without tracking`).toBeNull();
    expect(await loc.getAttribute('data-behind'), `${what}: no behind without tracking`).toBeNull();
  }
}

/** Files rendered in the Git panel (`git-file` rows), sorted by path. */
export async function panelFiles(page: Page): Promise<ExpectedFile[]> {
  const rows = await gitPanel(page)
    .getByTestId('git-file')
    .evaluateAll((els) =>
      els.map((e) => {
        const el = e as unknown as { getAttribute(n: string): string | null };
        return {
          path: el.getAttribute('data-path') ?? '',
          kind: el.getAttribute('data-kind') ?? '',
          staged: el.getAttribute('data-staged') === 'true',
          unstaged: el.getAttribute('data-unstaged') === 'true',
        };
      }),
    );
  return rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Panel attributes + file list + clean marker + main branch == CLI truth. */
export async function expectPanelMatches(page: Page, truth: CliTruth, what: string): Promise<void> {
  const panel = gitPanel(page);
  await expectGitMatches(panel, truth, `${what} (panel)`);
  if (!truth.isRepo) return;
  await expect.poll(() => panelFiles(page), { message: `${what}: panel files == git status`, timeout: 15_000 }).toEqual(truth.files);
  if (truth.clean) await expect(panel.getByTestId('git-clean')).toBeVisible();
  else await expect(panel.getByTestId('git-clean')).toHaveCount(0);
  await expect(panel.getByTestId('git-main-branch')).toContainText(truth.mainBranch ?? 'not detected');
}

/** Click the panel's Refresh (forced re-read) and wait for a NEWER checkedAt. */
export async function refreshPanel(page: Page): Promise<void> {
  const checked = gitPanel(page).getByTestId('git-checked-at');
  const before = (await checked.count()) > 0 ? Number(await checked.getAttribute('data-checked-at')) : 0;
  await gitPanel(page).getByTestId('git-refresh-btn').click();
  await expect
    .poll(async () => Number((await checked.count()) > 0 ? await checked.getAttribute('data-checked-at') : 0), {
      message: 'Git panel should show a newer checkedAt after Refresh',
      timeout: 15_000,
    })
    .toBeGreaterThan(before);
  await expect(gitPanel(page)).toHaveAttribute('data-loading', 'false');
}

/**
 * Emulates the window losing then regaining focus as the renderer sees it.
 * (In Playwright's Electron, document.hasFocus() is always true and
 * BrowserWindow.blur()/focus() do not reach the page, so the renderer's own
 * signals are emulated: hasFocus() -> false + 'blur', then restored + 'focus'.)
 */
export async function emulateBlur(page: Page): Promise<void> {
  await page.evaluate(() => {
    const d = document as unknown as { hasFocus: () => boolean };
    d.hasFocus = () => false;
    window.dispatchEvent(new Event('blur'));
  });
}

export async function emulateFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const d = document as unknown as { hasFocus?: unknown };
    delete d.hasFocus; // back to Document.prototype.hasFocus
    window.dispatchEvent(new Event('focus'));
  });
}
