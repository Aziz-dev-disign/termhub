import { randomUUID } from 'node:crypto';
import {
  ExternalSessionIdSchema,
  LIVE_SESSION_STATUSES,
  SessionStartupSchema,
  type AdoptSessionRequest,
  type CreateTermHubSessionRequest,
  type RestartSessionRequest,
  type SessionsChangedEvent,
  type SessionsListing,
  type SessionStartup,
  type SessionStatus,
  type AgentType,
  type TermHubSession,
  type TmuxSessionDetails,
  type TmuxSessionInfo,
} from '@termhub/shared';
import { AgentResumeUnsupportedError, AgentUnavailableError } from '@termhub/agents';
import {
  SessionTmuxNameConflictError,
  type JsonValue,
  type SessionEventType,
  type SessionPatch,
  type SessionRecord,
  type TermHubDatabase,
} from '@termhub/database';
import { SessionNotFoundError, TmuxNotFoundError, type Disposable } from '@termhub/terminal-engine';
import { describeError, type Logger } from '../logger';
import { isLaunchableAgent, type AgentLaunchPlan, type AgentService } from './agent-service';
import {
  AgentDisabledError,
  InvalidRequestError,
  ProjectNotFoundError,
  ProjectPathInvalidError,
  RecordUnreadableConflictError,
  SessionAlreadyLinkedError,
  SessionIsLiveError,
  SessionRecordNotFoundError,
  WorkingDirectoryInvalidError,
} from './errors';
import { canonicalizeWorkingDirectory } from './project-paths';
import { requireDatabase, type DatabaseProvider } from './project-service';
import type { ShellHistoryService } from './shell-history-service';
import type { CreateTmuxSessionInput, TerminalSessionEvent, TerminalSessionListener } from './terminal-service';

/** The part of TerminalService the session manager needs (testable). */
export interface SessionTerminal {
  listSessions(): Promise<TmuxSessionInfo[]>;
  getSessionInfo(sessionName: string): Promise<TmuxSessionDetails>;
  createTmuxSession(input: CreateTmuxSessionInput): Promise<string>;
  typeText(sessionName: string, text: string, options?: { enter?: boolean }): Promise<void>;
  killSession(sessionName: string): Promise<void>;
  getServerStartedAt(): Promise<number | null>;
  onSessionEvent(listener: TerminalSessionListener): Disposable;
}

/** The part of AgentService the session manager needs (Phase 5; testable). */
export type SessionAgents = Pick<AgentService, 'requireAvailable' | 'planCreate' | 'planRestart'>;

export interface SessionServiceDeps {
  database: DatabaseProvider;
  terminal: SessionTerminal;
  /** Phase 5: agent sessions. Without it, agent sessions are AGENT_UNAVAILABLE. */
  agents?: SessionAgents;
  /**
   * Settings lot 5: whether NEW sessions of this agent may be created
   * (Settings > Agents & CLI). Only `create` asks; restart, resume, adopt and
   * stop never do. Without it, every agent is enabled.
   */
  isAgentEnabled?: (agentType: AgentType) => boolean;
  /** Sends `sessions:changed` to every window. Must not throw (guarded anyway). */
  broadcast: (event: SessionsChangedEvent) => void;
  logger: Logger;
  /** Working directory validation + canonicalization (injectable for tests). */
  canonicalizeDirectory?: (path: string) => Promise<string>;
  now?: () => number;
  generateId?: () => string;
  /** Shell command history: environment for new shell sessions, log cleanup on delete. */
  shellHistory?: Pick<ShellHistoryService, 'launchForNewSession' | 'forget'>;
}

/** Version of the `agent_sessions.metadata` JSON written by Phase 5. */
const AGENT_METADATA_VERSION = 1;

/** Version of the `startup_config` JSON written by Phase 4. */
const STARTUP_CONFIG_VERSION = 1;
const SHELL_STARTUP: SessionStartup = { mode: 'shell' };

const LIVE: ReadonlySet<SessionStatus> = new Set<SessionStatus>(LIVE_SESSION_STATUSES);

export function isLiveStatus(status: SessionStatus): boolean {
  return LIVE.has(status);
}

export interface ReconcileSummary {
  /** false when tmux was unavailable (statuses left untouched). */
  reconciled: boolean;
  /** Ids whose status changed. */
  changedSessionIds: string[];
}

interface ReconcileOutcome extends ReconcileSummary {
  /** Managed tmux sessions on the socket (null when tmux is unavailable). */
  tmux: TmuxSessionInfo[] | null;
}

