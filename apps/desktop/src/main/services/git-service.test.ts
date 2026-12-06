import { describe, expect, it, vi } from 'vitest';
import type { TermHubDatabase } from '@termhub/database';
import type { GitClient } from '@termhub/git';
import type { GitStatus } from '@termhub/shared';
import { toIpcFailure } from '../ipc/error-mapping';
import type { Logger } from '../logger';
import { GitService } from './git-service';

const PID = '3b241101-e2bb-4255-8caf-4136c566a962';
const SID = '9c858901-8a57-4791-81fe-4c455b099bc9';

function setup(
  options: {
    status?: (dir: string) => Promise<GitStatus>;
    databaseOpen?: boolean;
    sessionStatus?: string;
    liveWorkingDirectory?: (name: string) => Promise<string | null>;
  } = {},
) {
  let now = 10_000;
  const projects = new Map([[PID, { id: PID, path: '/projects/app' }]]);
  const sessions = new Map([
    [SID, { id: SID, workingDirectory: '/projects/app/sub', status: options.sessionStatus ?? 'detached', tmuxSessionName: 'termhub_s' }],
  ]);
  const db = {
    projects: { get: (id: string) => projects.get(id) ?? null },
    sessions: { getById: (id: string) => sessions.get(id) ?? null },
  } as unknown as TermHubDatabase;
  const provider = { database: options.databaseOpen === false ? null : db };
  const status = vi.fn(
    options.status ?? (async (directory: string): Promise<GitStatus> => ({ state: 'not-repository', directory, checkedAt: now })),
  );
  const client: GitClient = { status };
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const service = new GitService({
    database: provider,
    client,
    logger,
    now: () => now,
    ...(options.liveWorkingDirectory ? { liveWorkingDirectory: options.liveWorkingDirectory } : {}),
  });
  return { service, status, logger, advance: (ms: number) => (now += ms) };
}

describe('GitService', () => {
  it('a LIVE session follows the shell current directory (tmux); otherwise the recorded one', async () => {
    const live = vi.fn(async (name: string) => (name === 'termhub_s' ? '/elsewhere/repo' : null));
    await expect(setup({ liveWorkingDirectory: live }).service.status({ sessionId: SID })).resolves.toMatchObject({
      directory: '/elsewhere/repo',
    });
    // Not live (process_exited): tmux is not asked, the recorded directory is used.
    const notLive = vi.fn(async () => '/elsewhere/repo');
    await expect(
      setup({ sessionStatus: 'process_exited', liveWorkingDirectory: notLive }).service.status({ sessionId: SID }),
    ).resolves.toMatchObject({ directory: '/projects/app/sub' });
    expect(notLive).not.toHaveBeenCalled();
    // tmux failure / unknown / relative path -> recorded directory.
    for (const answer of [async () => null, async () => 'relative/dir', async () => Promise.reject(new Error('x'))]) {
      await expect(setup({ liveWorkingDirectory: answer }).service.status({ sessionId: SID })).resolves.toMatchObject({
        directory: '/projects/app/sub',
      });
    }
  });

  it('resolves the project path and the session working directory from the database', async () => {
    const { service, status } = setup();
    await expect(service.status({ projectId: PID })).resolves.toMatchObject({ directory: '/projects/app' });
    await expect(service.status({ sessionId: SID })).resolves.toMatchObject({ directory: '/projects/app/sub' });
    expect(status.mock.calls.map((c) => c[0])).toEqual(['/projects/app', '/projects/app/sub']);
  });

  it('unknown ids -> PROJECT_NOT_FOUND / SESSION_RECORD_NOT_FOUND; git never run', async () => {
    const { service, status } = setup();
    const other = '00000000-0000-4000-8000-000000000000';
    const projectErr = await service.status({ projectId: other }).catch((e: unknown) => e);
    expect(toIpcFailure(projectErr)).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_FOUND' } });
    const sessionErr = await service.status({ sessionId: other }).catch((e: unknown) => e);
    expect(toIpcFailure(sessionErr)).toMatchObject({ ok: false, error: { code: 'SESSION_RECORD_NOT_FOUND' } });
    expect(status).not.toHaveBeenCalled();
  });

  it('database unavailable -> DATABASE_UNAVAILABLE', async () => {
    const { service } = setup({ databaseOpen: false });
    const err = await service.status({ projectId: PID }).catch((e: unknown) => e);
    expect(toIpcFailure(err)).toMatchObject({ ok: false, error: { code: 'DATABASE_UNAVAILABLE' } });
  });

  it('serves a cached status for 1.5 s, then re-runs; force bypasses the cache', async () => {
    const { service, status, advance } = setup();
    const first = await service.status({ projectId: PID });
    advance(1000);
    expect(await service.status({ projectId: PID })).toBe(first);
    expect(status).toHaveBeenCalledTimes(1);
    await service.status({ projectId: PID, force: true });
    expect(status).toHaveBeenCalledTimes(2);
    advance(1500);
    await service.status({ projectId: PID });
    expect(status).toHaveBeenCalledTimes(3);
  });

  it('the cache is keyed by directory (a project and a session in the same folder share it)', async () => {
    const { service, status } = setup();
    await service.status({ sessionId: SID });
    await service.status({ projectId: PID });
    await service.status({ sessionId: SID });
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('concurrent requests for the same directory share one git run (even forced ones)', async () => {
    let release: (s: GitStatus) => void = () => undefined;
    const { service, status } = setup({ status: () => new Promise((resolve) => (release = resolve)) });
    const a = service.status({ projectId: PID });
    const b = service.status({ projectId: PID, force: true });
    await Promise.resolve();
    expect(status).toHaveBeenCalledTimes(1);
    const result: GitStatus = { state: 'missing', directory: '/projects/app', checkedAt: 1 };
    release(result);
    await expect(a).resolves.toBe(result);
    await expect(b).resolves.toBe(result);
  });

  it('a rejecting client still yields an error state; failures are logged without path or output', async () => {
    const { service, logger } = setup({
      status: async () => {
        throw new Error('/projects/app secret output');
      },
    });
    await expect(service.status({ projectId: PID })).resolves.toMatchObject({ state: 'error', directory: '/projects/app' });
    expect(logger.warn).toHaveBeenCalledWith('git status failed', { state: 'error', durationMs: 0 });
    const logged = JSON.stringify((logger.warn as ReturnType<typeof vi.fn>).mock.calls);
    expect(logged).not.toContain('/projects');
  });

  it('successful statuses are not logged', async () => {
    const { service, logger } = setup();
    await service.status({ projectId: PID });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
