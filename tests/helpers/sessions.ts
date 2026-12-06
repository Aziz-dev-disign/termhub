/**
 * Phase 4 (Session Manager) E2E helpers: typed wrappers around
 * `window.termhub.sessions/terminal/workspace`, sidebar locators and the UI
 * session-creation flow (`new-session-dialog`). Sessions always belong to a
 * project, so `createSessionViaUi` first makes sure one is selected.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type {
  AgentLaunch,
  AgentType,
  Project,
  SessionsListing,
  SessionStatus,
  TermHubSession,
  WorkspaceSnapshot,
} from '../../packages/shared/src/ipc';
import type { IpcResult } from '../../packages/shared/src/result';
import type { LaunchedApp } from './app';
import { createProjectViaUi, dbFileOf, listProjects, projectItem, stubPicker, unwrap, workspaceApi } from './projects';
import type { TmuxHelper } from './tmux';

export type { TermHubSession, SessionsListing };

// ---------------------------------------------------------------------------
// Renderer API (real preload + IPC + Main)
// ---------------------------------------------------------------------------

/** Call `window.termhub.<ns>.<method>(arg)` in the renderer. */
export async function callApi<T = unknown>(page: Page, ns: string, method: string, arg?: unknown): Promise<IpcResult<T>> {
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

export const sessionsApi = {
  list: (page: Page) => callApi<SessionsListing>(page, 'sessions', 'list'),
  create: (page: Page, req: Record<string, unknown>) => callApi<TermHubSession>(page, 'sessions', 'create', req),
  rename: (page: Page, req: Record<string, unknown>) => callApi<TermHubSession>(page, 'sessions', 'rename', req),
  stop: (page: Page, req: Record<string, unknown>) => callApi<TermHubSession>(page, 'sessions', 'stop', req),
  restart: (page: Page, req: Record<string, unknown>) => callApi<TermHubSession>(page, 'sessions', 'restart', req),
  delete: (page: Page, req: Record<string, unknown>) => callApi<void>(page, 'sessions', 'delete', req),
  adopt: (page: Page, req: Record<string, unknown>) => callApi<TermHubSession>(page, 'sessions', 'adopt', req),
  selectSession: (page: Page, sessionId: string | null | unknown) =>
    callApi<WorkspaceSnapshot>(page, 'workspace', 'selectSession', { sessionId }),
};

export async function listing(page: Page): Promise<SessionsListing> {
  return unwrap(await sessionsApi.list(page), 'sessions.list');
}

export async function getSession(page: Page, id: string): Promise<TermHubSession> {
  const s = (await listing(page)).sessions.find((x) => x.id === id);
  if (!s) throw new Error(`No TermHub session ${id}`);
  return s;
}

/** Reconciled status as reported by Main (sessions.list reconciles first). */
export async function apiStatus(page: Page, id: string): Promise<SessionStatus | 'absent'> {
  const s = (await listing(page)).sessions.find((x) => x.id === id);
  return s?.status ?? 'absent';
}

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------

export function sessionItemById(page: Page, id: string): Locator {
  return page.locator(`[data-testid="session-item"][data-session-id="${id}"]`);
}

export function sessionItemByTmux(page: Page, tmuxName: string): Locator {
  return page.locator(`[data-testid="session-item"][data-tmux-name="${tmuxName}"]`);
}

export function unlinkedItem(page: Page, tmuxName: string): Locator {
  return page.locator(`[data-testid="unlinked-session-item"][data-tmux-name="${tmuxName}"]`);
}

export function activeSessionItem(page: Page): Locator {
  return page.locator('[data-testid="session-item"][aria-current="true"]');
}

/** Tmux names of the sidebar session items, in DOM order. */
export async function sidebarTmuxOrder(page: Page): Promise<string[]> {
  return page
    .getByTestId('session-item')
    .evaluateAll((els) =>
      els.map((e) => (e as unknown as { getAttribute(n: string): string | null }).getAttribute('data-tmux-name') ?? ''),
    );
}

export type SessionAction =
  | 'session-action-rename'
  | 'session-action-stop'
  | 'session-action-restart'
  | 'session-action-delete';

/** Open the session context menu ("⋯" trigger, or right click) and click an entry. */
export async function sessionMenu(
  page: Page,
  id: string,
  action: SessionAction,
  via: 'trigger' | 'context' = 'trigger',
): Promise<void> {
  const item = sessionItemById(page, id);
  await expect(item).toBeVisible();
  if (via === 'context') {
    await item.click({ button: 'right' });
  } else {
    await item.hover();
    await item.getByTestId('session-menu-trigger').click();
  }
  await page.getByTestId(action).click();
}

/** Ask the renderer to re-list sessions (Main reconciles on every list). */
export async function refreshSessions(page: Page): Promise<void> {
  await page.getByTestId('refresh-sessions-btn').click();
}

// ---------------------------------------------------------------------------
// Project + session creation through the UI
// ---------------------------------------------------------------------------

/** Folder used as the default project when a test does not care which one. */
export function defaultProjectDir(launched: LaunchedApp): string {
  const dir = path.join(launched.userDataDir, 'e2e-projects', 'e2e-project');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Make sure a project is selected in the sidebar and return it. Uses
 * `projectId` when given; otherwise the selected project, else the first
 * listed one, else creates one through the UI (stubbed folder picker).
 * Projects created through the API must already be in the renderer's store.
 */
export async function ensureProject(launched: LaunchedApp, projectId?: string): Promise<Project> {
  const { page, app } = launched;
  const projects = await listProjects(page);
  let target: Project | undefined;
  if (projectId) {
    target = projects.find((p) => p.id === projectId);
    if (!target) throw new Error(`No project ${projectId}`);
  } else {
    const ws = unwrap(await workspaceApi.get(page), 'workspace.get');
    target = projects.find((p) => p.id === ws.selectedProjectId) ?? projects[0];
  }
  if (!target) target = await createProjectViaUi(page, app, defaultProjectDir(launched));
  const item = projectItem(page, target.id);
  if ((await item.getAttribute('data-selected')) !== 'true') await item.click();
  await expect(item).toHaveAttribute('data-selected', 'true');
  return target;
}

export interface CreateSessionOptions {
  /** Project id; defaults to the selected/first/auto-created project. */
  project?: string;
  name?: string;
  /** Startup command (mode "command"); shell mode when omitted. Shell sessions only. */
  command?: string;
  /** Phase 5: agent picked in the dialog (default: the shell). */
  agent?: AgentType;
  /** Phase 5: launch mode radio for agents (default 'new'). */
  launch?: AgentLaunch['mode'];
  /** Phase 5: conversation id typed in `new-session-external-id` (launch 'resume'). */
  externalId?: string;
  /** Working directory picked with the (stubbed) native picker. */
  cwd?: string;
  /** How the dialog is opened. */
  trigger?: 'button' | 'shortcut';
  /** Wait until the new session is shown and attached (default true). */
  attach?: boolean;
}

export interface CreatedSession {
  id: string;
  tmuxName: string;
  session: TermHubSession;
  project: Project;
}

/** Open the new-session dialog for the selected project (button or Cmd+N). */
export async function openNewSessionDialog(page: Page, trigger: 'button' | 'shortcut' = 'button'): Promise<Locator> {
  if (trigger === 'button') await page.getByTestId('new-session-btn').click();
  else await page.keyboard.press('Meta+n');
  const dialog = page.getByTestId('new-session-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Create a TermHub session through `new-session-dialog` and return its
 * TermHub id and tmux name (read from the `session-item` data attributes and
 * cross-checked with sessions.list and the tmux CLI).
 */
export async function createSessionViaUi(
  launched: LaunchedApp,
  tmux: TmuxHelper,
  opts: CreateSessionOptions = {},
): Promise<CreatedSession> {
  const { page, app } = launched;
  const project = await ensureProject(launched, opts.project);
  const before = new Set((await listing(page)).sessions.map((s) => s.id));

  await openNewSessionDialog(page, opts.trigger);
  await expect(page.getByTestId('new-session-project')).toHaveValue(project.id);
  await expect(page.getByTestId('new-session-agent-shell')).toBeEnabled();
  if (opts.name !== undefined) await page.getByTestId('new-session-name').fill(opts.name);
  if (opts.cwd !== undefined) {
    await stubPicker(app, opts.cwd);
    await page.getByTestId('new-session-cwd-browse').click();
    await expect(page.getByTestId('new-session-cwd')).toContainText(path.basename(opts.cwd));
  }
  if (opts.agent !== undefined && opts.agent !== 'shell') {
    const agentBtn = page.getByTestId(`new-session-agent-${opts.agent}`);
    await expect(agentBtn).toHaveAttribute('data-agent-status', 'available');
    await expect(agentBtn).toBeEnabled();
    await agentBtn.click();
    const mode = opts.launch ?? 'new';
    await page.getByTestId(`new-session-launch-${mode}`).click();
    if (mode === 'resume') await page.getByTestId('new-session-external-id').fill(opts.externalId ?? '');
  }
  if (opts.command !== undefined) {
    await page.getByTestId('new-session-mode-command').click();
    await page.getByTestId('new-session-command').fill(opts.command);
  }
  await page.getByTestId('new-session-submit').click();
  await expect(page.getByTestId('new-session-dialog')).toBeHidden({ timeout: 15_000 });

  let created: TermHubSession | undefined;
  await expect
    .poll(
      async () => {
        created = (await listing(page)).sessions.find((s) => !before.has(s.id));
        return created?.id;
      },
      { message: 'a new TermHub session should be listed', timeout: 15_000 },
    )
    .toBeTruthy();
  const session = created as TermHubSession;
  const item = sessionItemById(page, session.id);
  await expect(item).toBeVisible();
  const tmuxName = (await item.getAttribute('data-tmux-name')) ?? '';
  expect(tmuxName).toMatch(/^termhub_[A-Za-z0-9_-]{1,64}$/);
  expect(tmuxName).toBe(session.tmuxSessionName);
  expect(session.projectId).toBe(project.id);
  expect(await tmux.hasSession(tmuxName), `${tmuxName} should exist on the test socket`).toBe(true);

  if (opts.attach !== false) {
    await expect(item).toHaveAttribute('aria-current', 'true', { timeout: 15_000 });
    await expect
      .poll(() => tmux.clientCount(tmuxName), { message: `${tmuxName} should be attached`, timeout: 15_000 })
      .toBe(1);
  }
  return { id: session.id, tmuxName, session, project };
}

// ---------------------------------------------------------------------------
// Database (app CLOSED)
// ---------------------------------------------------------------------------

export interface SessionRow {
  id: string;
  project_id: string;
  name: string;
  working_directory: string;
  tmux_session_name: string;
  status: string;
  startup_config: string | null;
  last_active_at: number | null;
}

export interface SessionEventRow {
  id: string;
  session_id: string;
  event_type: string;
  payload: string | null;
  created_at: number;
}

/** Open `<userData>/termhub.db` READ-ONLY (app must be closed). */
export function readDb<T>(userDataDir: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbFileOf(userDataDir), { readonly: true, fileMustExist: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

export function dbSessions(userDataDir: string): SessionRow[] {
  return readDb(userDataDir, (db) => db.prepare('SELECT * FROM sessions ORDER BY created_at, id').all() as SessionRow[]);
}

export function dbEvents(userDataDir: string, sessionId?: string): SessionEventRow[] {
  return readDb(userDataDir, (db) =>
    sessionId
      ? (db
          .prepare('SELECT * FROM session_events WHERE session_id = ? ORDER BY created_at, rowid')
          .all(sessionId) as SessionEventRow[])
      : (db.prepare('SELECT * FROM session_events ORDER BY created_at, rowid').all() as SessionEventRow[]),
  );
}

/** Assert no session_events payload contains any of the given secrets (commands, markers, paths). */
export function expectEventsClean(userDataDir: string, secrets: string[]): SessionEventRow[] {
  const events = dbEvents(userDataDir);
  for (const e of events) {
    const payload = e.payload ?? '';
    for (const s of secrets) {
      expect(payload, `session_events ${e.event_type} payload must not contain "${s}"`).not.toContain(s);
    }
  }
  return events;
}

export interface AgentSessionRow {
  id: string;
  session_id: string;
  provider: string;
  external_session_id: string | null;
  metadata: string | null;
}

/** Phase 5: rows of `agent_sessions` (app CLOSED). */
export function dbAgentSessions(userDataDir: string): AgentSessionRow[] {
  return readDb(userDataDir, (db) => db.prepare('SELECT * FROM agent_sessions ORDER BY rowid').all() as AgentSessionRow[]);
}
