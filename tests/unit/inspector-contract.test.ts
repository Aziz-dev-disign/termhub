import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EventChannel, InvokeChannel } from '@termhub/shared';
import {
  FIELD_REASONS,
  FIELD_SOURCES,
  FIELD_STATES,
  INSPECTOR_EVENTS_LIMIT,
  InspectorSnapshotRequestSchema,
  type Field,
} from '@termhub/shared/inspector';

const ID = '3f0c9a52-8a43-4f0e-9d33-1b8b2f6f7a10';

describe('Agent Intelligence phase 4 — inspector contract', () => {
  it('declares a single read-only invoke channel and no event channel', () => {
    expect(InvokeChannel.InspectorSnapshot).toBe('inspector:snapshot');
    const all = [...Object.values(InvokeChannel), ...Object.values(EventChannel)].filter((c) => c.startsWith('inspector:'));
    expect(all).toEqual(['inspector:snapshot']);
    expect(Object.values(EventChannel).some((c) => c.startsWith('inspector:'))).toBe(false);
  });

  it('the preload exposes only inspector.snapshot', () => {
    const preload = readFileSync(path.join(__dirname, '../../apps/desktop/src/preload/index.ts'), 'utf8');
    const block = /\n {2}inspector: \{([\s\S]*?)\n {2}\},/.exec(preload)?.[1] ?? '';
    expect(block.match(/^\s+(\w+):/gm)?.map((s) => s.trim())).toEqual(['snapshot:']);
  });

  it('the request is an id (and an optional refresh) only', () => {
    expect(InspectorSnapshotRequestSchema.safeParse({ sessionId: ID }).success).toBe(true);
    expect(InspectorSnapshotRequestSchema.safeParse({ sessionId: ID, refresh: true }).success).toBe(true);
    for (const bad of [
      {},
      { sessionId: 'x' },
      { sessionId: ID, path: '/etc' },
      { sessionId: ID, tmuxName: 'termhub_a' },
      { sessionId: ID, command: 'ls' },
      { sessionId: ID, refresh: 'yes' },
      { sessionId: ID, extra: 1 },
      null,
      'str',
    ]) {
      expect(InspectorSnapshotRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('closed vocabularies', () => {
    expect([...FIELD_STATES]).toEqual(['available', 'unknown', 'unsupported', 'unavailable', 'error']);
    expect([...FIELD_SOURCES]).toEqual(['database', 'tmux', 'agent-detection', 'git', 'claude-transcript', 'session-events']);
    expect(FIELD_REASONS).toContain('tmux-unavailable');
    expect(FIELD_REASONS).toContain('tmux-session-missing');
    expect(FIELD_REASONS).toContain('pane-exited');
    expect(FIELD_REASONS).toContain('limit-not-verified');
    expect(INSPECTOR_EVENTS_LIMIT).toBe(20);
  });

  it('every Field variant carries a source and checkedAt (type-level and shape)', () => {
    const ok: Field<number> = { state: 'available', value: 1, source: 'tmux', checkedAt: 1 };
    const err: Field<number> = { state: 'error', reason: 'timeout', source: 'git', checkedAt: 1 };
    const unk: Field<number> = { state: 'unknown', reason: 'limit-not-verified', source: 'claude-transcript', checkedAt: 1 };
    for (const f of [ok, err, unk]) {
      expect(typeof f.source).toBe('string');
      expect(typeof f.checkedAt).toBe('number');
    }
  });

  it('the contract has no field for secrets, commands, env, output or paths of transcripts', () => {
    const src = readFileSync(path.join(__dirname, '../../packages/shared/src/inspector.ts'), 'utf8');
    // Property names only (comments may legitimately say "never exposed").
    const props = [...src.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1]!.toLowerCase());
    for (const word of ['env', 'startupcommand', 'command', 'output', 'transcriptpath', 'externalsessionid', 'helptext', 'conversationid']) {
      expect(props, word).not.toContain(word);
    }
    expect(props).toContain('conversationidtail');
  });
});
