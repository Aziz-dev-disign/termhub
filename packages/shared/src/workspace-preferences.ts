import { z } from 'zod';

import { LIVE_WORKSPACE_TABS } from './constants';

/**
 * Settings lot 5 — Workspace & Sessions and Agents & CLI
 * (TERMHUB_SETTINGS_PREFERENCES.md §6–§7; decisions in docs/SETTINGS_PLAN.md).
 *
 * - `openSessionIn`: where a plain click on a session (sidebar, palette,
 *   project view) opens it. ⌥-click always does the other one.
 * - `liveTabs`: how many recently shown tabs keep their terminal attached for
 *   instant switching (1…LIVE_WORKSPACE_TABS). Fewer = less memory; older
 *   tabs re-attach behind the loader when shown. Detaching never stops a
 *   tmux session.
 * - `defaultAgent`: preselected in the New session dialog (falls back to the
 *   shell when that agent is disabled or not available).
 * - `enabledAgents`: a disabled agent cannot be chosen for NEW sessions
 *   (Main refuses with AGENT_DISABLED). Existing sessions, their restart and
 *   resume are untouched; detection keeps running. The shell is always on.
 */

export const LIVE_TABS_RANGE = { min: 1, max: LIVE_WORKSPACE_TABS } as const;

export const WorkspacePreferencesSchema = z
  .object({
    openSessionIn: z.enum(['new-tab', 'current-pane']),
    liveTabs: z.number().int().min(LIVE_TABS_RANGE.min).max(LIVE_TABS_RANGE.max),
    defaultAgent: z.enum(['shell', 'claude-code', 'codex']),
    enabledAgents: z.object({ 'claude-code': z.boolean(), codex: z.boolean() }).strict(),
  })
  .strict();
export type WorkspacePreferences = z.infer<typeof WorkspacePreferencesSchema>;

/** Today's behavior (unchanged for existing users). */
export const DEFAULT_WORKSPACE_PREFERENCES: WorkspacePreferences = Object.freeze({
  openSessionIn: 'new-tab',
  liveTabs: LIVE_WORKSPACE_TABS,
  defaultAgent: 'shell',
  enabledAgents: Object.freeze({ 'claude-code': true, codex: true }),
});

/** `enabledAgents` in a patch is merged per agent. */
export const SetWorkspacePreferencesRequestSchema = z
  .object({
    patch: z
      .object({
        openSessionIn: WorkspacePreferencesSchema.shape.openSessionIn,
        liveTabs: WorkspacePreferencesSchema.shape.liveTabs,
        defaultAgent: WorkspacePreferencesSchema.shape.defaultAgent,
        enabledAgents: WorkspacePreferencesSchema.shape.enabledAgents.partial().strict(),
      })
      .partial()
      .strict(),
  })
  .strict();
export type SetWorkspacePreferencesRequest = z.infer<typeof SetWorkspacePreferencesRequestSchema>;

/** Shell is always enabled. */
export function isAgentEnabled(prefs: WorkspacePreferences, agentType: 'shell' | 'claude-code' | 'codex'): boolean {
  return agentType === 'shell' ? true : prefs.enabledAgents[agentType];
}
