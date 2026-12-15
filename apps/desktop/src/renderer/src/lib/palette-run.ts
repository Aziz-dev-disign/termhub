import type { CommandAgent, SkillScope } from '@termhub/shared';

// Relative imports only: unit-tested without the `@renderer` alias.
import type { PaletteEntry } from './palette-search';
import type { SettingsSectionId } from './settings-sections';

/**
 * What Enter / Alt+Enter (and click / Alt-click) do on a Phase 5 row. Pure
 * decision (`decidePaletteEffect`) + a thin applier with injected stores.
 * Nothing here runs a command, types into a terminal or opens a URL: the
 * only effects are NAVIGATE (open a sheet / a settings section) and COPY.
 */

export type PaletteEffect =
  /** Session, unlinked, project, action: handled by the palette as before. */
  | { type: 'existing' }
  | { type: 'open-command'; agent: CommandAgent; id: string }
  | { type: 'copy'; text: string }
  | { type: 'open-skill'; key: string; name: string; skillScope: SkillScope }
  | { type: 'open-settings'; section: SettingsSectionId }
  /** Nothing happens and the palette stays open. */
  | { type: 'noop' };

/** The fields of the Phase 5 items that the decision needs (structurally typed). */
export type PaletteRunItem =
  | (PaletteEntry & { kind: 'agent-command'; agent: CommandAgent; syntax: string })
  | (PaletteEntry & { kind: 'skill'; skillKey: string; skillScope: SkillScope })
  | (PaletteEntry & { kind: 'settings-section'; sectionId: SettingsSectionId })
  | (PaletteEntry & { kind: 'session' | 'unlinked' | 'project' | 'action' });

export function decidePaletteEffect(item: PaletteRunItem, altHeld: boolean): PaletteEffect {
  switch (item.kind) {
    case 'agent-command':
      return altHeld ? { type: 'copy', text: item.syntax } : { type: 'open-command', agent: item.agent, id: item.id };
    case 'skill':
      return altHeld ? { type: 'noop' } : { type: 'open-skill', key: item.skillKey, name: item.name, skillScope: item.skillScope };
    case 'settings-section':
      return altHeld ? { type: 'noop' } : { type: 'open-settings', section: item.sectionId };
    default:
      return { type: 'existing' };
  }
}

export interface PaletteRunDeps {
  commands: {
    setAgent: (agent: CommandAgent) => void;
    clearFilters: (agent: CommandAgent) => void;
    select: (agent: CommandAgent, id: string | null) => void;
  };
  skills: {
    getScopeChoice: () => 'project' | 'global';
    setScopeChoice: (choice: 'project' | 'global') => void;
    clearFilters: () => void;
    setQuery: (query: string) => void;
    select: (projectId: string | null, key: string | null) => void;
  };
  selectedProjectId: string | null;
  ui: {
    openAgents: (sub: 'skills' | 'commands') => void;
    openSettings: (section: SettingsSectionId) => void;
  };
  /** Clipboard write: true when the copy happened. */
  copy: (text: string) => boolean;
}

/** Applies a navigation / copy effect. Returns false only when a copy failed. */
export function applyPaletteEffect(effect: PaletteEffect, deps: PaletteRunDeps): boolean {
  switch (effect.type) {
    case 'open-command': {
      // Filters and search are cleared so the entry cannot be hidden in the list.
      deps.commands.setAgent(effect.agent);
      deps.commands.clearFilters(effect.agent);
      deps.commands.select(effect.agent, effect.id);
      deps.ui.openAgents('commands');
      return true;
    }
    case 'open-skill': {
      // A project skill is only listed in the "global + project" scope.
      if (effect.skillScope === 'project' && deps.selectedProjectId !== null) deps.skills.setScopeChoice('project');
      const projectId = deps.skills.getScopeChoice() === 'project' ? deps.selectedProjectId : null;
      deps.skills.clearFilters();
      deps.skills.setQuery(effect.name);
      deps.skills.select(projectId, effect.key);
      deps.ui.openAgents('skills');
      return true;
    }
    case 'open-settings':
      deps.ui.openSettings(effect.section);
      return true;
    case 'copy':
      return deps.copy(effect.text);
    default:
      return true;
  }
}
