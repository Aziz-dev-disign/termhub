import type { AgentInfo } from '@termhub/agents';
import type { SessionEventRecord, SessionRecord } from '@termhub/database';
import {
  INSPECTOR_EVENTS_LIMIT,
  INSPECTOR_NOTICES,
  SESSION_EVENT_TYPES,
  type AgentInstallation,
  type ClaudeUsageStatus,
  type Field,
  type FieldReason,
  type FieldSource,
  type GitStatus,
  type InspectorAgentFacts,
  type InspectorEvent,
  type InspectorGitFacts,
  type InspectorSessionFacts,
  type InspectorSnapshot,
  type InspectorSnapshotRequest,
  type InspectorTmuxFacts,
  type InspectorUsageFacts,
  type StartupMode,
  type TmuxSessionDetails,
} from '@termhub/shared';
import { INSPECTOR_SOURCE_TIMEOUT_MS } from '@termhub/shared/constants';
import { SessionNotFoundError, SessionNotManagedError, TmuxNotFoundError } from '@termhub/terminal-engine';
import type { Logger } from '../logger';
import type { AgentService } from './agent-service';
import type { ClaudeUsageService } from './claude-usage-service';
import type { GitService } from './git-service';
import { requireDatabase, type DatabaseProvider } from './project-service';
import type { TerminalService } from './terminal-service';

export interface InspectorServiceDeps {
  database: DatabaseProvider;
  /** Read-only: `getSessionInfo` (hasSession + display-message on the managed namespace). */
  terminal: Pick<TerminalService, 'getSessionInfo'>;
  /** Cached detection; `refresh` re-runs it (like Settings > Agents). */
  agents: Pick<AgentService, 'list'>;
  git: Pick<GitService, 'status'>;
  claudeUsage: Pick<ClaudeUsageService, 'status'>;
  logger: Logger;
  now?: () => number;
  /** Per-source budget (defaults to INSPECTOR_SOURCE_TIMEOUT_MS). */
  timeoutMs?: number;
}

type FailureReason = 'timeout' | 'internal';

class SourceTimeoutError extends Error {
  override readonly name = 'SourceTimeoutError';
}

const available = <T>(value: T, source: FieldSource, checkedAt: number): Field<T> => ({
  state: 'available',
  value,
  source,
  checkedAt,
});

const without = <T>(
  state: Exclude<Field<T>['state'], 'available'>,
  reason: FieldReason,
  source: FieldSource,
  checkedAt: number,
): Field<T> => ({ state, reason, source, checkedAt });

/** Rejects with SourceTimeoutError after `ms`; a late settlement of `work` is always handled. */
function withTimeout<T>(work: () => Promise<T> | T, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SourceTimeoutError()), ms);
    Promise.resolve()
      .then(work)
      .then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error('inspector source failed'));
        },
      );
  });
}

function startupModeOf(config: SessionRecord['startupConfig']): StartupMode | null {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return null;
  const mode = config['mode'];
  return mode === 'shell' || mode === 'command' ? mode : null;
}

const EVENT_TYPES: ReadonlySet<string> = new Set(SESSION_EVENT_TYPES);

/**
 * Agent Intelligence phase 4 - Agent Inspector (STRICTLY READ-ONLY).
 *
 * Assembles one snapshot of a session from existing services only. Every datum
 * is a Field (state, source, checkedAt). Six sources run in parallel, each with
 * its own timeout and try/catch: a failing source degrades its own group only.
 * tmux is queried for real (never deduced from the TermHub status). No
 * judgement is made (foreground command vs expected agent, "working", ...).
 *
 * Snapshots are always freshly read; only concurrent identical requests
 * (same session and same `refresh`) share one promise while it is in flight.
 *
 * Logs: session id, source names, states and durations only.
 */
export class InspectorService {
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly inFlight = new Map<string, Promise<InspectorSnapshot>>();

  constructor(private readonly deps: InspectorServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.timeoutMs = deps.timeoutMs ?? INSPECTOR_SOURCE_TIMEOUT_MS;
  }

