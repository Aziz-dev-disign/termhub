/**
 * Phase 2 acceptance tests (IMPLEMENTATION_PLAN.md §5, Project Manager):
 * creation, modification, deletion, invalid path, inaccessible folder,
 * project without / with several sessions, and the acceptance criterion
 * "a user can organize several projects and find their information again
 * after closing and reopening the app".
 *
 * Real, non-simulated: built Electron app, real SQLite file, real folders on
 * disk, real tmux on a unique test socket. The ONLY stub is the native macOS
 * folder picker (dialog.showOpenDialog in Main), which Playwright cannot
 * drive. Non-live session metadata rows are seeded with better-sqlite3 while
 * the app is closed; live sessions are real (created through the Phase 4 UI).
 * Every test uses its own Electron user-data dir (hence its own database).
 */
import { expect, test, type Page } from '@playwright/test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { PROJECT_COLORS, PROJECT_ICONS } from '../../packages/shared/src/ipc';
import { closeApp, launchApp, waitForReady, waitForShell, type LaunchedApp } from '../helpers/app';
import {
  createProjectApi,
  createProjectViaUi,
  domProjectOrder,
  expectErrorCode,
  fillAndSubmitProjectDialog,
  findProjectByPath,
  isCaseInsensitiveFs,
  listProjects,
  makeFolder,
  makeTmpRoot,
  openNewProjectDialog,
  projectItem,
  projectMenu,
  projectsApi,
  quitAndWait,
  rawSpelling,
  readRows,
  seedSessions,
  stubPicker,
  stubPickerCanceled,
  swapCase,
  unwrap,
  workspaceApi,
  type Project,
  type TmpRoot,
} from '../helpers/projects';
import { createSessionViaUi } from '../helpers/sessions';
import { TmuxHelper, uniqueSocketName } from '../helpers/tmux';

const tmux = new TmuxHelper(uniqueSocketName('termhub_e2e_p2'));
let root: TmpRoot;
let current: LaunchedApp | undefined;
/** Folders chmod'ed by tests, restored in afterEach/afterAll so cleanup works. */
const lockedDirs = new Set<string>();

test.beforeAll(async () => {
  root = makeTmpRoot('termhub-e2e-p2-');
  await tmux.killServer(); // paranoia: the socket is unique, should not exist
});

test.afterEach(async ({}, testInfo) => {
  if (current && testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('app-logs.txt', { body: current.logs.join(''), contentType: 'text/plain' });
    const projects = await projectsApi.list(current.page).catch((e) => String(e));
    await testInfo.attach('projects.json', { body: JSON.stringify(projects, null, 2), contentType: 'application/json' });
  }
  await closeApp(current);
  current = undefined;
  restorePermissions();
});

test.afterAll(async () => {
  restorePermissions();
  await tmux.killServer();
  if (root) rmSync(root.canonical, { recursive: true, force: true });
});

function restorePermissions(): void {
  for (const d of lockedDirs) {
    try {
      chmodSync(d, 0o755);
    } catch {
      // already gone
    }
  }
  lockedDirs.clear();
}

/** Fresh user-data dir per test (realpath'd). */
function newUserDataDir(label: string): string {
  const dir = path.join(root.canonical, 'userdata');
  mkdirSync(dir, { recursive: true });
  return realpathSync(mkdtempSync(path.join(dir, `${label}-`)));
}

async function launch(userDataDir: string): Promise<LaunchedApp> {
  current = await launchApp(tmux.socket, { userDataDir });
  await waitForReady(current.page);
  await expect(page().getByTestId('project-list')).toBeVisible();
  return current;
}

async function relaunch(userDataDir: string): Promise<LaunchedApp> {
  await quitAndWait(current);
  current = undefined;
  return launch(userDataDir);
}

function page(): Page {
  if (!current) throw new Error('app not launched');
  return current.page;
}

/** Reload the renderer so it re-fetches projects (availability is computed at list time). */
async function reloadRenderer(): Promise<void> {
  await page().reload();
  await page().waitForLoadState('domcontentloaded');
  await expect(page().getByTestId('project-list')).toBeVisible();
}

function snapshotDir(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    out[e.name] = e.isDirectory() ? '<dir>' : readFileSync(path.join(dir, e.name), 'utf8');
  }
  return out;
}

/** Click a project in the sidebar and wait for its view. */
async function selectProject(id: string): Promise<void> {
  await projectItem(page(), id).click();
  await expect(projectItem(page(), id)).toHaveAttribute('data-selected', 'true');
  await expect(page().getByTestId('project-view')).toHaveAttribute('data-project-id', id);
}

/** Click confirm if it is enabled; returns false if it is disabled (UI-level refusal). */
async function clickConfirmIfEnabled(): Promise<boolean> {
  const confirm = page().getByTestId('delete-project-confirm');
  await expect(confirm).toBeVisible();
  if (await confirm.isDisabled()) return false;
  await confirm.click();
  return true;
}

// ---------------------------------------------------------------------------
// 1. Creation
// ---------------------------------------------------------------------------

