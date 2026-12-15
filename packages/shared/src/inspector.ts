/**
 * Agent Intelligence phase 4 — Agent Inspector (frozen contract, Tech Lead).
 *
 * A per-session, read-only aggregation of what TermHub already knows. Rule of
 * the module: no assumption presented as a certainty. Every datum is a
 * `Field` that ALWAYS carries its state, its source and its `checkedAt`, even
 * when it is unknown, unsupported, unavailable or in error. Values are
 * technical observations ("the pane's foreground command is `node`"), never
 * conclusions ("the agent is working"). Nothing here can write, send keys,
 * kill, or run anything: the only request is `{ sessionId, refresh? }`.
 */
import { z } from 'zod';

import type { AgentType, SessionStatus } from './ipc';

/** Mirrors `AgentInfo.status` (Phase 5 detection). */
export type AgentStatus = 'available' | 'missing' | 'unsupported' | 'error';

// ---------------------------------------------------------------------------
// Field
// ---------------------------------------------------------------------------

export const FIELD_STATES = ['available', 'unknown', 'unsupported', 'unavailable', 'error'] as const;
export type FieldState = (typeof FIELD_STATES)[number];

/**
 * Where a value comes from. Closed vocabulary (translated by the Renderer):
 * - database: the TermHub session record;
 * - tmux: a live read of the dedicated tmux server;
 * - agent-detection: the cached Phase 5 detection of the installed CLI;
 * - git: the read-only Git status of the session's working directory;
 * - claude-transcript: the token count of the Claude Code transcript (counts only);
 * - session-events: the event log (types and times only).
 */
export const FIELD_SOURCES = ['database', 'tmux', 'agent-detection', 'git', 'claude-transcript', 'session-events'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];

/**
 * Why a field has no value. Closed vocabulary: never free text from an
 * external source.
 */
export const FIELD_REASONS = [
  'not-recorded', // the record has no such value (e.g. never active, no conversation id yet)
  'shell-session', // the session runs a plain shell: no agent-specific data exists
  'not-claude-code', // the datum exists for Claude Code only
  'no-external-session', // no valid external conversation id recorded
  'transcript-not-found',
  'limit-not-verified', // a context limit exists but is not verified for this context
  'tmux-unavailable', // the tmux server/binary cannot be queried (says nothing about the session)
  'tmux-session-missing', // tmux answered and has no such session
  'pane-exited', // the session exists but its pane's process has exited
  'agent-missing', // the agent's CLI was not detected on this Mac
  'agent-unsupported',
  'agent-detection-error',
  'directory-missing',
  'not-a-repository',
  'git-unavailable',
  'timeout',
  'internal',
] as const;
export type FieldReason = (typeof FIELD_REASONS)[number];

export type Field<T> =
  | { state: 'available'; value: T; source: FieldSource; checkedAt: number }
  | { state: Exclude<FieldState, 'available'>; reason: FieldReason; source: FieldSource; checkedAt: number };

// ---------------------------------------------------------------------------
// Facts (grouped by source; one failing source never invalidates another)
// ---------------------------------------------------------------------------

export type StartupMode = 'shell' | 'command';

/** TermHub's own record. The command line of a custom startup is NEVER exposed. */
export interface InspectorSessionFacts {
  name: Field<string>;
  agentType: Field<AgentType>;
  /** The recorded status. 'running' only means a client is attached. */
  status: Field<SessionStatus>;
  workingDirectory: Field<string>;
  startupMode: Field<StartupMode>;
  createdAt: Field<number>;
  updatedAt: Field<number>;
  lastActiveAt: Field<number>;
  /** Last 8 characters of the external conversation id only; never the full id. */
  conversationIdTail: Field<string>;
  /** The TermHub id, the tmux session name and the conversation are three identities. */
  tmuxSessionName: Field<string>;
}

/**
 * Observed from tmux itself, never inferred from the TermHub status.
 * - presence `session-missing` = tmux answered and has no such session;
 * - `tmux-unavailable` = tmux could not be queried (unknown, NOT missing);
 * - `pane.value.exited` = the session exists, its pane is kept, its process ended.
 */
export type TmuxPresence = 'session-exists' | 'session-missing';
export interface TmuxPaneObservation {
  pid: number;
  /** tmux `pane_current_command`: the foreground process name. An observation only. */
  foregroundCommand: string;
  exited: boolean;
}
export interface InspectorTmuxFacts {
  presence: Field<TmuxPresence>;
  pane: Field<TmuxPaneObservation>;
  /** tmux `session_activity`: last terminal activity (output or input). NOT the agent's last response. */
  activityAt: Field<number>;
  attachedClients: Field<number>;
  size: Field<{ width: number; height: number }>;
}

/** The CLI installed NOW (cached detection), not the one used at launch (not recorded). */
export interface AgentInstallation {
  status: AgentStatus;
  version: string | null;
  path: string | null;
}
export interface InspectorAgentFacts {
  installation: Field<AgentInstallation>;
}

export interface InspectorGitSummary {
  branch: string | null;
  detached: boolean;
  clean: boolean;
  counts: { changed: number; staged: number; unstaged: number; untracked: number; conflicted: number };
  /** Cheap, read-only. Changes are never attributed to the agent. */
}
export interface InspectorGitFacts {
  status: Field<InspectorGitSummary>;
}

export interface InspectorUsageFacts {
  /** Input + cache tokens of the latest assistant turn in the transcript. Counts only. */
  usedTokens: Field<number>;
  /** Available only when verified for the concerned context; otherwise `unknown`. */
  contextLimit: Field<number>;
}

export const SESSION_EVENT_TYPES = ['created', 'adopted', 'renamed', 'stopped', 'exited', 'lost', 'restarted', 'error'] as const;
export type InspectorEventType = (typeof SESSION_EVENT_TYPES)[number];
export interface InspectorEvent {
  type: InspectorEventType;
  at: number;
}
export const INSPECTOR_EVENTS_LIMIT = 20;

/** Standing limits of the view, as closed codes (texts live in the Renderer). */
export const INSPECTOR_NOTICES = [
  'agent-version-is-current-install',
  'running-means-client-attached',
  'activity-is-terminal-activity',
  'observations-are-point-in-time',
] as const;
export type InspectorNotice = (typeof INSPECTOR_NOTICES)[number];

export interface InspectorSnapshot {
  /** TermHub session id (identity 1 of 3: TermHub / tmux / agent conversation). */
  sessionId: string;
  checkedAt: number;
  session: InspectorSessionFacts;
  tmux: InspectorTmuxFacts;
  agent: InspectorAgentFacts;
  git: InspectorGitFacts;
  usage: InspectorUsageFacts;
  history: Field<InspectorEvent[]>;
  notices: InspectorNotice[];
}

// ---------------------------------------------------------------------------
// Request (the only input: an id)
// ---------------------------------------------------------------------------

/**
 * `refresh` re-runs the agent detection (like Settings > Agents); the other
 * sources are always read live (with their own short caches). Never a path,
 * a command or a tmux name.
 */
export const InspectorSnapshotRequestSchema = z.strictObject({
  sessionId: z.uuid(),
  refresh: z.boolean().optional(),
});
export type InspectorSnapshotRequest = z.infer<typeof InspectorSnapshotRequestSchema>;

/** A field older than this many refresh intervals is shown as stale. */
export const INSPECTOR_STALE_AFTER_INTERVALS = 2;
