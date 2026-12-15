import { INSPECTOR_REFRESH_INTERVAL_MS } from '@termhub/shared/constants';
import {
  FIELD_REASONS,
  FIELD_SOURCES,
  FIELD_STATES,
  INSPECTOR_NOTICES,
  SESSION_EVENT_TYPES,
  type Field,
  type InspectorSnapshot,
} from '@termhub/shared/inspector';
import { describe, expect, it } from 'vitest';

import {
  INSPECTOR_STALE_AFTER_MS,
  SECTION_IDS,
  STATE_VARIANT,
  commandsAgentFor,
  isStale,
  loadedSkillsCount,
  sectionFields,
  sectionStale,
  sectionTiming,
} from './inspector-display';
import { MESSAGES } from './i18n/messages';

const ok = <T>(value: T, checkedAt = 1000, source: Field<T>['source'] = 'database'): Field<T> => ({
  state: 'available',
  value,
  source,
  checkedAt,
});

function snapshot(): InspectorSnapshot {
  return {
    sessionId: 's',
    checkedAt: 1000,
    session: {
      name: ok('n'),
      agentType: ok('shell'),
      status: ok('running'),
      workingDirectory: ok('/x'),
      startupMode: ok('shell'),
      createdAt: ok(1),
      updatedAt: ok(2),
      lastActiveAt: ok(3),
      conversationIdTail: { state: 'unknown', reason: 'no-external-session', source: 'database', checkedAt: 1000 },
      tmuxSessionName: ok('t'),
    },
    tmux: {
      presence: ok('session-exists', 1000, 'tmux'),
      pane: ok({ pid: 1, foregroundCommand: 'zsh', exited: false }, 1000, 'tmux'),
      activityAt: ok(1, 1000, 'tmux'),
      attachedClients: ok(1, 1000, 'tmux'),
      size: ok({ width: 80, height: 24 }, 1000, 'tmux'),
    },
    agent: { installation: { state: 'unsupported', reason: 'shell-session', source: 'agent-detection', checkedAt: 1000 } },
    git: { status: { state: 'unavailable', reason: 'not-a-repository', source: 'git', checkedAt: 1000 } },
    usage: {
      usedTokens: { state: 'unsupported', reason: 'shell-session', source: 'claude-transcript', checkedAt: 1000 },
      contextLimit: { state: 'unknown', reason: 'limit-not-verified', source: 'claude-transcript', checkedAt: 1000 },
    },
    history: ok([], 1000, 'session-events'),
    notices: [],
  };
}

describe('inspector display', () => {
  it('marks a field stale only after the contract interval count', () => {
    expect(INSPECTOR_STALE_AFTER_MS).toBe(2 * INSPECTOR_REFRESH_INTERVAL_MS);
    expect(isStale(1000, 1000 + INSPECTOR_STALE_AFTER_MS)).toBe(false);
    expect(isStale(1000, 1000 + INSPECTOR_STALE_AFTER_MS + 1)).toBe(true);
  });

  it('covers every field of the snapshot in the sections', () => {
    const s = snapshot();
    expect(SECTION_IDS.flatMap((id) => sectionFields(s, id))).toHaveLength(10 + 5 + 1 + 1 + 2 + 1);
  });

  it('computes section timing and staleness', () => {
    const s = snapshot();
    const process = sectionTiming(sectionFields(s, 'process'));
    expect(process).toMatchObject({ sources: ['tmux'], checkedAt: 1000, mixed: false });
    const session = sectionTiming(sectionFields(s, 'session'));
    expect(session.mixed).toBe(false);
    const usage = sectionTiming([ok(1, 1000, 'tmux'), ok(1, 2000, 'git')]);
    expect(usage.mixed).toBe(true);
    expect(usage.checkedAt).toBeNull();
    expect(usage.oldest).toBe(1000);
    expect(sectionStale([ok(1, 1000)], 1000 + INSPECTOR_STALE_AFTER_MS + 1, false)).toBe(true);
    expect(sectionStale([ok(1, 1000)], 1001, false)).toBe(false);
    expect(sectionStale([ok(1, 1000)], 1001, true)).toBe(true);
  });

  it('gives each state its own badge look', () => {
    expect(new Set(FIELD_STATES.map((s) => STATE_VARIANT[s])).size).toBe(FIELD_STATES.length);
  });

  it('selects a commands catalog only for Claude Code and Codex', () => {
    expect(commandsAgentFor('claude-code')).toBe('claude-code');
    expect(commandsAgentFor('codex')).toBe('codex');
    expect(commandsAgentFor('shell')).toBeNull();
    expect(commandsAgentFor(null)).toBeNull();
  });

  it('reports a skills count only from an already loaded listing', () => {
    expect(loadedSkillsCount({}, 'p')).toBeNull();
    expect(loadedSkillsCount({ p: { data: null } }, 'p')).toBeNull();
    expect(loadedSkillsCount({ p: { data: { entries: [1, 2, 3] } } }, 'p')).toBe(3);
  });
});