/**
 * Session Manager business rules (Phase 4). See the Phase 4 brief and
 * docs/SECURITY.md §14.
 *
 * Invariants:
 * - three identities: TermHub id (uuid) / tmux name (`termhub_<another uuid>`,
 *   new on restart) / agent conversation (`agent_sessions`, Phase 5: Claude
 *   uuid assigned with `randomUUID()`, never derived from the other two);
 * - agents are started only by an explicit create / restart action, never
 *   automatically (startup, reconciliation, restore);
 * - nothing is ever relaunched automatically and no tmux session is killed
 *   except by the explicit, confirmed stop / kill operations;
 * - unknown (non-prefixed) tmux sessions are never listed; unlinked managed
 *   sessions are listed, never deleted;
 * - every operation and every reconciliation runs in ONE promise queue, so
 *   that tmux and SQLite are never observed half-way through another
 *   operation; the database handle is re-read after every `await`;
 * - logs and session events never contain commands, output or env values.
 */
export class SessionService {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly canonicalizeDirectory: (path: string) => Promise<string>;
  private readonly now: () => number;
  private readonly generateId: () => string;
  private readonly log: Logger;
  private readonly terminalSubscription: Disposable;
  /** Session ids whose unreadable startup config was already logged. */
  private readonly loggedBadStartup = new Set<string>();
  /** Session ids whose invalid recorded conversation id was already logged. */
  private readonly loggedBadExternalId = new Set<string>();
  /** Last logged number of unreadable session rows (logged on change only). */
  private loggedUnreadableRecords = 0;

  constructor(private readonly deps: SessionServiceDeps) {
    this.canonicalizeDirectory = deps.canonicalizeDirectory ?? canonicalizeWorkingDirectory;
    this.now = deps.now ?? Date.now;
    this.generateId = deps.generateId ?? randomUUID;
    this.log = deps.logger;
    this.terminalSubscription = deps.terminal.onSessionEvent((event) => this.handleTerminalEvent(event));
  }

  dispose(): void {
    this.terminalSubscription.dispose();
  }

  /** Resolves once every operation queued so far has settled (tests, shutdown). */
  idle(): Promise<void> {
    return this.queue.then(
      () => undefined,
      () => undefined,
    );
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  /** Reconciles every record against tmux, then lists records + unlinked sessions. */
  list(): Promise<SessionsListing> {
    return this.enqueue(async () => {
      const outcome = await this.reconcileLocked();
      this.broadcastChanges(outcome.changedSessionIds);
      const db = this.deps.database.database;
      const report = db ? db.sessions.listWithReport() : { records: [], unreadable: 0 };
      this.logUnreadableRecords(report.unreadable);
      const records = report.records;
      return {
        sessions: records.map((record) => this.toSession(record)),
        unlinked: unlinkedOf(outcome.tmux ?? [], db ? records : null),
        reconciled: outcome.reconciled,
        databaseAvailable: db !== null,
        unreadableRecords: report.unreadable,
      };
    });
  }

  /** Reconciled sessions of one project (`projects:list-sessions`). */
  listByProject(projectId: string): Promise<TermHubSession[]> {
    return this.enqueue(async () => {
      if (!this.db().projects.get(projectId)) throw new ProjectNotFoundError();
      const outcome = await this.reconcileLocked();
      this.broadcastChanges(outcome.changedSessionIds);
      const db = this.db();
      if (!db.projects.get(projectId)) throw new ProjectNotFoundError();
      return db.sessions.listByProject(projectId).map((record) => this.toSession(record));
    });
  }

  /**
   * Idempotent reconciliation of every record (startup, explicit refresh).
   * Never kills, never relaunches. Without database or tmux: no change.
   */
  reconcile(): Promise<ReconcileSummary> {
    return this.enqueue(async () => {
      const { reconciled, changedSessionIds } = await this.reconcileLocked();
      this.broadcastChanges(changedSessionIds);
      return { reconciled, changedSessionIds };
    });
  }

  /**
   * Broadcasts `sessions:changed` even when no session id changed (e.g. a
   * project and its session metadata were deleted); renderers re-list.
   */
  notifyChanged(sessionIds: string[] = []): void {
    this.broadcastChanges(sessionIds, { force: true });
  }

  /**
   * Runs `fn` alone in the queue (Phase 8: the database swap of a recovery,
   * so that no session operation observes it half-way). No reconciliation.
   */
  runExclusive<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.enqueue(fn);
  }

