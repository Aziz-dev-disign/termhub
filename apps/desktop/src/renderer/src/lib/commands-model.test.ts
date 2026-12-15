import type { ResolvedCommand } from '@termhub/shared';
import { COMMAND_AVAILABILITIES, COMMAND_EFFECTS } from '@termhub/shared/commands';
import { describe, expect, it } from 'vitest';

import { explainAvailability, fullReference, isInSessionKind, matchingSkill, syntaxSegments, versionLines, warningEffects } from './commands-display';
import {
  NO_COMMANDS_FILTER,
  agentCommandView,
  buildCommandRows,
  countCommands,
  filterCommands,
  isFilteringCommands,
  termhubCommandView,
  type CommandsFilter,
} from './commands-filter';
import { MESSAGES } from './i18n/messages';
import { PALETTE_ACTIONS } from './palette-action-list';
import { buildTermHubActions } from './termhub-actions';

const en = MESSAGES.en;
const fr = MESSAGES.fr;

function resolved(over: Partial<ResolvedCommand> & Pick<ResolvedCommand, 'id' | 'name'>): ResolvedCommand {
  return {
    agent: 'claude-code',
    kind: 'cli-option',
    category: 'sessions',
    aliases: [],
    syntax: over.name,
    summary: { en: 'English summary', fr: 'Résumé français' },
    params: [],
    example: null,
    source: { url: 'https://code.claude.com/docs/en/cli-reference', section: 'CLI flags' },
    docStatus: 'documented',
    local: 'not-checked',
    localEvidence: null,
    versionCheck: 'no-constraint',
    availability: 'documented',
    minVersion: null,
    removedIn: null,
    maturity: null,
    maturitySource: null,
    conditions: [],
    effects: [],
    notes: [],
    related: [],
    ...over,
  };
}

const INSTALLED = { status: 'available', version: '2.1.345', path: '/x/claude' } as const;
const CTX = { agentLabel: 'Claude Code', verifiedOn: '15 Dec 2026', installation: INSTALLED };

const entries: ResolvedCommand[] = [
  resolved({ id: 'cc.opt.add-dir', name: '--add-dir', local: 'detected-locally', availability: 'documented-detected', effects: [{ kind: 'permissions', basis: 'documented', note: null }] }),
  resolved({ id: 'cc.opt.bare', name: '--bare', local: 'not-detected-locally', availability: 'documented-not-detected' }),
  resolved({ id: 'cc.slash.compact', name: '/compact', kind: 'slash-command', syntax: '/compact [instructions]', category: 'context' }),
  resolved({ id: 'cc.slash.vim', name: '/vim', kind: 'slash-command', docStatus: 'removed', removedIn: '2.1.92', availability: 'removed' }),
  resolved({ id: 'cc.cmd.purge', name: 'claude purge', kind: 'cli-command', effects: [{ kind: 'destructive', basis: 'documented', note: null }] }),
];
const views = entries.map((e) => agentCommandView(e, 'en'));
const filter = (over: Partial<CommandsFilter>): CommandsFilter => ({ ...NO_COMMANDS_FILTER, ...over });

describe('commands filters', () => {
  it('searches name, summary and syntax in the interface language', () => {
    expect(filterCommands(views, filter({ query: 'add-dir' })).map((v) => v.id)).toEqual(['cc.opt.add-dir']);
    expect(filterCommands(views, filter({ query: '[instructions]' })).map((v) => v.id)).toEqual(['cc.slash.compact']);
    expect(filterCommands(views, filter({ query: 'english summary' }))).toHaveLength(5);
    const fr = entries.map((e) => agentCommandView(e, 'fr'));
    expect(filterCommands(fr, filter({ query: 'résumé' }))).toHaveLength(5);
  });

  it('combines dimensions with AND, values of a dimension with OR', () => {
    const both = filter({ kinds: new Set(['cli-option', 'slash-command'] as const), effects: new Set(['permissions'] as const) });
    expect(filterCommands(views, both).map((v) => v.id)).toEqual(['cc.opt.add-dir']);
    expect(filterCommands(views, filter({ kinds: new Set(['cli-option', 'slash-command'] as const) }))).toHaveLength(4);
  });

  it('treats "effects not documented" as its own filter, never as safe', () => {
    const undocumented = filterCommands(views, filter({ effects: new Set(['undocumented'] as const) }));
    expect(undocumented.map((v) => v.id)).toEqual(['cc.opt.bare', 'cc.slash.compact', 'cc.slash.vim']);
  });

  it('hides removed / requires-newer on demand and counts what a chip would show', () => {
    expect(filterCommands(views, filter({ hideUnavailable: true })).map((v) => v.id)).not.toContain('cc.slash.vim');
    const counts = countCommands(views, filter({ kinds: new Set(['slash-command'] as const) }));
    expect(counts.kinds['cli-option']).toBe(2); // faceted: other chips ignore their own dimension
    expect(counts.availabilities.removed).toBe(1);
    expect(counts.unavailable).toBe(1);
    expect(isFilteringCommands(NO_COMMANDS_FILTER)).toBe(false);
    expect(isFilteringCommands(filter({ query: 'x' }))).toBe(true);
  });

  it('groups rows by kind', () => {
    const rows = buildCommandRows(views);
    expect(rows.filter((r) => r.type === 'group').map((r) => (r.type === 'group' ? r.kind : null))).toEqual(['cli-command', 'cli-option', 'slash-command']);
  });
});

