import { homedir } from 'node:os';
import path from 'node:path';
import type { ClaudeUsageRequest, ClaudeUsageStatus } from '@termhub/shared';
import { CLAUDE_CODE_CONTEXT_WINDOW, claudeProjectSlug, readClaudeTranscriptUsage } from '@termhub/agents';
import { SessionRecordNotFoundError } from './errors';
import { requireDatabase, type DatabaseProvider } from './project-service';

export interface ClaudeUsageServiceDeps {
  database: DatabaseProvider;
  now?: () => number;
  /** Root of Claude Code's own transcript store (test-injectable). Defaults to `~/.claude/projects`. */
  claudeProjectsDir?: string;
  /** Streams a transcript file; injectable so tests never touch the real filesystem. */
  readUsage?: (transcriptPath: string) => Promise<{ usedTokens: number } | null>;
}

/**
 * Phase 11 (accepted-risk feature): best-effort "how full is the context
 * window" reading for a TermHub session's Claude Code conversation.
 *
 * - Never a path from the renderer: only a TermHub `sessionId`.
 * - Reads Claude Code's own transcript file under `~/.claude/projects/<slug>`,
 *   an internal, undocumented format. Any failure or shape mismatch produces
 *   `available: false`, never a wrong number presented as real.
 * - The transcript path is built from the session's recorded working
 *   directory and resolved + checked to still be under the Claude projects
 *   root before it is ever opened (defensive; that directory is not
 *   renderer-controlled, but the check costs nothing and catches drift).
 */
export class ClaudeUsageService {
  private readonly now: () => number;
  private readonly claudeProjectsDir: string;
  private readonly readUsage: (transcriptPath: string) => Promise<{ usedTokens: number } | null>;

  constructor(private readonly deps: ClaudeUsageServiceDeps) {
    this.now = deps.now ?? Date.now;
    this.claudeProjectsDir = deps.claudeProjectsDir ?? path.join(homedir(), '.claude', 'projects');
    this.readUsage = deps.readUsage ?? readClaudeTranscriptUsage;
  }

  async status(req: ClaudeUsageRequest): Promise<ClaudeUsageStatus> {
    const checkedAt = this.now();
    const db = requireDatabase(this.deps.database);
    const session = db.sessions.getById(req.sessionId);
    if (!session) throw new SessionRecordNotFoundError();

    const agentSession = db.agentSessions.getBySession(req.sessionId);
    if (!agentSession || agentSession.provider !== 'claude-code') {
      return { available: false, reason: 'not-claude-code', checkedAt };
    }
    if (!agentSession.externalSessionId) {
      return { available: false, reason: 'no-external-session', checkedAt };
    }

    const transcriptPath = this.resolveTranscriptPath(session.workingDirectory, agentSession.externalSessionId);
    if (!transcriptPath) {
      return { available: false, reason: 'error', checkedAt };
    }

    let usage: { usedTokens: number } | null;
    try {
      usage = await this.readUsage(transcriptPath);
    } catch {
      return { available: false, reason: 'error', checkedAt };
    }
    if (!usage) {
      return { available: false, reason: 'not-found', checkedAt };
    }

    const percent = Math.min(100, Math.round((usage.usedTokens / CLAUDE_CODE_CONTEXT_WINDOW) * 100));
    return {
      available: true,
      usedTokens: usage.usedTokens,
      contextWindow: CLAUDE_CODE_CONTEXT_WINDOW,
      percent,
      checkedAt,
    };
  }

  /** Null if the working directory or external id cannot produce a safe path under claudeProjectsDir. */
  private resolveTranscriptPath(workingDirectory: string, externalSessionId: string): string | null {
    const slug = claudeProjectSlug(workingDirectory);
    if (!slug) return null;
    const resolved = path.resolve(this.claudeProjectsDir, slug, `${externalSessionId}.jsonl`);
    const root = path.resolve(this.claudeProjectsDir) + path.sep;
    return resolved.startsWith(root) ? resolved : null;
  }
}
