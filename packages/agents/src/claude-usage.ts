import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

/**
 * Best-effort "how much of the context window is used" indicator for a
 * Claude Code session (requested by the user 2026-12-08, Phase 11 Home
 * overview — accepted risk: this reads Claude Code's own transcript file,
 * an internal, undocumented format that may change at any Claude Code
 * update; TermHub never writes to it and never surfaces its content, only
 * the numeric totals below).
 *
 * Claude Code's default context window. Not configurable here: if a future
 * session uses a different window, the percentage would be off, but the raw
 * token counts stay accurate.
 */
export const CLAUDE_CODE_CONTEXT_WINDOW = 200_000;

/** Characters allowed in a slug segment or an external session id used as a filename. */
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Claude Code's own convention for `~/.claude/projects/<slug>`: the absolute
 * working directory with every character that is not a letter or digit
 * turned into `-` (not just `/`: a real-world check against this machine's
 * `~/.claude/projects` showed `/a/b/Foo_bar` stored as `-a-b-Foo-bar` — the
 * underscore is converted too). Not documented; inferred from the
 * directories Claude Code itself creates, and may change at any update.
 * `cwd` must be absolute.
 */
export function claudeProjectSlug(cwd: string): string | null {
  if (!cwd.startsWith('/')) return null;
  const slug = cwd.replace(/[^A-Za-z0-9]/g, '-');
  return SAFE_SEGMENT.test(slug) ? slug : null;
}

export interface ClaudeTranscriptUsage {
  /** Best-effort current context size: the latest assistant turn's input + cache tokens. */
  usedTokens: number;
}

interface RawUsage {
  input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

/** Extracts `usage` from one already-parsed JSONL transcript line, if it is an assistant message carrying one. */
export function usageFromTranscriptLine(parsed: unknown): RawUsage | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const entry = parsed as { type?: unknown; message?: unknown };
  if (entry.type !== 'assistant') return null;
  const message = entry.message;
  if (typeof message !== 'object' || message === null) return null;
  const usage = (message as { usage?: unknown }).usage;
  if (typeof usage !== 'object' || usage === null) return null;
  return usage as RawUsage;
}

function tokensOf(usage: RawUsage): number {
  const input = typeof usage.input_tokens === 'number' ? usage.input_tokens : 0;
  const cacheCreate = typeof usage.cache_creation_input_tokens === 'number' ? usage.cache_creation_input_tokens : 0;
  const cacheRead = typeof usage.cache_read_input_tokens === 'number' ? usage.cache_read_input_tokens : 0;
  return input + cacheCreate + cacheRead;
}

/**
 * Streams a Claude Code transcript (JSONL, one line per event) and keeps only
 * the LAST assistant message's usage (summing across turns would overcount:
 * cache_read_input_tokens already reflects the whole prior context). Never
 * buffers the file, never returns or logs its content — a malformed line is
 * silently skipped (the file is append-only and owned by another program).
 */
export async function readClaudeTranscriptUsage(transcriptPath: string): Promise<ClaudeTranscriptUsage | null> {
  let last: RawUsage | null = null;
  const stream = createReadStream(transcriptPath, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (line.trim().length === 0) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const usage = usageFromTranscriptLine(parsed);
      if (usage) last = usage;
    }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw cause;
  } finally {
    rl.close();
    stream.close();
  }
  return last ? { usedTokens: tokensOf(last) } : null;
}