  snapshot(req: InspectorSnapshotRequest): Promise<InspectorSnapshot> {
    const refresh = req.refresh === true;
    const key = `${req.sessionId}:${refresh ? 'refresh' : 'cached'}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    const run = this.build(req.sessionId, refresh).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, run);
    return run;
  }

  private async build(sessionId: string, refresh: boolean): Promise<InspectorSnapshot> {
    const started = this.now();
    const db = requireDatabase(this.deps.database);
    const record = db.sessions.getById(sessionId);
    if (!record) throw new SessionNotFoundError('This session no longer exists.');

    const [session, tmux, agent, git, usage, history] = await Promise.all([
      this.guarded('database', sessionId, () => this.readSession(sessionId, record), (reason, at) => this.failedSession(reason, at)),
      this.guarded('tmux', sessionId, () => this.readTmux(record), (reason, at) => this.failedTmux(reason, at)),
      this.guarded('agent-detection', sessionId, () => this.readAgent(record, refresh), (reason, at) => this.failedAgent(reason, at)),
      this.guarded('git', sessionId, () => this.readGit(sessionId), (reason, at) => this.failedGit(reason, at)),
      this.guarded('claude-transcript', sessionId, () => this.readUsage(record), (reason, at) => this.failedUsage(reason, at)),
      this.guarded('session-events', sessionId, () => this.readHistory(sessionId), (reason, at) => this.failedHistory(reason, at)),
    ]);

    const checkedAt = this.now();
    this.deps.logger.info('inspector snapshot', { sessionId, refresh, durationMs: checkedAt - started });
    return { sessionId, checkedAt, session, tmux, agent, git, usage, history, notices: [...INSPECTOR_NOTICES] };
  }

  /** Runs one source with its timeout; on failure returns the group's error fields. */
  private async guarded<T>(
    source: FieldSource,
    sessionId: string,
    read: () => Promise<T> | T,
    failure: (reason: FailureReason, at: number) => T,
  ): Promise<T> {
    const started = this.now();
    try {
      const result = await withTimeout(read, this.timeoutMs);
      this.deps.logger.info('inspector source read', { sessionId, source, durationMs: this.now() - started });
      return result;
    } catch (error) {
      const reason = error instanceof SourceTimeoutError ? 'timeout' : 'internal';
      this.deps.logger.warn('inspector source failed', { sessionId, source, state: 'error', reason, durationMs: this.now() - started });
      return failure(reason, this.now());
    }
  }

  // -------------------------------------------------------------------------
  // database
  // -------------------------------------------------------------------------

  private readSession(sessionId: string, record: SessionRecord): InspectorSessionFacts {
    const db = requireDatabase(this.deps.database);
    const agentSession = db.agentSessions.getBySession(sessionId);
    const at = this.now();
    const s = 'database' as const;

    let startupMode: Field<StartupMode>;
    if (record.startupConfigUnreadable) startupMode = without('error', 'internal', s, at);
    else {
      const mode = startupModeOf(record.startupConfig);
      startupMode = mode ? available(mode, s, at) : without('unknown', 'not-recorded', s, at);
    }

    let conversationIdTail: Field<string>;
    if (record.agentType === 'shell') conversationIdTail = without('unsupported', 'shell-session', s, at);
    else if (!agentSession?.externalSessionId) conversationIdTail = without('unknown', 'no-external-session', s, at);
    else conversationIdTail = available(agentSession.externalSessionId.slice(-8), s, at);

    return {
      name: available(record.name, s, at),
      agentType: available(record.agentType, s, at),
      status: available(record.status, s, at),
      workingDirectory: available(record.workingDirectory, s, at),
      startupMode,
      createdAt: available(record.createdAt, s, at),
      updatedAt: available(record.updatedAt, s, at),
      lastActiveAt: record.lastActiveAt === null ? without('unknown', 'not-recorded', s, at) : available(record.lastActiveAt, s, at),
      conversationIdTail,
      tmuxSessionName: available(record.tmuxSessionName, s, at),
    };
  }

  private failedSession(reason: FailureReason, at: number): InspectorSessionFacts {
    const f = <T>(): Field<T> => without('error', reason, 'database', at);
    return {
      name: f(), agentType: f(), status: f(), workingDirectory: f(), startupMode: f(), createdAt: f(),
      updatedAt: f(), lastActiveAt: f(), conversationIdTail: f(), tmuxSessionName: f(),
    };
  }

  // -------------------------------------------------------------------------
  // tmux (real observation; never derived from the TermHub status)
  // -------------------------------------------------------------------------

  private async readTmux(record: SessionRecord): Promise<InspectorTmuxFacts> {
    const s = 'tmux' as const;
    let details: TmuxSessionDetails;
    try {
      details = await this.deps.terminal.getSessionInfo(record.tmuxSessionName);
    } catch (error) {
      const at = this.now();
      if (error instanceof SessionNotFoundError) {
        const missing = <T>(): Field<T> => without('unavailable', 'tmux-session-missing', s, at);
        return {
          presence: available('session-missing', s, at),
          pane: missing(), activityAt: missing(), attachedClients: missing(), size: missing(),
        };
      }
      if (error instanceof TmuxNotFoundError || !(error instanceof SessionNotManagedError)) {
        const down = <T>(): Field<T> => without('unavailable', 'tmux-unavailable', s, at);
        return { presence: down(), pane: down(), activityAt: down(), attachedClients: down(), size: down() };
      }
      throw error; // not a managed name: reported as an internal error of this group
    }
    const at = this.now();
    return {
      presence: available('session-exists', s, at),
      pane: available({ pid: details.panePid, foregroundCommand: details.paneCurrentCommand, exited: details.paneDead }, s, at),
      activityAt: available(details.activityAt, s, at),
      attachedClients: available(details.attachedClients, s, at),
      size: available({ width: details.width, height: details.height }, s, at),
    };
  }

  private failedTmux(reason: FailureReason, at: number): InspectorTmuxFacts {
    const f = <T>(): Field<T> => without('error', reason, 'tmux', at);
    return { presence: f(), pane: f(), activityAt: f(), attachedClients: f(), size: f() };
  }

  // -------------------------------------------------------------------------
  // agent detection
  // -------------------------------------------------------------------------

  private async readAgent(record: SessionRecord, refresh: boolean): Promise<InspectorAgentFacts> {
    const s = 'agent-detection' as const;
    if (record.agentType === 'shell') return { installation: without('unsupported', 'shell-session', s, this.now()) };
    const infos: readonly AgentInfo[] = await this.deps.agents.list(refresh ? { refresh: true } : {});
    const at = this.now();
    const info = infos.find((candidate) => candidate.agentType === record.agentType);
    if (!info || info.status === 'error') return { installation: without('error', 'agent-detection-error', s, at) };
    if (info.status === 'missing') return { installation: without('unavailable', 'agent-missing', s, at) };
    if (info.status === 'unsupported') return { installation: without('unsupported', 'agent-unsupported', s, at) };
    const installation: AgentInstallation = { status: info.status, version: info.version, path: info.path };
    return { installation: available(installation, s, at) };
  }

  private failedAgent(reason: FailureReason, at: number): InspectorAgentFacts {
    return { installation: without('error', reason, 'agent-detection', at) };
  }

  // -------------------------------------------------------------------------
  // git (summary only; the file list is dropped)
  // -------------------------------------------------------------------------

  private async readGit(sessionId: string): Promise<InspectorGitFacts> {
    const s = 'git' as const;
    const status: GitStatus = await this.deps.git.status({ sessionId });
    const at = this.now();
    switch (status.state) {
      case 'repository':
        return {
          status: available(
            { branch: status.branch, detached: status.detached, clean: status.clean, counts: { ...status.counts } },
            s,
            at,
          ),
        };
      case 'not-repository':
        return { status: without('unavailable', 'not-a-repository', s, at) };
      case 'missing':
        return { status: without('unavailable', 'directory-missing', s, at) };
      case 'unavailable':
        return { status: without('unavailable', 'git-unavailable', s, at) };
      case 'error':
        return { status: without('error', 'internal', s, at) };
    }
  }

  private failedGit(reason: FailureReason, at: number): InspectorGitFacts {
    return { status: without('error', reason, 'git', at) };
  }

  // -------------------------------------------------------------------------
  // usage (counts only; the context limit is never claimed)
  // -------------------------------------------------------------------------

  private async readUsage(record: SessionRecord): Promise<InspectorUsageFacts> {
    const s = 'claude-transcript' as const;
    if (record.agentType === 'shell') {
      const at = this.now();
      return {
        usedTokens: without('unsupported', 'shell-session', 'database', at),
        contextLimit: without('unsupported', 'shell-session', 'database', at),
      };
    }
    if (record.agentType !== 'claude-code') {
      const at = this.now();
      return {
        usedTokens: without('unsupported', 'not-claude-code', 'database', at),
        contextLimit: without('unsupported', 'not-claude-code', 'database', at),
      };
    }
    const status: ClaudeUsageStatus = await this.deps.claudeUsage.status({ sessionId: record.id });
    const at = this.now();
    if (status.available) {
      return {
        usedTokens: available(status.usedTokens, s, at),
        contextLimit: without('unknown', 'limit-not-verified', s, at),
      };
    }
    switch (status.reason) {
      case 'not-claude-code':
        return this.unreadableUsage('unsupported', 'not-claude-code', at);
      case 'no-external-session':
        return this.unreadableUsage('unknown', 'no-external-session', at);
      case 'not-found':
        return this.unreadableUsage('unavailable', 'transcript-not-found', at);
      case 'error':
        return this.unreadableUsage('error', 'internal', at);
    }
  }

  /** Same reason on both fields: without a readable transcript no limit can be discussed. */
  private unreadableUsage(
    state: Exclude<Field<number>['state'], 'available'>,
    reason: FieldReason,
    at: number,
  ): InspectorUsageFacts {
    return {
      usedTokens: without(state, reason, 'claude-transcript', at),
      contextLimit: without(state === 'error' ? 'error' : 'unsupported', reason, 'claude-transcript', at),
    };
  }

  private failedUsage(reason: FailureReason, at: number): InspectorUsageFacts {
    return {
      usedTokens: without('error', reason, 'claude-transcript', at),
      contextLimit: without('error', reason, 'claude-transcript', at),
    };
  }

  // -------------------------------------------------------------------------
  // events (type + time only; payloads are never read into the snapshot)
  // -------------------------------------------------------------------------

  private readHistory(sessionId: string): Field<InspectorEvent[]> {
    const db = requireDatabase(this.deps.database);
    const records: SessionEventRecord[] = db.sessions.listEvents(sessionId, INSPECTOR_EVENTS_LIMIT);
    const events: InspectorEvent[] = [];
    for (const record of records) {
      if (!EVENT_TYPES.has(record.eventType)) continue;
      events.push({ type: record.eventType, at: record.createdAt });
    }
    return available(events, 'session-events', this.now());
  }

  private failedHistory(reason: FailureReason, at: number): Field<InspectorEvent[]> {
    return without('error', reason, 'session-events', at);
  }
}
