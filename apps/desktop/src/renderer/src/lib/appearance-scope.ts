import type {
  AppearanceScope,
  AppearanceState,
  ResolvedTerminalAppearance,
  TerminalAppearance,
  TerminalAppearanceKey,
  TerminalAppearanceOverrides,
} from '@termhub/shared';

import { resolveTerminalAppearance } from './appearance-contract';

/**
 * Settings lot 2: what the "Terminal appearance" panel shows for one scope
 * (pure; the panel renders it). Global edits the global appearance itself;
 * Project and Session edit overrides on top of what they inherit.
 */

export type ScopeTarget =
  | { kind: 'global' }
  | { kind: 'project'; projectId: string }
  /** `projectId`: the session's project (its overrides are inherited). */
  | { kind: 'session'; sessionId: string; projectId: string | null };

export interface ScopeView {
  scope: AppearanceScope;
  /** Overrides of this scope (`null` in Global scope, which has no overrides). */
  overrides: TerminalAppearanceOverrides | null;
  /** What this scope inherits (Global: the global appearance itself). */
  inherited: ResolvedTerminalAppearance;
  /** Effective values in this scope. */
  effective: ResolvedTerminalAppearance;
}

export function scopeView(state: AppearanceState, target: ScopeTarget): ScopeView {
  if (target.kind === 'global') {
    const resolved = resolveTerminalAppearance(state.global);
    return { scope: 'global', overrides: null, inherited: resolved, effective: resolved };
  }
  if (target.kind === 'project') {
    const overrides = state.projectOverrides[target.projectId] ?? {};
    return {
      scope: 'project',
      overrides,
      inherited: resolveTerminalAppearance(state.global),
      effective: resolveTerminalAppearance(state.global, overrides),
    };
  }
  const project = target.projectId ? state.projectOverrides[target.projectId] : undefined;
  const overrides = state.sessionOverrides[target.sessionId] ?? {};
  return {
    scope: 'session',
    overrides,
    inherited: resolveTerminalAppearance(state.global, project),
    effective: resolveTerminalAppearance(state.global, project, overrides),
  };
}

export function isOverridden(view: ScopeView, key: TerminalAppearanceKey): boolean {
  return view.overrides !== null && view.overrides[key] !== undefined;
}

export function withOverride<K extends TerminalAppearanceKey>(
  overrides: TerminalAppearanceOverrides,
  key: K,
  value: TerminalAppearance[K],
): TerminalAppearanceOverrides {
  return { ...overrides, [key]: value };
}

export function withoutOverride(
  overrides: TerminalAppearanceOverrides,
  key: TerminalAppearanceKey,
): TerminalAppearanceOverrides {
  const next = { ...overrides };
  delete next[key];
  return next;
}

export function scopeLabel(scope: AppearanceScope): string {
  return scope === 'global' ? 'Global' : scope === 'project' ? 'Project' : 'Session';
}

/** Numeric choices for a select: the presets plus the current value when it is not one of them. */
export function choicesWith(presets: readonly number[], current: number): number[] {
  return presets.includes(current) ? [...presets] : [...presets, current].sort((a, b) => a - b);
}