describe('availability wording', () => {
  it('describes both dimensions separately and never calls a missing help line "unavailable"', () => {
    const e = resolved({ id: 'cc.opt.bare', name: '--bare', local: 'not-detected-locally', availability: 'documented-not-detected' });
    const x = explainAvailability(e, CTX, en.commands);
    expect(x.documentation.label).toBe(en.commands.docStatus.documented);
    expect(x.local.label).toBe(en.commands.local['not-detected-locally']);
    expect(x.local.text.toLowerCase()).toContain('not mean');
    expect(x.status.toLowerCase()).not.toContain('unavailable');
    // Any mention of "unavailable" in the explanation is a negation.
    if (/unavailable/i.test(x.statusText)) expect(x.statusText.toLowerCase()).toMatch(/not .*unavailable/);
    for (const messages of [en.commands, fr.commands]) {
      expect(messages.availability['documented-not-detected']).not.toMatch(/unavailable|indisponible/i);
    }
  });

  it('explains slash commands as not checkable (they live in the session)', () => {
    const e = resolved({ id: 'cc.slash.compact', name: '/compact', kind: 'slash-command' });
    expect(explainAvailability(e, CTX, en.commands).local.text).toBe(en.commands.localExplanations.inSession);
    expect(isInSessionKind('skill') && isInSessionKind('workflow') && isInSessionKind('slash-command')).toBe(true);
    expect(isInSessionKind('cli-command') || isInSessionKind('cli-option') || isInSessionKind('termhub-action')).toBe(false);
  });

  it('has a text for every availability and effect, in both languages', () => {
    for (const messages of [en.commands, fr.commands]) {
      for (const a of COMMAND_AVAILABILITIES) {
        expect(messages.availability[a], a).toBeTruthy();
        expect(messages.availabilityExplanations[a], a).toBeTruthy();
      }
      for (const effect of COMMAND_EFFECTS) expect(messages.effects[effect], effect).toBeTruthy();
    }
  });

  it('reports version requirements against the installed version', () => {
    const lines = versionLines({ minVersion: '2.1.300', removedIn: null, versionCheck: 'satisfied' }, INSTALLED, en.commands);
    expect(lines).toEqual(['Requires v2.1.300 or later', 'Installed: v2.1.345', en.commands.version.checks.satisfied]);
    expect(versionLines({ minVersion: null, removedIn: null, versionCheck: 'no-constraint' }, INSTALLED, en.commands)).toEqual([]);
  });

  it('warns on destructive, permissions and account effects only', () => {
    expect(warningEffects(['files', 'permissions', 'destructive'])).toEqual(['destructive', 'permissions']);
    expect(warningEffects(['read-only', 'config'])).toEqual([]);
  });
});

describe('syntax and copy', () => {
  it('highlights placeholders without changing the text', () => {
    const syntax = '/add-dir <path> [more]';
    const segments = syntaxSegments(syntax);
    expect(segments.map((s) => s.text).join('')).toBe(syntax);
    expect(segments.filter((s) => s.placeholder).map((s) => s.placeholder)).toEqual(['required', 'optional']);
  });

  it('builds a text-only reference that keeps the slash and says where to type it', () => {
    const view = agentCommandView(resolved({ id: 'cc.slash.compact', name: '/compact', kind: 'slash-command', syntax: '/compact [instructions]' }), 'en');
    const text = fullReference(view, { agentLabel: 'Claude Code', verifiedOn: '15 Dec 2026', installation: INSTALLED }, en.commands);
    expect(text.split('\n')[0]).toBe('/compact');
    expect(text).toContain('/compact [instructions]');
    expect(text).toContain(en.commands.reference.inSession('Claude Code'));
    expect(text).toContain('https://code.claude.com/docs/en/cli-reference');
  });

  it('labels a locally detected, undocumented entry as such', () => {
    const e = resolved({
      id: 'cc.local.opt.brief',
      name: '--brief',
      docStatus: 'not-documented',
      local: 'detected-locally',
      availability: 'detected-undocumented',
      summary: null,
      source: null,
      localEvidence: { from: 'option', description: 'Enable the brief tool', argument: null, experimental: false },
    });
    const view = agentCommandView(e, 'en');
    expect(view.summary).toBe('Enable the brief tool');
    const text = fullReference(view, CTX, en.commands);
    expect(text).toContain(en.commands.reference.localHelp);
    expect(text).toContain(en.commands.reference.noSource);
  });
});

describe('skills cross-reference', () => {
  const skill = { agent: 'claude-code', name: 'review', invocation: '/review' } as never;
  it('matches a Claude entry with the same name, never across agents or for CLI entries', () => {
    expect(matchingSkill({ agent: 'claude-code', kind: 'slash-command', name: '/review' }, [skill])).toBe(skill);
    expect(matchingSkill({ agent: 'codex', kind: 'slash-command', name: '/review' }, [skill])).toBeNull();
    expect(matchingSkill({ agent: 'claude-code', kind: 'cli-option', name: '--review' }, [skill])).toBeNull();
  });
});

describe('TermHub actions', () => {
  it('lists every palette action with its shortcut and description, in both languages', () => {
    for (const m of [en, fr]) {
      const actions = buildTermHubActions(m);
      expect(actions.map((a) => a.actionId)).toEqual(PALETTE_ACTIONS.map((a) => a.id));
      for (const action of actions) {
        expect(action.summary.length, action.id).toBeGreaterThan(5);
        expect(action.shortcut).toBe(PALETTE_ACTIONS.find((a) => a.id === action.actionId)?.shortcut);
      }
      const commands = actions.find((a) => a.actionId === 'open-commands');
      expect(commands?.shortcut).toBe('');
      const view = termhubCommandView(actions[0]!);
      expect(view.availability).toBe('termhub-action');
      expect(view.kind).toBe('termhub-action');
    }
  });
});
