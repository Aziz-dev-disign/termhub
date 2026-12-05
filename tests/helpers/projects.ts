/**
 * Phase 2 (Project Manager) E2E helpers: temp project folders, the folder
 * picker stub, typed wrappers around `window.termhub.projects/workspace`, and
 * direct SQLite access to `<userData>/termhub.db` while the app is CLOSED.
 */
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CreateProjectRequest,
  DeleteProjectRequest,
  DeleteProjectResult,
  PickDirectoryResult,
  Project,
  ProjectSession,
  RelocateProjectRequest,
  SessionStatus,
  UpdateProjectRequest,
  WorkspaceSnapshot,
} from '../../packages/shared/src/ipc';
import type { IpcResult } from '../../packages/shared/src/result';
import { DB_FILE_NAME, closeApp, type LaunchedApp } from './app';

export type { Project, ProjectSession };

// ---------------------------------------------------------------------------
// Temp folders
// ---------------------------------------------------------------------------

/**
 * Temp root for project folders. Returned in two spellings: `canonical`
 * (realpath, e.g. /private/var/folders/...) and `raw` (as os.tmpdir() reports
 * it, e.g. /var/folders/..., through the /var -> /private/var symlink), so
 * tests can feed non-canonical paths and observe canonicalization.
 */
export interface TmpRoot {
  raw: string;
  canonical: string;
}

export function makeTmpRoot(prefix: string): TmpRoot {
  const raw = mkdtempSync(path.join(os.tmpdir(), prefix));
  return { raw, canonical: realpathSync.native(raw) };
}

/** Create `<root>/<rel>` with a marker file inside; returns the canonical path. */
export function makeFolder(root: TmpRoot, rel: string, marker = `marker for ${rel}\n`): string {
  const dir = path.join(root.canonical, rel);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'README.txt'), marker);
  return realpathSync.native(dir);
}

/** Same folder as seen through the raw (symlinked) temp dir spelling. */
export function rawSpelling(root: TmpRoot, canonicalPath: string): string {
  const rel = path.relative(root.canonical, canonicalPath);
  return path.join(root.raw, rel);
}

/** True when the volume holding `dir` resolves paths case-insensitively (default APFS). */
export function isCaseInsensitiveFs(dir: string): boolean {
  const flipped = path.join(path.dirname(dir), swapCase(path.basename(dir)));
  return flipped !== dir && existsSync(flipped);
}

export function swapCase(s: string): string {
  return [...s].map((c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
}

// ---------------------------------------------------------------------------
// Native folder picker stub (the only stub allowed in Phase 2 tests)
// ---------------------------------------------------------------------------

/** Next showOpenDialog calls resolve to `folder` (as if the user picked it). */
export async function stubPicker(app: ElectronApplication, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [p] })) as typeof dialog.showOpenDialog;
  }, folder);
}

/** Next showOpenDialog calls resolve as canceled. */
export async function stubPickerCanceled(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
  });
}

// ---------------------------------------------------------------------------
// Renderer API wrappers (go through the real preload + IPC + Main)
// ---------------------------------------------------------------------------

type Ns = 'projects' | 'workspace';

async function call<T>(page: Page, ns: Ns, method: string, arg?: unknown): Promise<IpcResult<T>> {
  return (await page.evaluate(
    ([n, m, a]) => {
      const api = (globalThis as unknown as { termhub: Record<string, Record<string, (x?: unknown) => unknown>> })
        .termhub;
      const fn = api[n as string]?.[m as string];
      if (typeof fn !== 'function') return { ok: false, error: { code: 'NO_SUCH_METHOD', message: `${n}.${m}` } };
      return fn(a);
    },
    [ns, method, arg] as const,
  )) as IpcResult<T>;
}

export const projectsApi = {
  list: (page: Page) => call<Project[]>(page, 'projects', 'list'),
  pickDirectory: (page: Page) => call<PickDirectoryResult>(page, 'projects', 'pickDirectory'),
  create: (page: Page, req: CreateProjectRequest | Record<string, unknown>) =>
    call<Project>(page, 'projects', 'create', req),
  update: (page: Page, req: UpdateProjectRequest) => call<Project>(page, 'projects', 'update', req),
  relocate: (page: Page, req: RelocateProjectRequest) => call<Project>(page, 'projects', 'relocate', req),
  delete: (page: Page, req: DeleteProjectRequest) => call<DeleteProjectResult>(page, 'projects', 'delete', req),
  listSessions: (page: Page, projectId: string) =>
    call<ProjectSession[]>(page, 'projects', 'listSessions', { projectId }),
};

export const workspaceApi = {
  get: (page: Page) => call<WorkspaceSnapshot>(page, 'workspace', 'get'),
  selectProject: (page: Page, projectId: string | null) =>
    call<WorkspaceSnapshot>(page, 'workspace', 'selectProject', { projectId }),
};

/** Unwrap an ok result or fail the test with the error payload. */
export function unwrap<T>(res: IpcResult<T>, what: string): T {
  if (!res.ok) throw new Error(`${what} failed: ${JSON.stringify(res.error)}`);
  return res.data;
}

export function expectErrorCode(res: IpcResult<unknown>, code: string, what: string): void {
  expect(res.ok, `${what}: expected ${code}, got ${JSON.stringify(res)}`).toBe(false);
  if (!res.ok) expect(res.error.code, `${what}: ${res.error.message}`).toBe(code);
}

export async function listProjects(page: Page): Promise<Project[]> {
  return unwrap(await projectsApi.list(page), 'projects.list');
}

export async function createProjectApi(page: Page, req: CreateProjectRequest): Promise<Project> {
  return unwrap(await projectsApi.create(page, req), `projects.create(${req.path})`);
}

