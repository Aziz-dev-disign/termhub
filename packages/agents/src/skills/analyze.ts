/**
 * Analysis of scanned candidates (pure): final order and ids, duplicates,
 * Claude precedence (shadowing), identical copies, change vs the previous
 * index, removed items and the merged snapshot to persist.
 */
import type {
  RemovedSkill,
  SkillAgent,
  SkillChange,
  SkillEntry,
  SkillFormat,
  SkillLocation,
  SkillScope,
} from '@termhub/shared';
import { MAX_SKILLS_ENTRIES, SKILL_INDEX_DESCRIPTION_CHARS } from '@termhub/shared/constants';
import type { SkillIndexItem, SkillRecord, SkillsIndexSnapshot } from './contract';
import { isInside } from './fsread';

/** A scanned entry before ids / cross-entry analysis. */
export interface SkillCandidate {
  entry: Omit<SkillEntry, 'id' | 'duplicateOf' | 'shadowedBy' | 'identicalTo' | 'change'>;
  absolutePath: string;
  confinementRoot: string;
  dev: number;
  ino: number;
  /** `size:sha256` of the bytes read, null when not read. */
  contentKey: string | null;
}

const AGENT_ORDER: readonly SkillAgent[] = ['claude-code', 'codex'];
const SCOPE_ORDER: readonly SkillScope[] = ['enterprise', 'user', 'synced', 'project', 'admin', 'system'];
const FORMAT_ORDER: readonly SkillFormat[] = ['claude-skill', 'claude-command', 'agent-skill'];

/** Claude Code precedence (lower wins): enterprise > user > project. */
const CLAUDE_SCOPE_RANK: Partial<Record<SkillScope, number>> = { enterprise: 0, user: 1, synced: 1, project: 2 };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareCandidates(a: SkillCandidate, b: SkillCandidate): number {
  return (
    AGENT_ORDER.indexOf(a.entry.agent) - AGENT_ORDER.indexOf(b.entry.agent) ||
    SCOPE_ORDER.indexOf(a.entry.scope) - SCOPE_ORDER.indexOf(b.entry.scope) ||
    FORMAT_ORDER.indexOf(a.entry.format) - FORMAT_ORDER.indexOf(b.entry.format) ||
    compareText(a.entry.name, b.entry.name) ||
    compareText(a.entry.path, b.entry.path)
  );
}

export function indexKey(agent: SkillAgent, format: SkillFormat, realFile: string): string {
  return `${agent}|${format}|${realFile}`;
}

function claudeRank(entry: Pick<SkillEntry, 'scope' | 'format'>): number {
  const scope = CLAUDE_SCOPE_RANK[entry.scope] ?? 3;
  return scope * 2 + (entry.format === 'claude-skill' ? 0 : 1);
}

/** Sorts candidates, assigns `k<index>` ids and fills duplicates / shadowing / identical copies. */
export function buildRecords(candidates: readonly SkillCandidate[]): SkillRecord[] {
  const sorted = [...candidates].sort(compareCandidates);
  const records: SkillRecord[] = sorted.map((candidate, index) => ({
    entry: {
      ...candidate.entry,
      id: `k${index}`,
      duplicateOf: [],
      shadowedBy: null,
      identicalTo: [],
      change: 'new',
    },
    absolutePath: candidate.absolutePath,
    confinementRoot: candidate.confinementRoot,
    dev: candidate.dev,
    ino: candidate.ino,
  }));

  const byName = new Map<string, SkillRecord[]>();
  for (const record of records) {
    const key = `${record.entry.agent}\u0000${record.entry.invocation ?? record.entry.name}`;
    const group = byName.get(key);
    if (group) group.push(record);
    else byName.set(key, [record]);
  }
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    for (const record of group) {
      record.entry.duplicateOf = group.filter((other) => other !== record).map((other) => other.entry.id);
    }
    // Codex: duplicates are not merged, both appear (no shadowing).
    if (group[0]?.entry.agent !== 'claude-code') continue;
    const best = Math.min(...group.map((record) => claudeRank(record.entry)));
    const winner = group.find((record) => claudeRank(record.entry) === best);
    if (!winner) continue;
    for (const record of group) {
      if (claudeRank(record.entry) > best) record.entry.shadowedBy = winner.entry.id;
    }
  }

  const byContent = new Map<string, SkillRecord[]>();
  sorted.forEach((candidate, index) => {
    const record = records[index];
    if (candidate.contentKey === null || !record) return;
    const group = byContent.get(candidate.contentKey);
    if (group) group.push(record);
    else byContent.set(candidate.contentKey, [record]);
  });
  for (const group of byContent.values()) {
    if (group.length < 2) continue;
    for (const record of group) {
      record.entry.identicalTo = group.filter((other) => other !== record).map((other) => other.entry.id);
    }
  }
  return records;
}

