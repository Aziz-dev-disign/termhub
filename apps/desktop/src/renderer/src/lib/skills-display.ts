import type { SkillContent, SkillEntry, SkillSupportingFiles, SkillWarningCode } from '@termhub/shared';

// Relative imports only: unit-tested without the `@renderer` alias.
import { skillKeyOf, type SkillKey } from './skills-filter';

/**
 * Pure display rules of the Skills Explorer (Agent Intelligence phase 2):
 * which badges a row shows, which warnings are informational, the entries
 * related to a skill, the Source text and the rendering cap. Texts live in
 * the `skills` message catalog.
 */

export type SkillBadgeId =
  | 'legacy-command'
  | 'experimental'
  | 'inferred'
  | 'duplicate'
  | 'shadowed'
  | 'new'
  | 'modified'
  | 'warnings'
  | 'state';

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'destructive';

export interface SkillBadge {
  id: SkillBadgeId;
  tone: BadgeTone;
  /** `warnings`: number of warnings. */
  count?: number;
}

/** Badges of a row / the detail header, in display order. */
/**
 * `firstIndexing`: no previous index to compare with (`indexedBefore === null`):
 * every entry is technically "new", which says nothing — no change badge then.
 */
export function skillBadges(entry: SkillEntry, firstIndexing = false): SkillBadge[] {
  const badges: SkillBadge[] = [];
  if (entry.state !== 'ok') badges.push({ id: 'state', tone: 'destructive' });
  if (entry.change === 'new' && !firstIndexing) badges.push({ id: 'new', tone: 'success' });
  if (entry.change === 'modified') badges.push({ id: 'modified', tone: 'primary' });
  if (entry.format === 'claude-command') badges.push({ id: 'legacy-command', tone: 'neutral' });
  if (entry.source === 'detected-locally') badges.push({ id: 'experimental', tone: 'warning' });
  if (entry.source === 'inferred') badges.push({ id: 'inferred', tone: 'neutral' });
  if (entry.shadowedBy !== null) badges.push({ id: 'shadowed', tone: 'warning' });
  else if (entry.duplicateOf.length > 0) badges.push({ id: 'duplicate', tone: 'warning' });
  const significant = entry.warnings.filter((w) => !isInformationalWarning(w.code)).length;
  if (entry.warnings.length > 0) {
    badges.push({ id: 'warnings', tone: significant > 0 ? 'warning' : 'neutral', count: entry.warnings.length });
  }
  return badges;
}

/**
 * Warnings that describe the location or a convention rather than a problem
 * of the file (shown in a neutral tone).
 */
const INFORMATIONAL: ReadonlySet<SkillWarningCode> = new Set<SkillWarningCode>([
  'unknown-fields',
  'experimental-location',
  'inferred-location',
]);

export function isInformationalWarning(code: SkillWarningCode): boolean {
  return INFORMATIONAL.has(code);
}

export type RelatedKind = 'duplicate' | 'shadowed-by' | 'identical';

export interface RelatedSkill {
  kind: RelatedKind;
  key: SkillKey;
  entry: SkillEntry;
}

/**
 * Entries related to `entry` in the same scan (ids are scan-local): the one
 * shadowing it, its duplicates, its identical copies. Unknown ids are
 * skipped; an entry is listed once, by its strongest relation.
 */
export function relatedSkills(entry: SkillEntry, entries: readonly SkillEntry[]): RelatedSkill[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const seen = new Set<string>([entry.id]);
  const out: RelatedSkill[] = [];
  const add = (kind: RelatedKind, id: string): void => {
    const other = byId.get(id);
    if (!other || seen.has(id)) return;
    seen.add(id);
    out.push({ kind, key: skillKeyOf(other), entry: other });
  };
  if (entry.shadowedBy !== null) add('shadowed-by', entry.shadowedBy);
  for (const id of entry.duplicateOf) add('duplicate', id);
  for (const id of entry.identicalTo) add('identical', id);
  return out;
}

export function supportingTotal(files: SkillSupportingFiles): number {
  return files.scripts + files.references + files.assets + files.other;
}

type MarkdownContent = Extract<SkillContent, { kind: 'markdown' }>;

/** Raw text of the file as read: frontmatter (with its fences) then the body. */
export function sourceText(content: Pick<MarkdownContent, 'frontmatter' | 'body'>): string {
  return content.frontmatter === null ? content.body : `---\n${content.frontmatter}\n---\n${content.body}`;
}

/** The Rendered view shows at most this many characters (the Source view shows everything read). */
export const RENDER_MAX_CHARS = 120_000;

/** Body for the Rendered view, cut at a line boundary past RENDER_MAX_CHARS. */
export function renderableBody(body: string, max = RENDER_MAX_CHARS): { text: string; capped: boolean } {
  if (body.length <= max) return { text: body, capped: false };
  const cut = body.lastIndexOf('\n', max);
  return { text: body.slice(0, cut > 0 ? cut : max), capped: true };
}

/** Number of lines of a text (a trailing newline does not start a new line). */
export function lineCount(text: string): number {
  if (text.length === 0) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n += 1;
  return text.endsWith('\n') ? n - 1 : n;
}

/** Scope key used by the store and the view: a project id, or `global`. */
export function scopeKeyOf(projectId: string | null): string {
  return projectId ?? 'global';
}
