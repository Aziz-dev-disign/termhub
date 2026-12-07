/**
 * Phase 8 (automatic restoration) E2E helpers: recovery panel / database
 * notice locators, marker-file startup commands (proof that a command did or
 * did NOT run), raw SQLite corruption of `<userData>/termhub.db` while the app
 * is CLOSED, and small file / tmux probes.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dbFileOf } from './projects';
import type { TmuxHelper } from './tmux';

// ---------------------------------------------------------------------------
// Locators
// ---------------------------------------------------------------------------

export const recoveryPanel = (page: Page): Locator => page.getByTestId('recovery-panel');
export const recoveryBadge = (page: Page): Locator => page.getByTestId('recovery-badge');
export const recoveryItem = (page: Page, sessionId: string): Locator =>
  page.locator(`[data-testid="recovery-item"][data-session-id="${sessionId}"]`);
export const planItem = (page: Page, sessionId: string): Locator =>
  page.locator(`[data-testid="recovery-plan-item"][data-session-id="${sessionId}"]`);
export const resultItem = (page: Page, sessionId: string): Locator =>
  page.locator(`[data-testid="recovery-result-item"][data-session-id="${sessionId}"]`);

/** Session ids listed by the recovery panel, in DOM order. */
export async function recoveryIds(page: Page): Promise<string[]> {
  return page
    .getByTestId('recovery-item')
    .evaluateAll((els) =>
      els.map((e) => (e as unknown as { getAttribute(n: string): string | null }).getAttribute('data-session-id') ?? ''),
    );
}

/** The panel is open and lists exactly `ids` (any order); the badge agrees. */
export async function expectRecoveryPanel(page: Page, ids: string[]): Promise<void> {
  await expect(recoveryPanel(page)).toBeVisible({ timeout: 15_000 });
  await expect(recoveryPanel(page)).toHaveAttribute('data-count', String(ids.length));
  await expect.poll(async () => (await recoveryIds(page)).sort()).toEqual([...ids].sort());
  await expect(recoveryBadge(page)).toHaveAttribute('data-count', String(ids.length));
}

// ---------------------------------------------------------------------------
// Marker files
// ---------------------------------------------------------------------------

/**
 * Startup command appending one line to `file` each time it runs. `file` must
 * be shell-safe (temp paths here: letters, digits, '/', '-', '_', '.').
 */
export function markerCommand(file: string, tag: string): string {
  if (!/^[A-Za-z0-9/._-]+$/.test(file)) throw new Error(`marker path not shell-safe: ${file}`);
  return `echo ${tag}_RAN >> ${file}`;
}

export function lineCount(file: string): number {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
}

export function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

// ---------------------------------------------------------------------------
// Raw database access (app CLOSED)
// ---------------------------------------------------------------------------

/**
 * Run raw SQL statements against `<userData>/termhub.db` with CHECK
 * constraints ignored (to write invalid enum values) and foreign keys off.
 * The app MUST be closed.
 */
export function corruptDb(userDataDir: string, fn: (db: Database.Database) => void): void {
  const db = new Database(dbFileOf(userDataDir), { fileMustExist: true });
  try {
    db.pragma('ignore_check_constraints = ON');
    db.pragma('foreign_keys = OFF');
    fn(db);
    // Leave a self-contained main file (no pending WAL) for the next launch.
    db.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
}

/** Every column of a sessions row as stored (raw values, typeof included). */
export interface RawSessionRow {
  [column: string]: unknown;
}

export function rawSessionRow(userDataDir: string, id: string): RawSessionRow | null {
  const db = new Database(dbFileOf(userDataDir), { readonly: true, fileMustExist: true });
  try {
    const row = db
      .prepare(
        `SELECT *, typeof(created_at) AS t_created, typeof(status) AS t_status, typeof(startup_config) AS t_startup
         FROM sessions WHERE id = ?`,
      )
      .get(id) as RawSessionRow | undefined;
    return row ?? null;
  } finally {
    db.close();
  }
}

export function countRows(userDataDir: string, table: 'sessions' | 'session_events' | 'agent_sessions' | 'projects'): number {
  const db = new Database(dbFileOf(userDataDir), { readonly: true, fileMustExist: true });
  try {
    return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------
// tmux probes
// ---------------------------------------------------------------------------

export async function paneFormat(tmux: TmuxHelper, session: string, format: string): Promise<string> {
  const r = await tmux.run(['display-message', '-p', '-t', `=${session}:`, format]);
  return r.stdout.trim();
}

/** A login shell (zsh/bash/sh/fish...) is the pane's foreground command: no command, no agent. */
export async function expectPlainShell(tmux: TmuxHelper, session: string, cwd: string): Promise<void> {
  await expect
    .poll(() => paneFormat(tmux, session, '#{pane_current_command}'), { message: `${session} should run a plain shell` })
    .toMatch(/^-?(zsh|bash|sh|fish|dash|ksh|tcsh)$/);
  expect(await paneFormat(tmux, session, '#{pane_current_path}')).toBe(cwd);
}

/** Wait (bounded) so that anything wrongly started in the background would have shown up. */
export function settle(ms = 1500): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