  /**
   * Runs `fn` in the queue after a full reconciliation, so that it sees real
   * live statuses (project deletion counts live sessions).
   */
  withReconciled<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      if (this.deps.database.database) {
        const outcome = await this.reconcileLocked();
        this.broadcastChanges(outcome.changedSessionIds);
      }
      return fn();
    });
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  /**
   * Creates the record AND its tmux session (login shell). Agent sessions
   * (Phase 5): the agent must be available and the launch mode supported
   * BEFORE anything is created (AGENT_UNAVAILABLE / AGENT_RESUME_UNSUPPORTED);
   * then the agent command line is typed ONCE into the login shell.
   * Settings lot 5: an agent disabled in Settings is refused (AGENT_DISABLED)
   * before anything is created; the shell is always enabled.
   */
  create(req: CreateTermHubSessionRequest): Promise<TermHubSession> {
    return this.enqueue(async () => {
      assertAgentRequest(req);
      if (req.agentType !== 'shell' && this.deps.isAgentEnabled && !this.deps.isAgentEnabled(req.agentType)) {
        throw new AgentDisabledError(req.agentType);
      }
      const project = this.db().projects.get(req.projectId);
      if (!project) throw new ProjectNotFoundError();
      const cwd = await this.resolveWorkingDirectory(req.workingDirectory ?? project.path);

      let plan: AgentLaunchPlan | null = null;
      if (isLaunchableAgent(req.agentType) && req.agentLaunch) {
        const agents = this.requireAgents(req.agentType);
        plan = agents.planCreate(await agents.requireAvailable(req.agentType), req.agentLaunch);
      }

      const db0 = this.db();
      if (!db0.projects.get(project.id)) throw new ProjectNotFoundError();
      const name = req.name ?? defaultSessionName(db0.sessions.listByProject(project.id), req.agentType);
      const startup = req.startup;
      const tmuxId = this.generateId();
      const launch = await this.deps.shellHistory?.launchForNewSession(tmuxId, req.agentType);
      const env = launch?.env;
      const tmuxName = await this.deps.terminal.createTmuxSession({
        id: tmuxId,
        cwd,
        cols: req.cols,
        rows: req.rows,
        ...(env && Object.keys(env).length > 0 ? { env } : {}),
        ...(launch?.command ? { command: launch.command } : {}),
      });

      let record: SessionRecord;
      try {
        const db = this.db();
        record = db.transaction(() => {
          const created = db.sessions.create({
            id: this.generateId(),
            projectId: project.id,
            name,
            agentType: req.agentType,
            workingDirectory: cwd,
            tmuxSessionName: tmuxName,
            status: 'detached',
            startupConfig: toStartupConfig(startup),
            lastActiveAt: this.now(),
          });
          if (plan) this.upsertAgentSession(db, created.id, plan);
          db.sessions.appendEvent(
            created.id,
            'created',
            plan
              ? { agentType: req.agentType, startupMode: startup.mode, agentLaunch: plan.mode }
              : { agentType: req.agentType, startupMode: startup.mode },
          );
          return created;
        });
      } catch (err) {
        // Kill ONLY the tmux session this call just created.
        await this.killCreatedSession(tmuxName);
        throw err;
      }
      this.log.info('session created', {
        sessionId: record.id,
        tmuxSessionName: tmuxName,
        agentType: req.agentType,
        startupMode: startup.mode,
        ...(plan ? { agentLaunch: plan.mode } : {}),
      });

      if (plan) await this.typeCommandLine(record, plan.commandLine, 'create:agent-command');
      else if (startup.mode === 'command') await this.typeCommandLine(record, startup.command, 'create:startup-command');
      this.broadcastChanges([record.id]);
      return this.toSession(this.db().sessions.getById(record.id) ?? record);
    });
  }

  rename(id: string, name: string): Promise<TermHubSession> {
    return this.enqueue(() => {
      const db = this.db();
      const record = db.transaction(() => {
        const updated = db.sessions.update(id, { name });
        if (!updated) throw new SessionRecordNotFoundError();
        db.sessions.appendEvent(id, 'renamed', null);
        return updated;
      });
      this.broadcastChanges([id]);
      return this.toSession(record);
    });
  }

  /** Explicit, confirmed stop: kills the tmux session (if alive). Metadata kept. */
  stop(id: string): Promise<TermHubSession> {
    return this.enqueue(async () => {
      const record = this.db().sessions.getById(id);
      if (!record) throw new SessionRecordNotFoundError();
      let killed = false;
      try {
        await this.deps.terminal.killSession(record.tmuxSessionName);
        killed = true;
      } catch (err) {
        // Already gone: nothing to kill, the record is still marked below.
        if (!isSessionNotFound(err)) throw err;
      }
      this.log.info('session stopped (explicit user request)', { sessionId: id, killed });
      const db = this.db();
      const current = db.sessions.getById(id);
      if (!current) throw new SessionRecordNotFoundError();
      if (!killed && !isLiveStatus(current.status)) return this.toSession(current);
      const updated = this.applyStatus(db, current, { status: 'process_exited' }, 'stopped', { killed });
      this.broadcastChanges([id]);
      return this.toSession(updated);
    });
  }

  /** Explicit relaunch of a non-live session in a NEW tmux session. */
  restart(req: RestartSessionRequest): Promise<TermHubSession> {
    return this.enqueue(async () => {
      if (!this.db().sessions.getById(req.id)) throw new SessionRecordNotFoundError();
      const outcome = await this.reconcileLocked([req.id]);
      this.broadcastChanges(outcome.changedSessionIds);
      const record = this.db().sessions.getById(req.id);
      if (!record) throw new SessionRecordNotFoundError();
      if (isLiveStatus(record.status)) throw new SessionIsLiveError('restart');

      const cwd = await this.resolveWorkingDirectory(record.workingDirectory);
      const startup = this.readStartup(record);

      // Phase 5: agent sessions start the agent only on an explicit action
      // (default 'none'). Availability and resume support are checked BEFORE
      // the new tmux session is created (record unchanged on failure).
      const agentType = record.agentType;
      const agentAction = isLaunchableAgent(agentType) ? (req.agentAction ?? 'none') : null;
      let plan: AgentLaunchPlan | null = null;
      if (isLaunchableAgent(agentType) && agentAction && agentAction !== 'none') {
        const agents = this.requireAgents(agentType);
        const installation = await agents.requireAvailable(agentType);
        // Only a recorded id that passes the IPC rule (ExternalSessionIdSchema)
        // ever reaches a CLI; an invalid one is treated as "none recorded".
        const recorded = this.readRecordedConversation(record);
        if (agentAction === 'resume' && recorded.invalid) {
          throw new AgentResumeUnsupportedError(
            'The conversation id recorded for this session is invalid and cannot be resumed. Use "Continue last conversation" or the conversation picker.',
          );
        }
        plan = agents.planRestart(installation, agentAction, recorded.id);
      }

      let tmuxName: string;
      try {
        const tmuxId = this.generateId();
        const launch = await this.deps.shellHistory?.launchForNewSession(tmuxId, record.agentType);
        const env = launch?.env;
        tmuxName = await this.deps.terminal.createTmuxSession({
          id: tmuxId,
          cwd,
          cols: req.cols,
          rows: req.rows,
          ...(env && Object.keys(env).length > 0 ? { env } : {}),
          ...(launch?.command ? { command: launch.command } : {}),
        });
      } catch (err) {
        this.log.warn('session restart failed', { sessionId: record.id, error: describeError(err) });
        const db = this.deps.database.database;
        const current = db?.sessions.getById(record.id);
        if (db && current) {
          this.applyStatus(db, current, { status: 'error' }, 'error', { operation: 'restart' });
          this.broadcastChanges([record.id]);
        }
        throw err;
      }

      let updated: SessionRecord;
      try {
        const db = this.db();
        const current = db.sessions.getById(record.id);
        if (!current) throw new SessionRecordNotFoundError();
        updated = db.transaction(() => {
          const next = db.sessions.update(record.id, {
            tmuxSessionName: tmuxName,
            status: 'detached',
            workingDirectory: cwd,
            // The new process starts now: a later loss is judged from here.
            lastActiveAt: this.now(),
          });
          if (!next) throw new SessionRecordNotFoundError();
          if (plan) this.upsertAgentSession(db, record.id, plan);
          return next;
        });
      } catch (err) {
        await this.killCreatedSession(tmuxName);
        throw err;
      }

      // The previous tmux session is gone: its recorded commands go with it.
      await this.deps.shellHistory?.forget(record.tmuxSessionName);

      if (agentAction !== null) {
        if (plan) await this.typeCommandLine(updated, plan.commandLine, 'restart:agent-command');
        this.appendEventSafe(record.id, 'restarted', { agentAction });
        this.log.info('session restarted (explicit user request)', {
          sessionId: record.id,
          tmuxSessionName: tmuxName,
          agentAction,
        });
      } else {
        let ranStartupCommand = false;
        if (req.runStartupCommand && startup.mode === 'command') {
          ranStartupCommand = await this.typeCommandLine(updated, startup.command, 'restart:startup-command');
        }
        this.appendEventSafe(record.id, 'restarted', { ranStartupCommand });
        this.log.info('session restarted (explicit user request)', {
          sessionId: record.id,
          tmuxSessionName: tmuxName,
          ranStartupCommand,
        });
      }
      this.broadcastChanges([record.id]);
      return this.toSession(this.db().sessions.getById(record.id) ?? updated);
    });
  }

  /** Deletes the metadata only. Refused while the tmux session is alive. */
  delete(id: string): Promise<void> {
    return this.enqueue(async () => {
      if (!this.db().sessions.getById(id)) throw new SessionRecordNotFoundError();
      const outcome = await this.reconcileLocked([id]);
      this.broadcastChanges(outcome.changedSessionIds);
      const db = this.db();
      const record = db.sessions.getById(id);
      if (!record) throw new SessionRecordNotFoundError();
      if (isLiveStatus(record.status)) throw new SessionIsLiveError('delete');
      if (!db.sessions.delete(id)) throw new SessionRecordNotFoundError();
      await this.deps.shellHistory?.forget(record.tmuxSessionName);
      this.loggedBadStartup.delete(id);
      this.loggedBadExternalId.delete(id);
      this.log.info('session metadata deleted (explicit user request)', { sessionId: id });
      this.broadcastChanges([id]);
    });
  }

  /** Links an unlinked managed tmux session to a project. Never restarts it. */
  adopt(req: AdoptSessionRequest): Promise<TermHubSession> {
    return this.enqueue(async () => {
      const db0 = this.db();
      const project = db0.projects.get(req.projectId);
      if (!project) throw new ProjectNotFoundError();
      assertTmuxNameFree(db0, req.sessionName);

      // getSessionInfo refuses non-managed names and throws SessionNotFoundError.
      const details = await this.deps.terminal.getSessionInfo(req.sessionName);
      let cwd: string;
      try {
        cwd = await this.canonicalizeDirectory(details.paneCurrentPath);
      } catch {
        cwd = project.path;
      }

      const db = this.db();
      if (!db.projects.get(project.id)) throw new ProjectNotFoundError();
      assertTmuxNameFree(db, req.sessionName);
      let record: SessionRecord;
      try {
        record = db.transaction(() => {
          const created = db.sessions.create({
            id: this.generateId(),
            projectId: project.id,
            name: req.name,
            agentType: 'shell',
            workingDirectory: cwd,
            tmuxSessionName: req.sessionName,
            status: details.attachedClients > 0 ? 'running' : 'detached',
            startupConfig: toStartupConfig(SHELL_STARTUP),
            lastActiveAt: this.now(),
          });
          db.sessions.appendEvent(created.id, 'adopted', null);
          return created;
        });
      } catch (err) {
        if (err instanceof SessionTmuxNameConflictError || (err instanceof Error && err.name === 'SessionTmuxNameConflictError')) {
          if (db.sessions.tmuxNameHolder(req.sessionName) === 'unreadable') {
            throw new RecordUnreadableConflictError('tmux-session');
          }
          throw new SessionAlreadyLinkedError();
        }
        throw err;
      }
      this.log.info('tmux session adopted', { sessionId: record.id, tmuxSessionName: req.sessionName });
      this.broadcastChanges([record.id]);
      return this.toSession(record);
    });
  }

  /**
   * `terminal:kill-session` (explicit, confirmed). Works without database.
   * A linked record is marked `process_exited` (event `stopped`).
   */
  killTmuxSession(sessionName: string): Promise<void> {
    return this.enqueue(async () => {
      await this.deps.terminal.killSession(sessionName);
      const db = this.deps.database.database;
      const record = db?.sessions.getByTmuxName(sessionName) ?? null;
      if (db && record && isLiveStatus(record.status)) {
        this.applyStatus(db, record, { status: 'process_exited' }, 'stopped', { killed: true });
        this.broadcastChanges([record.id]);
      } else {
        // The unlinked list changed.
        this.broadcastChanges(record ? [record.id] : [], { force: true });
      }
    });
  }

  // -------------------------------------------------------------------------
  // Terminal observer
  // -------------------------------------------------------------------------

  private handleTerminalEvent(event: TerminalSessionEvent): void {
    void this.enqueue(() => this.applyTerminalEvent(event)).catch((err: unknown) => {
      this.log.warn('session status update failed', { type: event.type, error: describeError(err) });
    });
  }

  private async applyTerminalEvent(event: TerminalSessionEvent): Promise<void> {
    const db = this.deps.database.database;
    if (!db) return;
    const record = db.sessions.getByTmuxName(event.sessionName);
    if (!record) return; // unlinked session: no record to update

    if (event.type === 'attached') {
      const patch: SessionPatch = { lastActiveAt: Math.max(record.lastActiveAt ?? 0, this.now()) };
      if (record.status !== 'running') patch.status = 'running';
      db.sessions.update(record.id, patch);
      if (patch.status) this.broadcastChanges([record.id]);
      return;
    }
    if (event.type === 'exited' && !event.sessionAlive) {
      if (!isLiveStatus(record.status)) return;
      this.applyStatus(db, record, { status: 'process_exited' }, 'exited', null);
      this.broadcastChanges([record.id]);
      return;
    }
    // Detach (session alive): status from tmux's attached-clients count.
    const outcome = await this.reconcileLocked([record.id]);
    this.broadcastChanges(outcome.changedSessionIds);
  }

  // -------------------------------------------------------------------------
  // Reconciliation (must run inside the queue)
  // -------------------------------------------------------------------------

  private async reconcileLocked(onlyIds?: readonly string[]): Promise<ReconcileOutcome> {
    let tmux: TmuxSessionInfo[];
    try {
      tmux = await this.deps.terminal.listSessions();
    } catch (err) {
      if (!isTmuxNotFound(err)) this.log.warn('tmux listing failed: statuses not reconciled', { error: describeError(err) });
      return { reconciled: false, changedSessionIds: [], tmux: null };
    }
    const dbBefore = this.deps.database.database;
    if (!dbBefore) return { reconciled: true, changedSessionIds: [], tmux };

    const byName = new Map(tmux.map((session) => [session.name, session]));
    const wanted = onlyIds ? new Set(onlyIds) : null;
    const targets = dbBefore.sessions.list().filter((record) => !wanted || wanted.has(record.id));

    // Activity of alive sessions (refreshes lastActiveAt) — one tmux query each.
    const alive = targets.filter((record) => byName.has(record.tmuxSessionName));
    const activity = new Map<string, number>();
    await Promise.all(
      alive.map(async (record) => {
        try {
          const details = await this.deps.terminal.getSessionInfo(record.tmuxSessionName);
          activity.set(record.id, details.activityAt);
        } catch {
          // Vanished in between: handled by the next reconciliation.
        }
      }),
    );

    const needsServerTime = targets.some((record) => !byName.has(record.tmuxSessionName) && isLiveStatus(record.status));
    let serverStartedAt: number | null = null;
    if (needsServerTime) {
      try {
        serverStartedAt = await this.deps.terminal.getServerStartedAt();
      } catch (err) {
        this.log.warn('tmux server start time unavailable: statuses not reconciled', { error: describeError(err) });
        return { reconciled: false, changedSessionIds: [], tmux };
      }
    }

    const db = this.deps.database.database;
    if (!db) return { reconciled: true, changedSessionIds: [], tmux };
    const changed: string[] = [];
    for (const target of targets) {
      // Re-read: the row may have changed or disappeared during the awaits.
      const record = db.sessions.getById(target.id);
      if (!record || record.tmuxSessionName !== target.tmuxSessionName) continue;
      const live = byName.get(record.tmuxSessionName);
      if (live) {
        const status: SessionStatus = live.attachedClients > 0 ? 'running' : 'detached';
        const patch: SessionPatch = {};
        if (record.status !== status) patch.status = status;
        const seen = activity.get(record.id);
        if (seen !== undefined && seen > (record.lastActiveAt ?? 0)) patch.lastActiveAt = seen;
        if (patch.status === undefined && patch.lastActiveAt === undefined) continue;
        db.sessions.update(record.id, patch);
        if (patch.status !== undefined) changed.push(record.id);
        continue;
      }
      if (!isLiveStatus(record.status)) continue;
      const lastSeen = record.lastActiveAt ?? record.createdAt;
      const lost = serverStartedAt === null || serverStartedAt > lastSeen;
      if (lost) this.applyStatus(db, record, { status: 'recovery_required' }, 'lost', { serverRunning: serverStartedAt !== null });
      else this.applyStatus(db, record, { status: 'process_exited' }, 'exited', null);
      changed.push(record.id);
    }
    if (changed.length > 0) this.log.info('sessions reconciled', { changed: changed.length });
    return { reconciled: true, changedSessionIds: changed, tmux };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    // The queue never rejects: a failed operation must not block the next one.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private db(): TermHubDatabase {
    return requireDatabase(this.deps.database);
  }

  private async resolveWorkingDirectory(path: string): Promise<string> {
    try {
      return await this.canonicalizeDirectory(path);
    } catch (err) {
      if (err instanceof ProjectPathInvalidError) throw new WorkingDirectoryInvalidError(err.reason);
      if (err instanceof WorkingDirectoryInvalidError) throw err;
      throw new WorkingDirectoryInvalidError('not-found');
    }
  }

  /** Status change + lifecycle event in one transaction. */
  private applyStatus(
    db: TermHubDatabase,
    record: SessionRecord,
    patch: SessionPatch,
    eventType: SessionEventType,
    payload: JsonValue | null,
  ): SessionRecord {
    return db.transaction(() => {
      const updated = db.sessions.update(record.id, patch);
      if (!updated) throw new SessionRecordNotFoundError();
      db.sessions.appendEvent(record.id, eventType, payload);
      return updated;
    });
  }

  private appendEventSafe(sessionId: string, eventType: SessionEventType, payload: JsonValue | null): void {
    try {
      this.deps.database.database?.sessions.appendEvent(sessionId, eventType, payload);
    } catch (err) {
      this.log.warn('session event not recorded', { sessionId, eventType, error: describeError(err) });
    }
  }

  /**
   * Types a startup command / agent command line once into the login shell.
   * Returns whether it was typed. Never logs the command.
   */
  private async typeCommandLine(record: SessionRecord, line: string, operation: TypedOperation): Promise<boolean> {
    try {
      await this.deps.terminal.typeText(record.tmuxSessionName, line, { enter: true });
      return true;
    } catch (err) {
      // The session itself exists: report through an event, not a failure.
      this.log.warn('command line could not be typed', { sessionId: record.id, operation, error: errorName(err) });
      this.appendEventSafe(record.id, 'error', { operation });
      return false;
    }
  }

  private requireAgents(agentType: AgentType): SessionAgents {
    if (!this.deps.agents) throw new AgentUnavailableError(`The ${agentType} agent is not available.`);
    return this.deps.agents;
  }

  /** One agent_sessions row per session (replaced on restart). Never logged. */
  private upsertAgentSession(db: TermHubDatabase, sessionId: string, plan: AgentLaunchPlan): void {
    db.agentSessions.upsert({
      sessionId,
      provider: plan.agentType,
      externalSessionId: plan.externalSessionId,
      metadata: { version: AGENT_METADATA_VERSION, launch: plan.mode },
    });
  }

  /**
   * The recorded conversation id, only if it is valid for the IPC contract
   * (ExternalSessionIdSchema, unchanged by trimming). An invalid stored id
   * (corrupted / altered row) is reported as null and never passed to the
   * UI or to a CLI. Never logs the id.
   */
  private externalSessionIdOf(record: SessionRecord): string | null {
    return this.readRecordedConversation(record).id;
  }

  /** `invalid`: a row exists but its id is unusable (malformed in the database, or rejected on read). */
  private readRecordedConversation(record: SessionRecord): { id: string | null; invalid: boolean } {
    const none = { id: null, invalid: false };
    if (!isLaunchableAgent(record.agentType)) return none;
    let stored: string | null;
    try {
      const row = this.deps.database.database?.agentSessions.getBySession(record.id) ?? null;
      if (!row) return none;
      stored = row.externalSessionId;
      if (stored === null && !row.externalSessionIdMalformed) return none;
    } catch (err) {
      this.log.warn('agent session lookup failed', { sessionId: record.id, error: describeError(err) });
      return none;
    }
    if (stored !== null) {
      const parsed = ExternalSessionIdSchema.safeParse(stored);
      if (parsed.success && parsed.data === stored) return { id: stored, invalid: false };
    }
    if (!this.loggedBadExternalId.has(record.id)) {
      this.loggedBadExternalId.add(record.id);
      this.log.warn('invalid recorded agent conversation id: ignored', { sessionId: record.id });
    }
    return { id: null, invalid: true };
  }

  private logUnreadableRecords(count: number): void {
    if (count === this.loggedUnreadableRecords) return;
    this.loggedUnreadableRecords = count;
    // Counts only: row contents are never logged.
    if (count > 0) this.log.error('unreadable session records skipped (not deleted)', { count });
    else this.log.info('no unreadable session records anymore');
  }

  private async killCreatedSession(tmuxName: string): Promise<void> {
    try {
      await this.deps.terminal.killSession(tmuxName);
    } catch (err) {
      if (!isSessionNotFound(err)) {
        this.log.error('could not remove the tmux session created by a failed operation', {
          tmuxSessionName: tmuxName,
          error: describeError(err),
        });
      }
    }
  }

  private broadcastChanges(sessionIds: string[], options: { force?: boolean } = {}): void {
    if (sessionIds.length === 0 && !options.force) return;
    try {
      this.deps.broadcast({ sessionIds: [...new Set(sessionIds)] });
    } catch (err) {
      this.log.warn('sessions:changed broadcast failed', { error: describeError(err) });
    }
  }

  /** The stored startup config, or null when it is unreadable (corrupted JSON or invalid shape). */
  private parseStoredStartup(record: SessionRecord): SessionStartup | null {
    return record.startupConfigUnreadable ? null : parseStartupConfig(record.startupConfig);
  }

  /** Unreadable -> plain shell (never a guessed command); logged once per session, without content. */
  private readStartup(record: SessionRecord): SessionStartup {
    return this.parseStoredStartup(record) ?? this.unreadableStartup(record);
  }

  /** The fallback for a startup config already known to be unreadable. */
  private unreadableStartup(record: SessionRecord): SessionStartup {
    if (!this.loggedBadStartup.has(record.id)) {
      this.loggedBadStartup.add(record.id);
      // Content is never logged (it may hold a command line).
      this.log.error('unreadable session startup config: treated as shell only', { sessionId: record.id });
    }
    return SHELL_STARTUP;
  }

  private toSession(record: SessionRecord): TermHubSession {
    // Validated once: readStartup falls back to a plain shell when unreadable.
    const stored = this.parseStoredStartup(record);
    return {
      id: record.id,
      projectId: record.projectId,
      name: record.name,
      agentType: record.agentType,
      workingDirectory: record.workingDirectory,
      tmuxSessionName: record.tmuxSessionName,
      status: record.status,
      startup: stored ?? this.unreadableStartup(record),
      startupUnreadable: stored === null,
      externalSessionId: this.externalSessionIdOf(record),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      lastActiveAt: record.lastActiveAt,
    };
  }
}