describe('inspector messages', () => {
  const languages = ['en', 'fr'] as const;

  it('labels every reason, source, state, notice and event type in both languages', () => {
    for (const lang of languages) {
      const m = MESSAGES[lang].inspector;
      for (const r of FIELD_REASONS) expect(m.reasons[r]?.trim(), `${lang} reason ${r}`).toBeTruthy();
      for (const s of FIELD_SOURCES) expect(m.sources[s]?.trim(), `${lang} source ${s}`).toBeTruthy();
      for (const s of FIELD_STATES) expect(m.states[s]?.trim(), `${lang} state ${s}`).toBeTruthy();
      for (const n of INSPECTOR_NOTICES) expect(m.notices.items[n]?.trim(), `${lang} notice ${n}`).toBeTruthy();
      for (const t of SESSION_EVENT_TYPES) expect(m.values.events.types[t]?.trim(), `${lang} event ${t}`).toBeTruthy();
    }
  });

  it('never claims what an agent is doing (forbidden words, en + fr)', () => {
    const forbidden = [
      'working',
      'idle',
      'thinking',
      'responding',
      'healthy',
      'coherent',
      'travaille',
      'répond',
      'inactif',
      'en cours de réflexion',
      'cohérent',
    ];
    const texts: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') texts.push(value);
      else if (typeof value === 'function') texts.push(String((value as (...a: unknown[]) => unknown)('x', 2, 3, 4)));
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    for (const lang of languages) walk(MESSAGES[lang].inspector);
    expect(texts.length).toBeGreaterThan(100);
    for (const text of texts) {
      for (const word of forbidden) expect(text.toLowerCase(), `"${text}" contains "${word}"`).not.toContain(word);
    }
  });

  it('keeps the binding wording of the tmux observations', () => {
    const en = MESSAGES.en.inspector;
    expect(en.reasons['tmux-unavailable']).toBe('tmux could not be checked.');
    expect(en.reasons['tmux-unavailable'].toLowerCase()).not.toContain('missing');
    expect(en.reasons['tmux-session-missing']).toBe('tmux has no such session.');
    expect(en.reasons['pane-exited']).toContain('has exited (pane kept)');
    expect(en.reasons['limit-not-verified']).toBe('not verified');
    expect(en.values.status.running).toBe('Client attached');
    expect(en.fields.activity).toBe('Last terminal activity');
    expect(en.values.installation.version('1.0')).toContain('installed now');
    expect(en.notices.items['agent-version-is-current-install']).toContain('may differ');
    for (const lang of languages) {
      const m = MESSAGES[lang].inspector;
      expect(m.reasons['tmux-unavailable']).not.toBe(m.reasons['tmux-session-missing']);
      expect(m.values.limit(1)).not.toMatch(/200\s?000|%/);
    }
  });
});
