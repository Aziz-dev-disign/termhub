import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EventChannel, InvokeChannel } from '@termhub/shared';
import {
  COMMAND_AVAILABILITIES,
  COMMAND_DOC_DOMAINS,
  COMMAND_EFFECTS,
  CommandsListRequestSchema,
  DOC_STATUSES,
  IN_SESSION_KINDS,
  LOCAL_STATUSES,
} from '@termhub/shared/commands';
import { MENU_COMMANDS } from '@termhub/shared/constants';

describe('Agent Intelligence phase 3 — commands contract', () => {
  it('declares a single, read-only channel', () => {
    expect(InvokeChannel.CommandsList).toBe('commands:list');
    const channels = [...Object.values(InvokeChannel), ...Object.values(EventChannel)].filter((c) => c.startsWith('commands:'));
    expect(channels).toEqual(['commands:list']);
  });

  it('the preload exposes only commands.list', () => {
    const preload = readFileSync(path.join(__dirname, '../../apps/desktop/src/preload/index.ts'), 'utf8');
    const block = /\n {2}commands: \{([\s\S]*?)\n {2}\},/.exec(preload)?.[1] ?? '';
    expect(block.match(/^\s+(\w+):/gm)?.map((s) => s.trim())).toEqual(['list:']);
  });

  it('list takes an agent id only (no command, path or URL)', () => {
    expect(CommandsListRequestSchema.safeParse({ agent: 'claude-code' }).success).toBe(true);
    expect(CommandsListRequestSchema.safeParse({ agent: 'codex', refresh: true }).success).toBe(true);
    for (const bad of [
      {},
      { agent: 'termhub' },
      { agent: 'shell' },
      { agent: '/usr/local/bin/claude' },
      { agent: 'codex', command: 'codex delete' },
      { agent: 'codex', path: '/etc' },
      { agent: 'codex', refresh: 'yes' },
    ]) {
      expect(CommandsListRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('keeps documentation and local detection as separate vocabularies', () => {
    expect(DOC_STATUSES).toEqual(['documented', 'removed', 'not-documented', 'unknown']);
    expect(LOCAL_STATUSES).toEqual(['detected-locally', 'not-detected-locally', 'agent-not-installed', 'not-checked']);
    // No availability value claims "unavailable" from local absence.
    expect(COMMAND_AVAILABILITIES).not.toContain('unavailable');
    expect(COMMAND_AVAILABILITIES).toContain('documented-not-detected');
  });

  it('uses the closed effects taxonomy and the documentation allowlist', () => {
    expect(COMMAND_EFFECTS).toEqual(['read-only', 'config', 'files', 'account', 'cloud', 'destructive', 'permissions']);
    expect(COMMAND_DOC_DOMAINS).toEqual(['code.claude.com', 'learn.chatgpt.com', 'developers.openai.com']);
    expect(IN_SESSION_KINDS).toEqual(['slash-command', 'skill', 'workflow']);
  });

  it('adds no menu command or global shortcut for the Command Center', () => {
    expect((MENU_COMMANDS as readonly string[]).some((c) => c.includes('command-center') || c === 'open-commands')).toBe(false);
  });
});