/** Location of a scan as `analyze` needs it. */
export interface ScannedLocation {
  location: SkillLocation;
  /** realpath of the location directory, null when it does not exist. */
  realDir: string | null;
}

function itemRealPath(item: SkillIndexItem): string {
  const prefix = `${item.agent}|${item.format}|`;
  return item.key.startsWith(prefix) ? item.key.slice(prefix.length) : item.path;
}

/** Most specific scanned location holding the item (same agent / format / scope), if any. */
function locationOf(item: SkillIndexItem, locations: readonly ScannedLocation[]): ScannedLocation | null {
  let best: ScannedLocation | null = null;
  let bestLength = -1;
  const real = itemRealPath(item);
  for (const scanned of locations) {
    const { location } = scanned;
    if (location.agent !== item.agent || location.format !== item.format || location.scope !== item.scope) continue;
    const dirs = [location.path, scanned.realDir].filter((dir): dir is string => dir !== null);
    for (const dir of dirs) {
      const under = (file: string): boolean => file !== dir && isInside(dir, file);
      if ((under(item.path) || under(real)) && dir.length > bestLength) {
        best = scanned;
        bestLength = dir.length;
      }
    }
  }
  return best;
}

export interface ChangeAnalysis {
  removed: RemovedSkill[];
  snapshot: SkillsIndexSnapshot;
}

/**
 * Sets `change` on each record (by `agent|format|realpath`), lists previous
 * items not found whose location was fully scanned (`found` or `absent`), and
 * merges the snapshot: this scan's items + previous items outside its scope
 * (or in a location that could not be fully scanned).
 */
export function analyzeChanges(
  records: SkillRecord[],
  previous: SkillsIndexSnapshot | null,
  locations: readonly ScannedLocation[],
  indexedAt: number,
): ChangeAnalysis {
  const previousByKey = new Map<string, SkillIndexItem>();
  for (const item of previous?.items ?? []) previousByKey.set(item.key, item);

  const currentItems: SkillIndexItem[] = [];
  const currentKeys = new Set<string>();
  for (const record of records) {
    const { entry } = record;
    const key = indexKey(entry.agent, entry.format, record.absolutePath);
    const before = previousByKey.get(key);
    const change: SkillChange = !before ? 'new' : before.fingerprint === entry.fingerprint ? 'unchanged' : 'modified';
    entry.change = change;
    if (currentKeys.has(key)) continue;
    currentKeys.add(key);
    currentItems.push({
      key,
      agent: entry.agent,
      format: entry.format,
      scope: entry.scope,
      name: entry.name,
      description: entry.description === null ? null : entry.description.slice(0, SKILL_INDEX_DESCRIPTION_CHARS),
      path: entry.path,
      fingerprint: entry.fingerprint,
    });
  }

  const removed: RemovedSkill[] = [];
  const kept: SkillIndexItem[] = [];
  for (const item of previousByKey.values()) {
    if (currentKeys.has(item.key)) continue;
    const scanned = locationOf(item, locations);
    if (scanned && (scanned.location.state === 'found' || scanned.location.state === 'absent')) {
      removed.push({ agent: item.agent, format: item.format, scope: item.scope, name: item.name, path: item.path });
    } else {
      kept.push(item);
    }
  }

  return {
    removed,
    snapshot: { version: 1, indexedAt, items: [...currentItems, ...kept].slice(0, MAX_SKILLS_ENTRIES) },
  };
}
