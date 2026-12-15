import type { AgentType } from '@termhub/shared';
import { INSPECTOR_REFRESH_INTERVAL_MS } from '@termhub/shared/constants';
import {
  INSPECTOR_STALE_AFTER_INTERVALS,
  type Field,
  type FieldSource,
  type FieldState,
  type InspectorSnapshot,
} from '@termhub/shared/inspector';

/** Pure helpers of the Agent Inspector panel (no React, no store: unit-tested). */

/** A field read longer ago than this is shown as "may be out of date". */
export const INSPECTOR_STALE_AFTER_MS = INSPECTOR_STALE_AFTER_INTERVALS * INSPECTOR_REFRESH_INTERVAL_MS;

export function isStale(checkedAt: number, now: number): boolean {
  return now - checkedAt > INSPECTOR_STALE_AFTER_MS;
}

export const SECTION_IDS = ['session', 'process', 'agent', 'git', 'usage', 'history'] as const;
export type InspectorSectionId = (typeof SECTION_IDS)[number];

/** Badge look of a non-available state (one distinct look per state). */
export const STATE_VARIANT: Record<FieldState, 'success' | 'secondary' | 'outline' | 'warning' | 'destructive'> = {
  available: 'success',
  unknown: 'secondary',
  unsupported: 'outline',
  unavailable: 'warning',
  error: 'destructive',
};

/** Every field of a section, in display order. */
export function sectionFields(snapshot: InspectorSnapshot, id: InspectorSectionId): Field<unknown>[] {
  switch (id) {
    case 'session': {
      const s = snapshot.session;
      return [
        s.name,
        s.agentType,
        s.status,
        s.workingDirectory,
        s.startupMode,
        s.createdAt,
        s.updatedAt,
        s.lastActiveAt,
        s.conversationIdTail,
        s.tmuxSessionName,
      ];
    }
    case 'process': {
      const t = snapshot.tmux;
      return [t.presence, t.pane, t.activityAt, t.attachedClients, t.size];
    }
    case 'agent':
      return [snapshot.agent.installation];
    case 'git':
      return [snapshot.git.status];
    case 'usage':
      return [snapshot.usage.usedTokens, snapshot.usage.contextLimit];
    case 'history':
      return [snapshot.history];
  }
}

export interface SectionTiming {
  /** Sources of the section's fields (distinct, in order). */
  sources: FieldSource[];
  /** Common read time; null when the fields were read at different times. */
  checkedAt: number | null;
  /** The fields differ in time or source: each row shows its own. */
  mixed: boolean;
  /** Oldest read time of the section. */
  oldest: number;
}

export function sectionTiming(fields: readonly Field<unknown>[]): SectionTiming {
  const sources: FieldSource[] = [];
  for (const f of fields) if (!sources.includes(f.source)) sources.push(f.source);
  const times = fields.map((f) => f.checkedAt);
  const oldest = times.length ? Math.min(...times) : 0;
  const sameTime = times.every((t) => t === times[0]);
  return { sources, checkedAt: sameTime && times.length ? (times[0] ?? null) : null, mixed: !sameTime || sources.length > 1, oldest };
}

/** The section has at least one stale field (or the whole snapshot is out of date). */
export function sectionStale(fields: readonly Field<unknown>[], now: number, snapshotStale: boolean): boolean {
  return snapshotStale || fields.some((f) => isStale(f.checkedAt, now));
}

/** Catalog the session's agent selects in Agents › Commands (null: shell, nothing to select). */
export function commandsAgentFor(agentType: AgentType | null): 'claude-code' | 'codex' | null {
  return agentType === 'claude-code' || agentType === 'codex' ? agentType : null;
}

/**
 * Number of skills ALREADY indexed for a project, from what the Skills store
 * holds; null when nothing is loaded (the panel never triggers a scan).
 */
export function loadedSkillsCount(
  scopes: Readonly<Record<string, { data: { entries: readonly unknown[] } | null } | undefined>>,
  projectId: string | null,
): number | null {
  const data = scopes[projectId ?? 'global']?.data;
  return data ? data.entries.length : null;
}