test('create projects via the UI (picker -> prefilled dialog -> color/icon); Cmd+Shift+N from the terminal', async () => {
  const userDataDir = newUserDataDir('create');
  const { app } = await launch(userDataDir);
  const p = page();

  // A terminal is attached and focused before using the shortcut. Phase 4:
  // a session always belongs to a project, so a host project comes first.
  const hostDir = makeFolder(root, 'create/host');
  const host = await createProjectApi(p, { path: hostDir });
  await reloadRenderer();
  const session = (await createSessionViaUi(current!, tmux, { project: host.id })).tmuxName;
  await waitForShell(tmux, session);

  // First project via Cmd+Shift+N while the terminal has focus: half-typed
  // command, shortcut, the dialog opens and nothing reaches the pane.
  await p.getByTestId('terminal-container').click();
  await p.keyboard.type('echo NP_A', { delay: 5 });
  await expect.poll(async () => tmux.capturePane(session)).toContain('echo NP_A');
  const gamma = makeFolder(root, 'create/gamma');
  await openNewProjectDialog(p, app, gamma, 'shortcut');
  await new Promise((r) => setTimeout(r, 300));
  // Finish the line from tmux: an injected "N"/"n" would print NP_ANB.
  await tmux.run(['send-keys', '-t', `=${session}:`, 'B', 'Enter']);
  await expect.poll(async () => tmux.capturePane(session)).toMatch(/^NP_AB\s*$/m);
  expect(await tmux.capturePane(session)).not.toMatch(/NP_A[Nn]/);
  await fillAndSubmitProjectDialog(p, { color: PROJECT_COLORS[3], icon: 'terminal' });
  await expect(p.getByTestId('project-dialog')).toBeHidden();
  const g = await findProjectByPath(p, gamma);
  expect(g).toMatchObject({ name: 'gamma', color: PROJECT_COLORS[3], icon: 'terminal' });
  await expect(projectItem(p, g.id)).toHaveAttribute('data-project-name', 'gamma');

  // Second project via the button. The picker returns the NON-canonical
  // spelling (/var/... through the symlink): Main must store the realpath.
  const alpha = makeFolder(root, 'create/Alpha-App');
  const first = await createProjectViaUi(p, app, rawSpelling(root, alpha), {
    color: PROJECT_COLORS[1],
    icon: 'rocket',
  });
  expect(first.path).toBe(alpha);
  expect(first.name).toBe('Alpha-App');
  expect(first.color).toBe(PROJECT_COLORS[1]);
  expect(first.icon).toBe('rocket');
  expect(first.isFavorite).toBe(false);
  expect(first.availability).toBe('available');
  expect(first.sessionCount).toBe(0);
  expect(first.liveSessionCount).toBe(0);
  const item1 = projectItem(p, first.id);
  await expect(item1).toHaveAttribute('data-project-name', 'Alpha-App');
  await expect(item1).toHaveAttribute('data-availability', 'available');
  await expect(item1).toHaveAttribute('data-favorite', 'false');
  // The new project is selected and its view shows the canonical path.
  await expect(item1).toHaveAttribute('data-selected', 'true');
  await expect(p.getByTestId('project-view')).toHaveAttribute('data-project-id', first.id);
  await expect(p.getByTestId('project-path')).toContainText(alpha);

  // Third project with a custom name; Cmd+Shift+N also works from the project view.
  const beta = makeFolder(root, 'create/beta-service');
  const third = await createProjectViaUi(p, app, beta, {
    name: 'Beta Service',
    color: PROJECT_COLORS[2],
    icon: 'server',
    trigger: 'shortcut',
  });
  expect(third.name).toBe('Beta Service');
  expect(third.path).toBe(beta);
  await expect(projectItem(p, third.id)).toHaveAttribute('data-project-name', 'Beta Service');

  const list = await listProjects(p);
  expect(list.map((x) => x.path)).toEqual([hostDir, gamma, alpha, beta]);
  // The sidebar shows them in list order.
  await expect.poll(() => domProjectOrder(p)).toEqual(list.map((x) => x.id));
  await expect(p.getByTestId('projects-error')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// 2. Canceled picker
// ---------------------------------------------------------------------------

test('canceled folder picker: no dialog, no project', async () => {
  const { app } = await launch(newUserDataDir('cancel'));
  const p = page();
  await stubPickerCanceled(app);
  expect(unwrap(await projectsApi.pickDirectory(p), 'pickDirectory')).toEqual({ canceled: true });

  await p.getByTestId('new-project-btn').click();
  await new Promise((r) => setTimeout(r, 800));
  await expect(p.getByTestId('project-dialog')).toHaveCount(0);
  await p.keyboard.press('Meta+Shift+N');
  await new Promise((r) => setTimeout(r, 800));
  await expect(p.getByTestId('project-dialog')).toHaveCount(0);
  expect(await listProjects(p)).toEqual([]);
  await expect(p.getByTestId('project-item')).toHaveCount(0);
  await expect(p.getByTestId('projects-error')).toHaveCount(0);

  // pickDirectory with a picked folder returns it (picker plumbing works).
  const dir = makeFolder(root, 'cancel/picked');
  await stubPicker(app, dir);
  const picked = unwrap(await projectsApi.pickDirectory(p), 'pickDirectory');
  expect(picked.canceled).toBe(false);
});

test('no project yet: the workspace offers "Add project folder…" (no disabled dead end)', async () => {
  const { app } = await launch(newUserDataDir('empty-cta'));
  const p = page();
  await expect(p.getByTestId('empty-new-session-btn')).toHaveCount(0);
  const cta = p.getByTestId('empty-add-project-btn');
  await expect(cta).toBeEnabled();
  const dir = makeFolder(root, 'empty-cta/first');
  await stubPicker(app, dir);
  await cta.click();
  await expect(p.getByTestId('project-dialog')).toBeVisible();
  await fillAndSubmitProjectDialog(p, {});
  await expect(p.getByTestId('project-item')).toHaveCount(1);
  // Once a project exists the primary action is "New session" again.
  await expect(p.getByTestId('empty-add-project-btn')).toHaveCount(0);
  await expect(p.getByTestId('empty-new-session-btn')).toBeEnabled();
});

// ---------------------------------------------------------------------------
// 3. Invalid paths
// ---------------------------------------------------------------------------

test('invalid paths are refused (relative, nonexistent, file, /, duplicates) and shown in the dialog', async () => {
  const { app } = await launch(newUserDataDir('invalid'));
  const p = page();

  expectErrorCode(await projectsApi.create(p, { path: 'relative/folder' }), 'VALIDATION_ERROR', 'relative path');
  expectErrorCode(await projectsApi.create(p, { path: '' }), 'VALIDATION_ERROR', 'empty path');
  expectErrorCode(
    await projectsApi.create(p, { path: path.join(root.canonical, 'invalid', 'does-not-exist') }),
    'PROJECT_PATH_INVALID',
    'nonexistent path',
  );
  const file = path.join(makeFolder(root, 'invalid/holder'), 'README.txt');
  expectErrorCode(await projectsApi.create(p, { path: file }), 'PROJECT_PATH_INVALID', 'file path');
  expectErrorCode(await projectsApi.create(p, { path: '/' }), 'PROJECT_PATH_INVALID', 'root /');
  expectErrorCode(
    await projectsApi.create(p, { path: makeFolder(root, 'invalid/colored'), color: '#123456' }),
    'VALIDATION_ERROR',
    'color outside the allowlist',
  );
  expectErrorCode(
    await projectsApi.create(p, { path: makeFolder(root, 'invalid/iconed'), icon: 'not-an-icon' }),
    'VALIDATION_ERROR',
    'icon outside the allowlist',
  );
  expect(await listProjects(p)).toEqual([]);

  // Duplicates: same folder, raw spelling, trailing slash, symlink, other case.
  const dir = makeFolder(root, 'invalid/DupFolder');
  const created = await createProjectApi(p, { path: dir });
  expect(created.path).toBe(dir);
  expectErrorCode(await projectsApi.create(p, { path: dir }), 'PROJECT_PATH_EXISTS', 'same path');
  expectErrorCode(await projectsApi.create(p, { path: rawSpelling(root, dir) }), 'PROJECT_PATH_EXISTS', 'via /var');
  expectErrorCode(await projectsApi.create(p, { path: `${dir}/` }), 'PROJECT_PATH_EXISTS', 'trailing slash');
  const link = path.join(root.canonical, 'invalid', 'dup-link');
  symlinkSync(dir, link);
  expectErrorCode(await projectsApi.create(p, { path: link }), 'PROJECT_PATH_EXISTS', 'via symlink');
  if (isCaseInsensitiveFs(dir)) {
    const other = path.join(path.dirname(dir), swapCase(path.basename(dir)));
    expectErrorCode(await projectsApi.create(p, { path: other }), 'PROJECT_PATH_EXISTS', `other case ${other}`);
  } else {
    test.info().annotations.push({ type: 'skip-part', description: 'tmp FS is case-sensitive: case check skipped' });
  }
  expect((await listProjects(p)).map((x) => x.path)).toEqual([dir]);

  // Same refusal through the UI: picking the symlink shows the error in the dialog.
  await reloadRenderer();
  await openNewProjectDialog(p, app, link);
  await p.getByTestId('project-dialog-submit').click();
  await expect(p.getByTestId('project-dialog-error')).toBeVisible();
  await expect(p.getByTestId('project-dialog-error')).not.toBeEmpty();
  await expect(p.getByTestId('project-dialog')).toBeVisible();
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('project-dialog')).toBeHidden();
  expect((await listProjects(p)).map((x) => x.path)).toEqual([dir]);
  await expect(p.getByTestId('project-item')).toHaveCount(1);
});

// ---------------------------------------------------------------------------
// 4. Edit + favorite
// ---------------------------------------------------------------------------

test('edit name/color/icon and toggle favorite; persisted and ordered favorites first', async () => {
  const userDataDir = newUserDataDir('edit');
  await launch(userDataDir);
  const p = page();
  const a = await createProjectApi(p, { path: makeFolder(root, 'edit/aaa'), color: PROJECT_COLORS[0], icon: 'folder' });
  const b = await createProjectApi(p, { path: makeFolder(root, 'edit/bbb') });
  const c = await createProjectApi(p, { path: makeFolder(root, 'edit/ccc') });
  await reloadRenderer();
  await expect.poll(() => domProjectOrder(p)).toEqual([a.id, b.id, c.id]);

  // Edit through the item menu: dialog prefilled with the current values.
  await projectMenu(p, a.id, 'project-menu-edit');
  await expect(p.getByTestId('project-dialog')).toBeVisible();
  await expect(p.getByTestId('project-name-input')).toHaveValue('aaa');
  await fillAndSubmitProjectDialog(p, { name: 'Renamed Alpha', color: PROJECT_COLORS[4], icon: 'database' });
  await expect(p.getByTestId('project-dialog')).toBeHidden();
  await expect(projectItem(p, a.id)).toHaveAttribute('data-project-name', 'Renamed Alpha');

  // Empty name is refused.
  await projectMenu(p, b.id, 'project-menu-edit');
  await p.getByTestId('project-name-input').fill('   ');
  const submit = p.getByTestId('project-dialog-submit');
  if (!(await submit.isDisabled())) {
    await submit.click();
    await expect(p.getByTestId('project-dialog-error')).toBeVisible();
  }
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('project-dialog')).toBeHidden();
  expectErrorCode(await projectsApi.update(p, { id: b.id, name: '   ' }), 'VALIDATION_ERROR', 'blank name');

  // Favorite c (last created) -> favorites section, data-favorite, first.
  await projectMenu(p, c.id, 'project-menu-favorite');
  await expect(projectItem(p, c.id)).toHaveAttribute('data-favorite', 'true');
  const favSection = p.getByTestId('project-favorites-section');
  await expect(favSection).toBeVisible();
  await expect(favSection.locator(`[data-testid="project-item"][data-project-id="${c.id}"]`)).toHaveCount(1);
  await expect(favSection.locator(`[data-testid="project-item"][data-project-id="${a.id}"]`)).toHaveCount(0);
  await expect.poll(() => domProjectOrder(p)).toEqual([c.id, a.id, b.id]);

  // Persisted: reload the renderer and re-read from Main.
  await reloadRenderer();
  const list = await listProjects(p);
  expect(list.map((x) => x.id)).toEqual([c.id, a.id, b.id]);
  const ra = list.find((x) => x.id === a.id) as Project;
  expect(ra).toMatchObject({ name: 'Renamed Alpha', color: PROJECT_COLORS[4], icon: 'database', isFavorite: false });
  expect(list.find((x) => x.id === c.id)?.isFavorite).toBe(true);
  await expect(projectItem(p, a.id)).toHaveAttribute('data-project-name', 'Renamed Alpha');
  await expect(projectItem(p, c.id)).toHaveAttribute('data-favorite', 'true');
  await expect.poll(() => domProjectOrder(p)).toEqual([c.id, a.id, b.id]);

  // Toggle back.
  await projectMenu(p, c.id, 'project-menu-favorite');
  await expect(projectItem(p, c.id)).toHaveAttribute('data-favorite', 'false');
  await expect.poll(() => domProjectOrder(p)).toEqual([a.id, b.id, c.id]);
  expect((await listProjects(p)).find((x) => x.id === c.id)?.isFavorite).toBe(false);

  // And survives a relaunch.
  await relaunch(userDataDir);
  const after = await listProjects(page());
  expect(after.find((x) => x.id === a.id)).toMatchObject({ name: 'Renamed Alpha', color: PROJECT_COLORS[4], icon: 'database' });
});

// ---------------------------------------------------------------------------
// 5. Search
// ---------------------------------------------------------------------------

test('search filters by name and by path, case-insensitively; Esc clears', async () => {
  await launch(newUserDataDir('search'));
  const p = page();
  const byName = await createProjectApi(p, { path: makeFolder(root, 'search/dir-one'), name: 'Zephyr Api' });
  const byPath = await createProjectApi(p, { path: makeFolder(root, 'search/quokka-folder'), name: 'Other' });
  const third = await createProjectApi(p, { path: makeFolder(root, 'search/plain'), name: 'Plain' });
  await reloadRenderer();
  await expect(p.getByTestId('project-item')).toHaveCount(3);
  const search = p.getByTestId('project-search');

  await search.fill('zEPHYR');
  await expect.poll(() => domProjectOrder(p)).toEqual([byName.id]);

  await search.fill('QUOKKA');
  await expect.poll(() => domProjectOrder(p)).toEqual([byPath.id]);

  await search.fill('no-such-project-xyz');
  await expect.poll(() => domProjectOrder(p)).toEqual([]);

  await search.fill('pLaIn');
  await expect.poll(() => domProjectOrder(p)).toEqual([third.id]);

  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect.poll(() => domProjectOrder(p)).toEqual([byName.id, byPath.id, third.id]);
});

// ---------------------------------------------------------------------------
// 6. Delete without sessions; 10. project without sessions
// ---------------------------------------------------------------------------

test('project without sessions: empty sessions view; delete keeps the folder on disk', async () => {
  const userDataDir = newUserDataDir('delete');
  await launch(userDataDir);
  const p = page();
  const dir = makeFolder(root, 'delete/keep-me', 'precious content\n');
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src', 'main.c'), 'int main(void) { return 0; }\n');
  const before = { top: snapshotDir(dir), src: snapshotDir(path.join(dir, 'src')) };
  const keep = await createProjectApi(p, { path: makeFolder(root, 'delete/other') });
  const proj = await createProjectApi(p, { path: dir });
  await reloadRenderer();

  // Project view: path, no sessions.
  await selectProject(proj.id);
  await expect(p.getByTestId('project-path')).toContainText(dir);
  await expect(p.getByTestId('project-sessions-empty')).toBeVisible();
  const sessions = p.getByTestId('project-sessions');
  if ((await sessions.count()) > 0) await expect(sessions).toHaveAttribute('data-count', '0');
  expect(unwrap(await projectsApi.listSessions(p, proj.id), 'listSessions')).toEqual([]);
  await expect(p.getByTestId('project-unavailable-banner')).toHaveCount(0);

  // Delete: confirmation dialog, no sessions checkbox.
  await projectMenu(p, proj.id, 'project-menu-remove');
  await expect(p.getByTestId('delete-project-dialog')).toBeVisible();
  await expect(p.getByTestId('delete-project-sessions-checkbox')).toHaveCount(0);
  expect(await clickConfirmIfEnabled()).toBe(true);
  await expect(p.getByTestId('delete-project-dialog')).toBeHidden();
  await expect(p.locator(`[data-testid="project-item"][data-project-id="${proj.id}"]`)).toHaveCount(0);
  await expect(projectItem(p, keep.id)).toBeVisible();
  await expect(p.locator(`[data-testid="project-view"][data-project-id="${proj.id}"]`)).toHaveCount(0);
  expect((await listProjects(p)).map((x) => x.id)).toEqual([keep.id]);

  // The folder and its files are intact.
  expect(existsSync(dir)).toBe(true);
  expect({ top: snapshotDir(dir), src: snapshotDir(path.join(dir, 'src')) }).toEqual(before);

  // The selection was cleared (FK ON DELETE SET NULL or app logic).
  const ws = unwrap(await workspaceApi.get(p), 'workspace.get');
  expect(ws.selectedProjectId).not.toBe(proj.id);

  // Deleting an unknown id -> PROJECT_NOT_FOUND. Re-adding the folder works.
  expectErrorCode(await projectsApi.delete(p, { id: proj.id, confirm: true }), 'PROJECT_NOT_FOUND', 'delete twice');
  const again = await createProjectApi(p, { path: dir });
  expect(again.id).not.toBe(proj.id);
  await quitAndWait(current);
  current = undefined;
  expect(existsSync(path.join(dir, 'src', 'main.c'))).toBe(true);
});

// ---------------------------------------------------------------------------
// 7. Unavailable folders
// ---------------------------------------------------------------------------

test('folder moved on disk -> missing + banner; Locate folder... makes it available again', async () => {
  const userDataDir = newUserDataDir('missing');
  const { app } = await launch(userDataDir);
  const p = page();
  const dir = makeFolder(root, 'missing/movable');
  const other = makeFolder(root, 'missing/other');
  const proj = await createProjectApi(p, { path: dir, color: PROJECT_COLORS[5], icon: 'globe' });
  const otherProj = await createProjectApi(p, { path: other });
  await reloadRenderer();
  await expect(projectItem(p, proj.id)).toHaveAttribute('data-availability', 'available');

  // Move the folder away: refresh (renderer reload re-lists) -> missing.
  const moved = path.join(root.canonical, 'missing', 'moved-here');
  renameSync(dir, moved);
  await reloadRenderer();
  await expect(projectItem(p, proj.id)).toHaveAttribute('data-availability', 'missing');
  expect((await listProjects(p)).find((x) => x.id === proj.id)?.availability).toBe('missing');
  await selectProject(proj.id);
  await expect(p.getByTestId('project-unavailable-banner')).toBeVisible();
  await expect(p.getByTestId('project-path')).toContainText(dir);

  // Relocating onto another project's folder is refused.
  expectErrorCode(await projectsApi.relocate(p, { id: proj.id, path: other }), 'PROJECT_PATH_EXISTS', 'relocate dup');
  expectErrorCode(
    await projectsApi.relocate(p, { id: proj.id, path: path.join(root.canonical, 'missing', 'nope') }),
    'PROJECT_PATH_INVALID',
    'relocate nonexistent',
  );

  // Locate folder... (stubbed picker -> new location, raw spelling).
  await stubPicker(app, rawSpelling(root, moved));
  await p.getByTestId('project-locate-btn').click();
  await expect(projectItem(p, proj.id)).toHaveAttribute('data-availability', 'available');
  await expect(p.getByTestId('project-unavailable-banner')).toHaveCount(0);
  await expect(p.getByTestId('project-path')).toContainText(moved);
  const relocated = (await listProjects(p)).find((x) => x.id === proj.id) as Project;
  expect(relocated).toMatchObject({ path: moved, availability: 'available', color: PROJECT_COLORS[5], icon: 'globe' });

  // Deleted folder -> missing after a relaunch; menu "Locate" also works.
  rmSync(other, { recursive: true, force: true });
  await relaunch(userDataDir);
  const p2 = page();
  await expect(projectItem(p2, otherProj.id)).toHaveAttribute('data-availability', 'missing');
  const recreated = makeFolder(root, 'missing/recreated');
  await stubPicker(current!.app, recreated);
  await projectMenu(p2, otherProj.id, 'project-menu-locate');
  await expect(projectItem(p2, otherProj.id)).toHaveAttribute('data-availability', 'available');
  expect((await listProjects(p2)).find((x) => x.id === otherProj.id)?.path).toBe(recreated);
  // The relocated path persisted.
  expect((await listProjects(p2)).find((x) => x.id === proj.id)?.path).toBe(moved);
});

test('inaccessible folder (chmod 000, or replaced by a file) -> inaccessible', async () => {
  const userDataDir = newUserDataDir('inaccessible');
  await launch(userDataDir);
  const p = page();
  const locked = makeFolder(root, 'inaccessible/locked');
  const replaced = makeFolder(root, 'inaccessible/replaced');
  const lp = await createProjectApi(p, { path: locked });
  const rp = await createProjectApi(p, { path: replaced });

  lockedDirs.add(locked);
  chmodSync(locked, 0o000);
  rmSync(replaced, { recursive: true, force: true });
  writeFileSync(replaced, 'now a file\n');

  await reloadRenderer();
  await expect(projectItem(p, lp.id)).toHaveAttribute('data-availability', 'inaccessible');
  await expect(projectItem(p, rp.id)).toHaveAttribute('data-availability', 'inaccessible');
  const list = await listProjects(p);
  expect(list.find((x) => x.id === lp.id)?.availability).toBe('inaccessible');
  expect(list.find((x) => x.id === rp.id)?.availability).toBe('inaccessible');
  await selectProject(lp.id);
  await expect(p.getByTestId('project-unavailable-banner')).toBeVisible();

  // Creating a project on an unreadable folder is refused.
  const locked2 = makeFolder(root, 'inaccessible/locked2');
  lockedDirs.add(locked2);
  chmodSync(locked2, 0o000);
  expectErrorCode(await projectsApi.create(p, { path: locked2 }), 'PROJECT_PATH_INVALID', 'chmod 000 folder');

  // Permissions restored -> available again on next list.
  restorePermissions();
  await reloadRenderer();
  await expect(projectItem(p, lp.id)).toHaveAttribute('data-availability', 'available');
  await expect(p.getByTestId('project-unavailable-banner')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// 8. Projects with sessions
// ---------------------------------------------------------------------------

test('projects with several sessions: counts, metadata-only delete needs confirmation, live sessions block delete', async () => {
  const userDataDir = newUserDataDir('sessions');
  await launch(userDataDir);
  let p = page();
  const deadDir = makeFolder(root, 'sessions/dead');
  const liveDir = makeFolder(root, 'sessions/live');
  const dead = await createProjectApi(p, { path: deadDir });
  const live = await createProjectApi(p, { path: liveDir });
  const empty = await createProjectApi(p, { path: makeFolder(root, 'sessions/empty') });
  // Phase 4: statuses are reconciled against tmux, so a seeded 'running' row
  // without a tmux session would (correctly) not count as live. The live
  // session is a real one, created through the UI; it survives the quit.
  await reloadRenderer();
  const devServer = await createSessionViaUi(current!, tmux, { project: live.id, name: 'dev server' });
  await quitAndWait(current);
  current = undefined;
  expect(await tmux.hasSession(devServer.tmuxName), 'live session survives the quit').toBe(true);

  seedSessions(userDataDir, [
    { projectId: dead.id, status: 'process_exited', workingDirectory: deadDir, name: 'old build' },
    { projectId: dead.id, status: 'error', workingDirectory: deadDir, name: 'crashed' },
    { projectId: dead.id, status: 'process_exited', workingDirectory: deadDir, name: 'old tests' },
    { projectId: live.id, status: 'process_exited', workingDirectory: liveDir, name: 'finished' },
  ]);

  await launch(userDataDir);
  p = page();
  const list = await listProjects(p);
  expect(list.find((x) => x.id === dead.id)).toMatchObject({ sessionCount: 3, liveSessionCount: 0 });
  expect(list.find((x) => x.id === live.id)).toMatchObject({ sessionCount: 2, liveSessionCount: 1 });
  expect(list.find((x) => x.id === empty.id)).toMatchObject({ sessionCount: 0, liveSessionCount: 0 });

  // Project views show the right counts.
  await selectProject(dead.id);
  await expect(p.getByTestId('project-sessions')).toHaveAttribute('data-count', '3');
  await expect(p.getByTestId('project-sessions-empty')).toHaveCount(0);
  const deadSessions = unwrap(await projectsApi.listSessions(p, dead.id), 'listSessions');
  expect(deadSessions.map((s) => s.name)).toEqual(['old build', 'crashed', 'old tests']);
  await selectProject(live.id);
  await expect(p.getByTestId('project-sessions')).toHaveAttribute('data-count', '2');
  await selectProject(empty.id);
  await expect(p.getByTestId('project-sessions-empty')).toBeVisible();

  // Non-live metadata only: refused without confirmation...
  expectErrorCode(await projectsApi.delete(p, { id: dead.id, confirm: true }), 'PROJECT_HAS_SESSIONS', 'delete w/o confirm');
  await projectMenu(p, dead.id, 'project-menu-remove');
  await expect(p.getByTestId('delete-project-dialog')).toBeVisible();
  // The checkbox may be shown up front or only after Main refuses the first
  // attempt with PROJECT_HAS_SESSIONS; either way confirming without it fails.
  const checkbox = p.getByTestId('delete-project-sessions-checkbox');
  if ((await checkbox.count()) === 0) {
    expect(await clickConfirmIfEnabled(), 'first confirm should be possible').toBe(true);
  } else if (await clickConfirmIfEnabled()) {
    // clicked while unchecked: must be refused
  }
  await expect(p.getByTestId('delete-project-error')).toHaveAttribute('data-error-code', 'PROJECT_HAS_SESSIONS');
  await expect(checkbox).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  // Still unchecked: confirming again must not delete anything.
  if (await clickConfirmIfEnabled()) {
    await expect(p.getByTestId('delete-project-error')).toHaveAttribute('data-error-code', 'PROJECT_HAS_SESSIONS');
  }
  await expect(p.getByTestId('delete-project-dialog')).toBeVisible();
  await expect(projectItem(p, dead.id)).toBeVisible();
  expect((await listProjects(p)).some((x) => x.id === dead.id)).toBe(true);
  // ...accepted with it; folder untouched.
  await checkbox.check();
  expect(await clickConfirmIfEnabled()).toBe(true);
  await expect(p.getByTestId('delete-project-dialog')).toBeHidden();
  await expect(p.locator(`[data-testid="project-item"][data-project-id="${dead.id}"]`)).toHaveCount(0);
  expect(existsSync(path.join(deadDir, 'README.txt'))).toBe(true);

  // Live session: always refused, even with the metadata confirmation.
  expectErrorCode(
    await projectsApi.delete(p, { id: live.id, confirm: true, confirmDeleteSessionMetadata: true }),
    'PROJECT_HAS_LIVE_SESSIONS',
    'delete live with confirm',
  );
  await projectMenu(p, live.id, 'project-menu-remove');
  await expect(p.getByTestId('delete-project-dialog')).toBeVisible();
  const liveError = p.getByTestId('delete-project-error');
  if (!(await liveError.isVisible())) {
    const cb = p.getByTestId('delete-project-sessions-checkbox');
    if ((await cb.count()) > 0 && (await cb.isEnabled())) await cb.check();
    await clickConfirmIfEnabled();
  }
  await expect(liveError).toHaveAttribute('data-error-code', 'PROJECT_HAS_LIVE_SESSIONS');
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('delete-project-dialog')).toBeHidden();
  await expect(projectItem(p, live.id)).toBeVisible();
  expect((await listProjects(p)).map((x) => x.id).sort()).toEqual([live.id, empty.id].sort());

  await quitAndWait(current);
  current = undefined;

  // On disk: dead project + its session rows gone; live project + rows intact.
  const projects = readRows<{ id: string }>(userDataDir, 'SELECT id FROM projects ORDER BY id');
  expect(projects.map((r) => r.id).sort()).toEqual([live.id, empty.id].sort());
  const rows = readRows<{ project_id: string; status: string }>(userDataDir, 'SELECT project_id, status FROM sessions');
  expect(rows.filter((r) => r.project_id === dead.id)).toEqual([]);
  // The real live session stays LIVE (Phase 6: it is the session shown in the
  // restored layout, so it is re-attached at launch -> 'running'; without a
  // client it would be 'detached'). The other one stays process_exited.
  const liveStatuses = rows.filter((r) => r.project_id === live.id).map((r) => r.status).sort();
  expect(liveStatuses).toHaveLength(2);
  expect(liveStatuses).toContain('process_exited');
  expect(['running', 'detached']).toContain(liveStatuses.find((x) => x !== 'process_exited'));
  expect(await tmux.hasSession(devServer.tmuxName), 'project delete attempts never touch tmux').toBe(true);
  expect(existsSync(deadDir) && existsSync(liveDir)).toBe(true);
});

// ---------------------------------------------------------------------------
// 9. Acceptance: persistence across restart
// ---------------------------------------------------------------------------

test('acceptance: several organized projects and the selection survive quit + relaunch', async () => {
  const userDataDir = newUserDataDir('persist');
  const { app } = await launch(userDataDir);
  let p = page();

  const web = await createProjectViaUi(p, app, makeFolder(root, 'persist/web-front'), {
    name: 'Web Front',
    color: PROJECT_COLORS[2],
    icon: 'globe',
  });
  const api = await createProjectViaUi(p, app, makeFolder(root, 'persist/api'), {
    color: PROJECT_COLORS[1],
    icon: 'server',
  });
  const mobile = await createProjectViaUi(p, app, makeFolder(root, 'persist/mobile'), {
    name: 'Mobile',
    color: PROJECT_COLORS[5],
    icon: 'smartphone',
  });
  const infra = await createProjectViaUi(p, app, makeFolder(root, 'persist/infra'), {
    color: PROJECT_COLORS[6],
    icon: PROJECT_ICONS[10],
  });
  await projectMenu(p, mobile.id, 'project-menu-favorite');
  await expect(projectItem(p, mobile.id)).toHaveAttribute('data-favorite', 'true');
  await projectMenu(p, infra.id, 'project-menu-favorite');
  await expect(projectItem(p, infra.id)).toHaveAttribute('data-favorite', 'true');
  await selectProject(api.id);
  expect(unwrap(await workspaceApi.get(p), 'workspace.get').selectedProjectId).toBe(api.id);

  const strip = (xs: Project[]) =>
    xs.map(({ id, name, path: pp, color, icon, isFavorite, sortOrder, createdAt, availability }) => ({
      id,
      name,
      path: pp,
      color,
      icon,
      isFavorite,
      sortOrder,
      createdAt,
      availability,
    }));
  const beforeList = await listProjects(p);
  const ids = beforeList.map((x) => x.id);
  // Favorites first, then creation order.
  expect(ids.slice(0, 2).sort()).toEqual([mobile.id, infra.id].sort());
  expect(ids.slice(2)).toEqual([web.id, api.id]);
  const beforeDom = await domProjectOrder(p);
  expect(beforeDom).toEqual(ids);

  await quitAndWait(current);
  current = undefined;
  await launch(userDataDir);
  p = page();

  const afterList = await listProjects(p);
  expect(strip(afterList)).toEqual(strip(beforeList));
  expect(afterList.find((x) => x.id === web.id)).toMatchObject({ name: 'Web Front', color: PROJECT_COLORS[2], icon: 'globe' });
  await expect.poll(() => domProjectOrder(p)).toEqual(beforeDom);
  for (const x of afterList) {
    const item = projectItem(p, x.id);
    await expect(item).toHaveAttribute('data-project-name', x.name);
    await expect(item).toHaveAttribute('data-favorite', String(x.isFavorite));
    await expect(item).toHaveAttribute('data-availability', 'available');
  }
  await expect(p.getByTestId('project-favorites-section').getByTestId('project-item')).toHaveCount(2);

  // Same project selected, its view shown.
  expect(unwrap(await workspaceApi.get(p), 'workspace.get').selectedProjectId).toBe(api.id);
  await expect(projectItem(p, api.id)).toHaveAttribute('data-selected', 'true');
  await expect(page().locator('[data-testid="project-item"][data-selected="true"]')).toHaveCount(1);
  await expect(p.getByTestId('project-view')).toHaveAttribute('data-project-id', api.id);
  await expect(p.getByTestId('project-path')).toContainText(api.path);

  // Selection via the API also persists, including clearing it.
  unwrap(await workspaceApi.selectProject(p, web.id), 'selectProject');
  expectErrorCode(
    await workspaceApi.selectProject(p, '00000000-0000-4000-8000-000000000000'),
    'PROJECT_NOT_FOUND',
    'select unknown project',
  );
  await relaunch(userDataDir);
  expect(unwrap(await workspaceApi.get(page()), 'workspace.get').selectedProjectId).toBe(web.id);
  await expect(projectItem(page(), web.id)).toHaveAttribute('data-selected', 'true');
});

// ---------------------------------------------------------------------------
// Renderer surface
// ---------------------------------------------------------------------------

test('renderer API surface: projects/workspace expose exactly the contract methods', async () => {
  await launch(newUserDataDir('surface'));
  const probe = await page().evaluate(() => {
    const api = (globalThis as unknown as { termhub?: Record<string, object> }).termhub;
    return {
      keys: api ? Object.keys(api).sort() : null,
      projects: api?.projects ? Object.keys(api.projects).sort() : null,
      workspace: api?.workspace ? Object.keys(api.workspace).sort() : null,
    };
  });
  // Phase 4 added the `sessions` namespace and workspace.selectSession, Phase 5 `agents`,
  // Phase 6 `edit`, `menu` and workspace.saveLayout, Phase 7 `git` (read-only status).
  expect(probe.keys).toEqual(['agents', 'appearance', 'changes', 'commands', 'edit', 'general', 'git', 'inspector', 'language', 'menu', 'projects', 'records', 'sessions', 'shellHistory', 'skills', 'system', 'terminal', 'terminalArt', 'uiAppearance', 'updates', 'workspace', 'workspacePreferences']);
  expect(probe.projects).toEqual(['create', 'delete', 'list', 'listSessions', 'pickDirectory', 'relocate', 'update']);
  expect(probe.workspace).toEqual(['get', 'saveLayout', 'selectProject', 'selectSession']);
  expectErrorCode(await projectsApi.update(page(), { id: 'not-a-uuid', name: 'x' }), 'VALIDATION_ERROR', 'bad id');
  expectErrorCode(
    await projectsApi.listSessions(page(), '00000000-0000-4000-8000-000000000000'),
    'PROJECT_NOT_FOUND',
    'listSessions unknown',
  );
});