/** `{version: 1, mode: 'shell'}` / `{version: 1, mode: 'command', command}`. */
export function toStartupConfig(startup: SessionStartup): JsonValue {
  return startup.mode === 'command'
    ? { version: STARTUP_CONFIG_VERSION, mode: 'command', command: startup.command }
    : { version: STARTUP_CONFIG_VERSION, mode: 'shell' };
}

/** null when the stored value is not a readable Phase 4 startup config. */
export function parseStartupConfig(value: JsonValue | null): SessionStartup | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (value['version'] !== STARTUP_CONFIG_VERSION) return null;
  // Only the startup fields (version excluded); `command` only when stored, as
  // the schema is strict (a `command: undefined` key would be refused).
  const candidate = 'command' in value ? { mode: value['mode'], command: value['command'] } : { mode: value['mode'] };
  const parsed = SessionStartupSchema.safeParse(candidate);
  if (!parsed.success) return null;
  // Re-check the stored command is unchanged by trimming (no silent rewrite).
  if (parsed.data.mode === 'command' && parsed.data.command !== value['command']) return null;
  return parsed.data;
}

const DEFAULT_NAME_PREFIX: Record<AgentType, string> = {
  shell: 'Shell',
  'claude-code': 'Claude',
  codex: 'Codex',
};

