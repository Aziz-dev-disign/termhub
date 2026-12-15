import { describe, expect, it, vi } from 'vitest';

import { applyPaletteEffect, decidePaletteEffect, type PaletteRunDeps, type PaletteRunItem } from './palette-run';

const command = { kind: 'agent-command', id: 'cc.opt.add-dir', name: '--add-dir', fields: [], agent: 'claude-code', syntax: '--add-dir <path>' } as PaletteRunItem;
const skill = { kind: 'skill', id: 'k', name: 'deploy', fields: [], skillKey: 'claude-code|claude-skill|/p', skillScope: 'project' } as PaletteRunItem;
const globalSkill = { ...skill, skillScope: 'user' } as PaletteRunItem;
const section = { kind: 'settings-section', id: 'terminal', name: 'Terminal', fields: [], sectionId: 'terminal' } as PaletteRunItem;

describe('decidePaletteEffect', () => {
  it('agent command: Enter opens the sheet, Alt+Enter copies the verbatim syntax', () => {
    expect(decidePaletteEffect(command, false)).toEqual({ type: 'open-command', agent: 'claude-code', id: 'cc.opt.add-dir' });
    expect(decidePaletteEffect(command, true)).toEqual({ type: 'copy', text: '--add-dir <path>' });
  });

  it('skill: Enter opens the sheet, Alt+Enter does nothing', () => {
    expect(decidePaletteEffect(skill, false)).toEqual({ type: 'open-skill', key: 'claude-code|claude-skill|/p', name: 'deploy', skillScope: 'project' });
    expect(decidePaletteEffect(skill, true)).toEqual({ type: 'noop' });
  });

  it('settings section: Enter opens it, Alt+Enter does nothing', () => {
    expect(decidePaletteEffect(section, false)).toEqual({ type: 'open-settings', section: 'terminal' });
    expect(decidePaletteEffect(section, true)).toEqual({ type: 'noop' });
  });

  it('existing kinds keep their own behaviour, Enter and Alt+Enter', () => {
    for (const kind of ['session', 'unlinked', 'project', 'action'] as const) {
      const item = { kind, id: 'x', name: 'x', fields: [] } as PaletteRunItem;
      expect(decidePaletteEffect(item, false)).toEqual({ type: 'existing' });
      expect(decidePaletteEffect(item, true)).toEqual({ type: 'existing' });
    }
  });

  it('never yields an effect other than navigate / copy / noop for the new kinds', () => {
    const allowed = new Set(['open-command', 'copy', 'open-skill', 'open-settings', 'noop']);
    for (const item of [command, skill, section]) for (const alt of [false, true]) expect(allowed.has(decidePaletteEffect(item, alt).type)).toBe(true);
  });
});

function deps(over: Partial<{ choice: 'project' | 'global'; project: string | null; copyOk: boolean }> = {}) {
  const calls: string[] = [];
  const log = (name: string) => (...args: unknown[]) => void calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(',')})`);
  let choice = over.choice ?? 'project';
  const d: PaletteRunDeps = {
    commands: { setAgent: log('setAgent'), clearFilters: log('clearFilters'), select: log('select') },
    skills: {
      getScopeChoice: () => choice,
      setScopeChoice: (c) => {
        choice = c;
        calls.push(`setScopeChoice(${JSON.stringify(c)})`);
      },
      clearFilters: log('skills.clearFilters'),
      setQuery: log('setQuery'),
      select: log('skills.select'),
    },
    selectedProjectId: over.project === undefined ? 'P' : over.project,
    ui: { openAgents: log('openAgents'), openSettings: log('openSettings') },
    copy: vi.fn((text: string) => {
      calls.push(`copy(${JSON.stringify(text)})`);
      return over.copyOk ?? true;
    }),
  };
  return { d, calls };
}

describe('applyPaletteEffect', () => {
  it('open-command: agent, filters cleared, selection, then the Commands view', () => {
    const { d, calls } = deps();
    expect(applyPaletteEffect({ type: 'open-command', agent: 'codex', id: 'cx.opt.add-dir' }, d)).toBe(true);
    expect(calls).toEqual(['setAgent("codex")', 'clearFilters("codex")', 'select("codex","cx.opt.add-dir")', 'openAgents("commands")']);
  });

  it('copy: only the clipboard, verbatim; failure is reported', () => {
    const ok = deps();
    expect(applyPaletteEffect({ type: 'copy', text: '/compact [x]' }, ok.d)).toBe(true);
    expect(ok.calls).toEqual(['copy("/compact [x]")']);
    const ko = deps({ copyOk: false });
    expect(applyPaletteEffect({ type: 'copy', text: '--x' }, ko.d)).toBe(false);
    expect(ko.calls).toEqual(['copy("--x")']);
  });

  it('open-skill (project skill): forces the project scope, filters cleared, selection in that scope', () => {
    const { d, calls } = deps({ choice: 'global' });
    applyPaletteEffect({ type: 'open-skill', key: 'K', name: 'deploy', skillScope: 'project' }, d);
    expect(calls).toEqual(['setScopeChoice("project")', 'skills.clearFilters()', 'setQuery("deploy")', 'skills.select("P","K")', 'openAgents("skills")']);
  });

  it('open-skill (global skill): the scope choice is left alone', () => {
    const { d, calls } = deps({ choice: 'global' });
    applyPaletteEffect({ type: 'open-skill', key: 'K', name: 'deploy', skillScope: 'user' }, d);
    expect(calls).toEqual(['skills.clearFilters()', 'setQuery("deploy")', 'skills.select(null,"K")', 'openAgents("skills")']);
    expect(decidePaletteEffect(globalSkill, false).type).toBe('open-skill');
  });

  it('open-skill without a selected project selects in the global scope', () => {
    const { d, calls } = deps({ project: null });
    applyPaletteEffect({ type: 'open-skill', key: 'K', name: 'deploy', skillScope: 'project' }, d);
    expect(calls).toContain('skills.select(null,"K")');
    expect(calls).not.toContain('setScopeChoice("project")');
  });

  it('open-settings and noop', () => {
    const { d, calls } = deps();
    applyPaletteEffect({ type: 'open-settings', section: 'agents' }, d);
    applyPaletteEffect({ type: 'noop' }, d);
    expect(calls).toEqual(['openSettings("agents")']);
  });
});
