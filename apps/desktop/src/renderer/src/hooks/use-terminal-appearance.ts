import { useMemo } from 'react';
import type { ResolvedTerminalAppearance, TerminalBehavior, TerminalTheme } from '@termhub/shared';

import { resolveTerminalAppearance, resolveTerminalTheme } from '@renderer/lib/appearance-contract';
import { useAppearanceStore } from '@renderer/stores/appearance-store';
import { useSessionsStore } from '@renderer/stores/sessions-store';

export interface EffectiveTerminalAppearance {
  resolved: ResolvedTerminalAppearance;
  theme: TerminalTheme;
  behavior: TerminalBehavior;
}

/**
 * Effective terminal appearance of a TermHub session (Session > Project >
 * Global, per property) plus the global behavior. `sessionId` null (an
 * unknown tmux session, a pane without record) resolves to the global look.
 */
export function useTerminalAppearance(sessionId: string | null): EffectiveTerminalAppearance {
  const projectId = useSessionsStore((s) =>
    sessionId === null ? null : (s.sessions.find((session) => session.id === sessionId)?.projectId ?? null),
  );
  const global = useAppearanceStore((s) => s.state.global);
  const behavior = useAppearanceStore((s) => s.state.behavior);
  const customThemes = useAppearanceStore((s) => s.state.customThemes);
  const projectOverrides = useAppearanceStore((s) => (projectId ? s.state.projectOverrides[projectId] : undefined));
  const sessionOverrides = useAppearanceStore((s) => (sessionId ? s.state.sessionOverrides[sessionId] : undefined));

  return useMemo(() => {
    const resolved = resolveTerminalAppearance(global, projectOverrides, sessionOverrides);
    return { resolved, theme: resolveTerminalTheme(resolved.value.themeId, customThemes), behavior };
  }, [global, projectOverrides, sessionOverrides, customThemes, behavior]);
}