type TypedOperation =
  | 'create:startup-command'
  | 'create:agent-command'
  | 'restart:startup-command'
  | 'restart:agent-command';

/**
 * Defence in depth (the IPC schema already enforces it): agents need an
 * `agentLaunch` and have no startup command; shells never have an agentLaunch.
 */
function assertAgentRequest(req: CreateTermHubSessionRequest): void {
  if (isLaunchableAgent(req.agentType)) {
    if (!req.agentLaunch) throw new InvalidRequestError('agentLaunch is required for an agent session');
    if (req.startup.mode !== 'shell') throw new InvalidRequestError('Agent sessions have no startup command');
  } else if (req.agentLaunch) {
    throw new InvalidRequestError('agentLaunch is not allowed for a shell session');
  }
}

/** "Shell N" / "Claude N" / "Codex N": first free N within the project. */
export function defaultSessionName(existing: readonly SessionRecord[], agentType: AgentType = 'shell'): string {
  const taken = new Set(existing.map((record) => record.name));
  const prefix = DEFAULT_NAME_PREFIX[agentType];
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Adopt: the tmux name must not be linked yet. SESSION_ALREADY_LINKED for a
 * readable session, RECORD_UNREADABLE_CONFLICT for an unreadable row (never
 * echoed).
 */
function assertTmuxNameFree(db: TermHubDatabase, tmuxSessionName: string): void {
  const holder = db.sessions.tmuxNameHolder(tmuxSessionName);
  if (holder === 'readable') throw new SessionAlreadyLinkedError();
  if (holder === 'unreadable') throw new RecordUnreadableConflictError('tmux-session');
}

/** Managed tmux sessions without a record (all of them when the DB is unavailable). */
function unlinkedOf(tmux: readonly TmuxSessionInfo[], records: readonly SessionRecord[] | null): TmuxSessionInfo[] {
  const linked = new Set((records ?? []).map((record) => record.tmuxSessionName));
  return tmux
    .filter((session) => !linked.has(session.name))
    .map((session) => ({
      name: session.name,
      createdAt: session.createdAt,
      attachedClients: session.attachedClients,
      windows: session.windows,
    }));
}

function isSessionNotFound(err: unknown): boolean {
  return err instanceof SessionNotFoundError || (err instanceof Error && err.name === 'SessionNotFoundError');
}

function isTmuxNotFound(err: unknown): boolean {
  return err instanceof TmuxNotFoundError || (err instanceof Error && err.name === 'TmuxNotFoundError');
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'unknown';
}
