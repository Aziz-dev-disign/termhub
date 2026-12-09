import { describe, expect, it } from 'vitest';
import type { AgentInfo, AgentType } from '@termhub/shared';
import { DEFAULT_WORKSPACE_PREFERENCES, type WorkspacePreferences } from '@termhub/shared/workspace-preferences';

import {
  defaultAgentFallbackReason,
  initialAgent,
  isAgentSelectable,
  openTargetFor,
  openTargetPhrase,
  optionClickHint,
} from './workspace-preferences';
import { MESSAGES } from './i18n/messages';

const en = MESSAGES.en.workspace;
const fr = MESSAGES.fr.workspace;

function agent(agentType: AgentType, status: AgentInfo['status'] = 'available'): AgentInfo {
  return {
    agentType,
    name: agentType,
    status,
    version: status === 'available' ? '1.0.0' : null,
    path: status === 'available' ? `/fake/${agentType}` : null,
    reason: status === 'available' ? null : 'not found',
    capabilities: { assignSessionId: false, continueLast: true, resumeById: true, resumePicker: true },
    docsUrl: 'https://example.invalid/docs',
  };
}

const ALL = [agent('shell'), agent('claude-code'), agent('codex')];

function prefs(patch: Partial<WorkspacePreferences> = {}): WorkspacePreferences {
  return { ...DEFAULT_WORKSPACE_PREFERENCES, ...patch };
}

describe('openTargetFor', () => {
  it('follows the setting on a plain click and inverts it with Option', () => {
    expect(openTargetFor('new-tab', false)).toBe('new-tab');
    expect(openTargetFor('new-tab', true)).toBe('current-pane');
    expect(openTargetFor('current-pane', false)).toBe('current-pane');
    expect(openTargetFor('current-pane', true)).toBe('new-tab');
  });

  it('keeps the default (today) behavior: click = new tab, ⌥-click = current pane', () => {
    expect(openTargetFor(DEFAULT_WORKSPACE_PREFERENCES.openSessionIn, false)).toBe('new-tab');
    expect(optionClickHint(DEFAULT_WORKSPACE_PREFERENCES.openSessionIn, en)).toBe('⌥-click: open in the current pane');
  });

  it('describes both values for tooltips', () => {
    expect(openTargetPhrase('current-pane', false, en)).toBe('in the current pane');
    expect(openTargetPhrase('current-pane', true, en)).toBe('in a new tab');
    expect(optionClickHint('current-pane', en)).toBe('⌥-click: open in a new tab');
    expect(optionClickHint('current-pane', fr)).toBe('⌥-clic : ouvrir dans un nouvel onglet');
  });
});

describe('isAgentSelectable', () => {
  it('needs an available detection for agents, the shell works without detection', () => {
    const p = prefs();
    expect(isAgentSelectable('shell', null, p)).toBe(true);
    expect(isAgentSelectable('claude-code', null, p)).toBe(false);
    expect(isAgentSelectable('codex', agent('codex', 'missing'), p)).toBe(false);
    expect(isAgentSelectable('codex', agent('codex'), p)).toBe(true);
  });

  it('refuses an agent disabled in Settings even when available; the shell is always enabled', () => {
    const p = prefs({ enabledAgents: { 'claude-code': false, codex: true } });
    expect(isAgentSelectable('claude-code', agent('claude-code'), p)).toBe(false);
    expect(isAgentSelectable('codex', agent('codex'), p)).toBe(true);
    expect(isAgentSelectable('shell', agent('shell'), p)).toBe(true);
  });
});

describe('initialAgent', () => {
  it('is the shell by default', () => {
    expect(initialAgent(prefs(), ALL)).toBe('shell');
  });

  it('is the default agent when enabled and available', () => {
    expect(initialAgent(prefs({ defaultAgent: 'codex' }), ALL)).toBe('codex');
    expect(initialAgent(prefs({ defaultAgent: 'claude-code' }), ALL)).toBe('claude-code');
  });

  it('falls back to the shell when the default agent is disabled, missing or not detected yet', () => {
    expect(
      initialAgent(prefs({ defaultAgent: 'codex', enabledAgents: { 'claude-code': true, codex: false } }), ALL),
    ).toBe('shell');
    expect(initialAgent(prefs({ defaultAgent: 'codex' }), [agent('shell'), agent('codex', 'missing')])).toBe('shell');
    expect(initialAgent(prefs({ defaultAgent: 'codex' }), null)).toBe('shell');
  });
});

describe('defaultAgentFallbackReason', () => {
  it('says nothing for the shell or a usable default agent, or while detection is unknown', () => {
    expect(defaultAgentFallbackReason(prefs(), ALL, 'Shell', en)).toBeNull();
    expect(defaultAgentFallbackReason(prefs({ defaultAgent: 'codex' }), ALL, 'Codex', en)).toBeNull();
    expect(defaultAgentFallbackReason(prefs({ defaultAgent: 'codex' }), null, 'Codex', en)).toBeNull();
  });

  it('explains a disabled or unavailable default agent', () => {
    expect(
      defaultAgentFallbackReason(
        prefs({ defaultAgent: 'codex', enabledAgents: { 'claude-code': true, codex: false } }),
        ALL,
        'Codex',
        en,
      ),
    ).toMatch(/Codex is disabled for new sessions/);
    expect(
      defaultAgentFallbackReason(prefs({ defaultAgent: 'codex' }), [agent('codex', 'missing')], 'Codex', en),
    ).toMatch(/Codex is not available/);
  });
});