export async function findProjectByPath(page: Page, canonicalPath: string): Promise<Project> {
  const p = (await listProjects(page)).find((x) => x.path === canonicalPath);
  if (!p) throw new Error(`No project with path ${canonicalPath}`);
  return p;
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

export function projectItem(page: Page, id: string): Locator {
  // Favorites may be rendered in their own section: scope to the first match.
  return page.locator(`[data-testid="project-item"][data-project-id="${id}"]`).first();
}

/** Unique project ids in DOM order (favorites section + main list, deduplicated). */
export async function domProjectOrder(page: Page): Promise<string[]> {
  const ids = await page
    .getByTestId('project-item')
    .evaluateAll((els) => els.map((e) => (e as unknown as { getAttribute(n: string): string | null }).getAttribute('data-project-id') ?? ''));
  return [...new Set(ids)];
}

/** Open the context menu of a project item and click one of its entries. */
export async function projectMenu(
  page: Page,
  id: string,
  entry: 'project-menu-edit' | 'project-menu-favorite' | 'project-menu-locate' | 'project-menu-remove',
): Promise<void> {
  const item = projectItem(page, id);
  await item.hover();
  await item.getByTestId('project-menu-btn').click();
  await page.getByTestId(entry).click();
}

export interface UiProjectOptions {
  /** Expected prefill = folder basename; overridden by `name` when given. */
  name?: string;
  color?: string;
  icon?: string;
  /** How the flow is started. */
  trigger?: 'button' | 'shortcut';
}

/** Open the new-project flow and wait for the dialog prefilled with the folder name. */
export async function openNewProjectDialog(
  page: Page,
  app: ElectronApplication,
  pickedPath: string,
  trigger: 'button' | 'shortcut' = 'button',
): Promise<Locator> {
  await stubPicker(app, pickedPath);
  if (trigger === 'button') await page.getByTestId('new-project-btn').click();
  else await page.keyboard.press('Meta+Shift+N');
  const dialog = page.getByTestId('project-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('project-name-input')).toHaveValue(path.basename(pickedPath));
  return dialog;
}

/** Fill name/color/icon in the open project dialog and submit it. */
export async function fillAndSubmitProjectDialog(page: Page, opts: UiProjectOptions): Promise<void> {
  if (opts.name !== undefined) await page.getByTestId('project-name-input').fill(opts.name);
  if (opts.color) {
    const c = page.locator(`[data-testid="project-color-option"][data-color="${opts.color}"]`);
    await c.click();
  }
  if (opts.icon) {
    const i = page.locator(`[data-testid="project-icon-option"][data-icon="${opts.icon}"]`);
    await i.click();
  }
  await page.getByTestId('project-dialog-submit').click();
}

/**
 * Full UI creation flow (stubbed picker -> prefilled dialog -> color/icon ->
 * submit). Returns the created project as reported by projects.list().
 */
export async function createProjectViaUi(
  page: Page,
  app: ElectronApplication,
  pickedPath: string,
  opts: UiProjectOptions = {},
): Promise<Project> {
  const before = new Set((await listProjects(page)).map((p) => p.id));
  await openNewProjectDialog(page, app, pickedPath, opts.trigger);
  await fillAndSubmitProjectDialog(page, opts);
  await expect(page.getByTestId('project-dialog')).toBeHidden();
  let created: Project | undefined;
  await expect
    .poll(async () => {
      created = (await listProjects(page)).find((p) => !before.has(p.id));
      return created?.id;
    }, { message: `project for ${pickedPath} should be created` })
    .toBeTruthy();
  const p = created as Project;
  await expect(projectItem(page, p.id)).toBeVisible();
  return p;
}

// ---------------------------------------------------------------------------
// App lifecycle + database (app CLOSED)
// ---------------------------------------------------------------------------

/** Full quit, and wait until the main process is really gone (WAL closed). */
export async function quitAndWait(launched: LaunchedApp | undefined): Promise<void> {
  if (!launched) return;
  const proc = launched.app.process();
  await closeApp(launched);
  await expect
    .poll(() => proc.exitCode !== null || proc.signalCode !== null, { message: 'main process should exit' })
    .toBe(true);
}

export function dbFileOf(userDataDir: string): string {
  return path.join(userDataDir, DB_FILE_NAME);
}

export interface SeedSession {
  projectId: string;
  status: SessionStatus;
  name?: string;
  workingDirectory: string;
}

/**
 * Insert `sessions` metadata rows (app must be CLOSED). Uses valid CHECK
 * values and unique `tmux_session_name`s that do not exist on any socket.
 * Returns the inserted ids.
 */
export function seedSessions(userDataDir: string, rows: SeedSession[]): string[] {
  const db = new Database(dbFileOf(userDataDir), { fileMustExist: true });
  try {
    db.pragma('foreign_keys = ON');
    const stmt = db.prepare(
      `INSERT INTO sessions (id, project_id, name, agent_type, working_directory, tmux_session_name, status,
         startup_config, created_at, updated_at, last_active_at)
       VALUES (?, ?, ?, 'shell', ?, ?, ?, NULL, ?, ?, NULL)`,
    );
    const ids: string[] = [];
    let t = Date.now() - 60_000;
    db.transaction(() => {
      for (const r of rows) {
        const id = randomUUID();
        t += 1000;
        stmt.run(
          id,
          r.projectId,
          r.name ?? `seeded ${r.status}`,
          r.workingDirectory,
          `termhub_e2eseed_${id.replace(/-/g, '').slice(0, 20)}`,
          r.status,
          t,
          t,
        );
        ids.push(id);
      }
    })();
    return ids;
  } finally {
    db.close();
  }
}

export function readRows<T>(userDataDir: string, sql: string, ...params: unknown[]): T[] {
  const db = new Database(dbFileOf(userDataDir), { readonly: true, fileMustExist: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}
