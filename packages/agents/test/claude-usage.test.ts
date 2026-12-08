import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { claudeProjectSlug, readClaudeTranscriptUsage, usageFromTranscriptLine } from '../src/claude-usage';

describe('claudeProjectSlug', () => {
  it('turns every "/" into "-"', () => {
    expect(claudeProjectSlug('/Users/azizabdoul/Documents/termhub')).toBe('-Users-azizabdoul-Documents-termhub');
  });

  it('also turns "_", "." and other non-alphanumeric characters into "-" (verified against real ~/.claude/projects directories)', () => {
    // On disk: /Users/azizabdoul/Documents/Pro/Teli_pro -> -Users-azizabdoul-Documents-Pro-Teli-pro
    expect(claudeProjectSlug('/Users/azizabdoul/Documents/Pro/Teli_pro')).toBe('-Users-azizabdoul-Documents-Pro-Teli-pro');
    expect(claudeProjectSlug('/a/My Project (v2).app')).toBe('-a-My-Project--v2--app');
  });

  it('rejects a non-absolute path', () => {
    expect(claudeProjectSlug('relative/path')).toBeNull();
  });
});

describe('usageFromTranscriptLine', () => {
  it('reads usage off an assistant message', () => {
    const line = { type: 'assistant', message: { usage: { input_tokens: 2, cache_read_input_tokens: 1000 } } };
    expect(usageFromTranscriptLine(line)).toEqual({ input_tokens: 2, cache_read_input_tokens: 1000 });
  });

  it('ignores a non-assistant entry', () => {
    expect(usageFromTranscriptLine({ type: 'user', message: { usage: { input_tokens: 2 } } })).toBeNull();
  });

  it('ignores an assistant entry without usage', () => {
    expect(usageFromTranscriptLine({ type: 'assistant', message: {} })).toBeNull();
  });

  it('ignores a malformed value', () => {
    expect(usageFromTranscriptLine(null)).toBeNull();
    expect(usageFromTranscriptLine('not json')).toBeNull();
    expect(usageFromTranscriptLine(42)).toBeNull();
  });
});

describe('readClaudeTranscriptUsage', () => {
  let dir: string;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('returns null when the transcript file does not exist (never throws)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-claude-usage-'));
    await expect(readClaudeTranscriptUsage(join(dir, 'missing.jsonl'))).resolves.toBeNull();
  });

  it('keeps only the LAST assistant usage, never a sum across turns', async () => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-claude-usage-'));
    const file = join(dir, 'session.jsonl');
    const lines = [
      JSON.stringify({ type: 'user', message: { content: 'hi' } }),
      JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 5, cache_read_input_tokens: 1_000 } } }),
      JSON.stringify({ type: 'user', message: { content: 'again' } }),
      JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 3, cache_creation_input_tokens: 50, cache_read_input_tokens: 150_000 } } }),
      '', // a trailing blank line, as a real append-only log may have
    ].join('\n');
    writeFileSync(file, lines);

    const result = await readClaudeTranscriptUsage(file);
    expect(result).toEqual({ usedTokens: 3 + 50 + 150_000 });
  });

  it('skips a malformed line instead of failing the whole read', async () => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-claude-usage-'));
    const file = join(dir, 'session.jsonl');
    writeFileSync(
      file,
      ['not json at all', JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 7 } } })].join('\n'),
    );

    await expect(readClaudeTranscriptUsage(file)).resolves.toEqual({ usedTokens: 7 });
  });

  it('returns null for a transcript with no assistant usage at all', async () => {
    dir = mkdtempSync(join(tmpdir(), 'termhub-claude-usage-'));
    const file = join(dir, 'session.jsonl');
    writeFileSync(file, JSON.stringify({ type: 'user', message: { content: 'hi' } }));
    await expect(readClaudeTranscriptUsage(file)).resolves.toBeNull();
  });
});
