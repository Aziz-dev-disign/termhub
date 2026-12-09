import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WORKSPACE_PREFERENCES,
  LIVE_TABS_RANGE,
  SetWorkspacePreferencesRequestSchema,
  WorkspacePreferencesSchema,
  isAgentEnabled,
} from '../../packages/shared/src';
import { LIVE_WORKSPACE_TABS } from '../../packages/shared/src/constants';

describe('workspace preferences contract', () => {
  it('defaults keep today\'s behavior', () => {
    expect(WorkspacePreferencesSchema.parse(DEFAULT_WORKSPACE_PREFERENCES)).toEqual({
      openSessionIn: 'new-tab',
      liveTabs: LIVE_WORKSPACE_TABS,
      defaultAgent: 'shell',
      enabledAgents: { 'claude-code': true, codex: true },
    });
  });

  it('live tabs stay within the client budget', () => {
    expect(LIVE_TABS_RANGE.max).toBe(LIVE_WORKSPACE_TABS);
    const set = (liveTabs: number) => SetWorkspacePreferencesRequestSchema.safeParse({ patch: { liveTabs } }).success;
    expect(set(0)).toBe(false);
    expect(set(1)).toBe(true);
    expect(set(LIVE_WORKSPACE_TABS)).toBe(true);
    expect(set(LIVE_WORKSPACE_TABS + 1)).toBe(false);
    expect(set(2.5)).toBe(false);
  });

  it('patches are partial and strict; the shell cannot be disabled', () => {
    expect(SetWorkspacePreferencesRequestSchema.safeParse({ patch: { enabledAgents: { codex: false } } }).success).toBe(true);
    expect(SetWorkspacePreferencesRequestSchema.safeParse({ patch: { enabledAgents: { shell: false } } }).success).toBe(false);
    expect(SetWorkspacePreferencesRequestSchema.safeParse({ patch: { defaultAgent: 'gemini' } }).success).toBe(false);
    expect(SetWorkspacePreferencesRequestSchema.safeParse({ patch: { executablePath: '/bin/sh' } }).success).toBe(false);
  });

  it('isAgentEnabled', () => {
    const prefs = { ...DEFAULT_WORKSPACE_PREFERENCES, enabledAgents: { 'claude-code': false, codex: true } };
    expect(isAgentEnabled(prefs, 'shell')).toBe(true);
    expect(isAgentEnabled(prefs, 'claude-code')).toBe(false);
    expect(isAgentEnabled(prefs, 'codex')).toBe(true);
  });
});
