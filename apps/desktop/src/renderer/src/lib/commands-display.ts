import type { CatalogAgent, CommandEffect, CommandKind, CommandsListing, ResolvedCommand, SkillEntry } from '@termhub/shared';
import { IN_SESSION_KINDS } from '@termhub/shared/commands';
import type { Language } from '@termhub/shared/language';

// Relative imports only: unit-tested without the `@renderer` alias.
import type { AvailabilityValue, CommandView } from './commands-filter';
import { formatDateTime } from './i18n/format';
import type { Messages } from './i18n/messages';
import type { BadgeTone } from './skills-display';

/**
 * Pure display rules of Agents › Commands (Agent Intelligence phase 3): badge
 * tones, effect warnings, placeholder highlighting, the availability wording
 * (the documentation and the local help are ALWAYS described separately), the
 * plain-text full reference and the Skills Explorer cross-reference. Texts
 * live in the `commands` message catalog.
 */

type CommandsMessages = Messages['commands'];

/** Typed inside an agent session (slash commands, skills, workflows), never in the OS shell. */
export function isInSessionKind(kind: CommandKind): boolean {
  return IN_SESSION_KINDS.includes(kind);
}

const AVAILABILITY_TONE: Record<AvailabilityValue, BadgeTone> = {
  'documented-detected': 'success',
  'documented-not-detected': 'neutral',
  documented: 'neutral',
  'version-unconfirmed': 'warning',
  'requires-newer': 'warning',
  removed: 'destructive',
  'detected-undocumented': 'warning',
  'agent-unavailable': 'neutral',
  'termhub-action': 'primary',
};

export function availabilityTone(availability: AvailabilityValue): BadgeTone {
  return AVAILABILITY_TONE[availability];
}

/** Effects that carry a warning, in display order. */
export const WARNING_EFFECTS = ['destructive', 'permissions', 'account'] as const;
export type WarningEffect = (typeof WARNING_EFFECTS)[number];

export function warningEffects(effects: readonly CommandEffect[]): WarningEffect[] {
  return WARNING_EFFECTS.filter((effect) => effects.includes(effect));
}

export interface SyntaxSegment {
  text: string;
  /** `<x>` (a value to provide) or `[x]` (optional). */
  placeholder: 'required' | 'optional' | null;
}

/** Splits a syntax into text and placeholders (`<path>`, `[model|off]`) for highlighting. Concatenating the texts gives back the syntax. */
export function syntaxSegments(syntax: string): SyntaxSegment[] {
  const segments: SyntaxSegment[] = [];
  const re = /<[^<>\s][^<>]*>|\[[^[\]]+\]/g;
  let last = 0;
  for (const match of syntax.matchAll(re)) {
    const index = match.index;
    if (index > last) segments.push({ text: syntax.slice(last, index), placeholder: null });
    segments.push({ text: match[0], placeholder: match[0].startsWith('<') ? 'required' : 'optional' });
    last = index + match[0].length;
  }
  if (last < syntax.length) segments.push({ text: syntax.slice(last), placeholder: null });
  return segments;
}

/** A catalog day (`YYYY-MM-DD`) in the interface language; an unparsable value is shown as is. */
export function formatCatalogDay(language: Language, day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return day;
  // Local noon: the day never shifts with the time zone.
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return Number.isNaN(date.getTime()) ? day : formatDateTime(language, date, { dateStyle: 'medium' });
}

/** `2.1.224` → `v2.1.224` (documented versions are bare). */
export function versionLabel(version: string): string {
  return /^\d/.test(version) ? `v${version}` : version;
}

export interface AvailabilityExplanation {
  /** Badge text and its one-sentence meaning. */
  status: string;
  statusText: string;
  /** Documentation dimension. */
  documentation: { label: string; text: string };
  /** Local help dimension. */
  local: { label: string; text: string };
  /** Version requirement lines (empty: none documented). */
  version: string[];
}

export interface AvailabilityContext {
  agentLabel: string;
  /** Formatted day the catalog was checked. */
  verifiedOn: string;
  installation: CommandsListing['installation'];
}

/**
 * Availability in words, from BOTH dimensions described separately: what the
 * documentation says, and what the installed CLI's top-level help shows.
 * `not-detected-locally` is never worded as "unavailable".
 */
export function explainAvailability(entry: ResolvedCommand, ctx: AvailabilityContext, m: CommandsMessages): AvailabilityExplanation {
  const documentation = {
    label: m.docStatus[entry.docStatus],
    text:
      entry.docStatus === 'documented'
        ? m.docStatusExplanations.documented(ctx.verifiedOn)
        : entry.docStatus === 'removed'
          ? m.docStatusExplanations.removed(entry.removedIn ? versionLabel(entry.removedIn) : null)
          : m.docStatusExplanations[entry.docStatus],
  };
  let localText: string;
  switch (entry.local) {
    case 'detected-locally':
    case 'not-detected-locally':
    case 'agent-not-installed':
      localText = m.localExplanations[entry.local](ctx.agentLabel);
      break;
    case 'not-checked':
      localText = isInSessionKind(entry.kind) ? m.localExplanations.inSession : m.localExplanations['not-checked'];
      break;
  }
  return {
    status: m.availability[entry.availability],
    statusText: m.availabilityExplanations[entry.availability],
    documentation,
    local: { label: m.local[entry.local], text: localText },
    version: versionLines(entry, ctx.installation, m),
  };
}

/** The documented version requirements against the installed version (empty when none is documented). */
export function versionLines(
  entry: Pick<ResolvedCommand, 'minVersion' | 'removedIn' | 'versionCheck'>,
  installation: CommandsListing['installation'],
  m: CommandsMessages,
): string[] {
  if (entry.minVersion === null && entry.removedIn === null) return [];
  const lines: string[] = [];
  if (entry.minVersion !== null) lines.push(m.version.minVersion(versionLabel(entry.minVersion)));
  if (entry.removedIn !== null) lines.push(m.version.removedIn(versionLabel(entry.removedIn)));
  if (installation.status === 'missing') lines.push(m.version.notInstalled);
  else lines.push(installation.version ? m.version.installed(versionLabel(installation.version)) : m.version.installedUnknown);
  lines.push(m.version.checks[entry.versionCheck]);
  return lines;
}

/** Version-drift banner text (only meaningful when `listing.versionDrift`). */
export function driftText(listing: Pick<CommandsListing, 'installation' | 'meta'>, m: CommandsMessages): string {
  const reference = listing.meta.localVersionAtVerification;
  const installed = listing.installation.version;
  if (reference !== null && installed !== null) return m.banners.drift(versionLabel(reference), versionLabel(installed));
  if (reference !== null) return m.banners.driftUnknownInstalled(versionLabel(reference));
  if (installed !== null) return m.banners.driftNoReference(versionLabel(installed));
  return m.banners.driftUnknown;
}

/** Not-installed / unsupported / failed detection banner text, or null when the agent is available. */
export function installationNotice(installation: CommandsListing['installation'], agentLabel: string, m: CommandsMessages): string | null {
  switch (installation.status) {
    case 'available':
      return null;
    case 'missing':
      return m.banners.notInstalled(agentLabel);
    case 'unsupported':
      return m.banners.unsupported(agentLabel);
    case 'error':
      return m.banners.detectionFailed(agentLabel);
  }
}

export interface ReferenceContext {
  agentLabel: string;
  verifiedOn: string;
  installation: CommandsListing['installation'] | null;
}

/**
 * The "full reference" copied as plain text: name, agent, type, syntax,
 * summary (or the local help line, labelled as such), status with both
 * dimensions, source URL. Text only: nothing in it is run or opened.
 */
export function fullReference(view: CommandView, ctx: ReferenceContext, m: CommandsMessages): string {
  const r = m.reference;
  const lines: string[] = [view.name];
  lines.push(`${r.agent}: ${ctx.agentLabel}`);
  lines.push(`${r.type}: ${m.kinds[view.kind]}`);
  if (view.item.type === 'termhub') {
    lines.push(`${r.shortcut}: ${view.item.action.shortcut || r.noShortcut}`);
    if (view.summary) lines.push(`${r.summary}: ${view.summary}`);
    lines.push(`${r.status}: ${m.availability['termhub-action']}`);
    lines.push(`${r.source}: ${m.detail.termhub.docs}`);
    return lines.join('\n');
  }
  const entry = view.item.entry;
  if (entry.syntax) lines.push(`${r.syntax}: ${entry.syntax}`);
  if (entry.summary) lines.push(`${r.summary}: ${view.summary}`);
  else if (view.summary) lines.push(`${r.localHelp}: ${view.summary}`);
  if (isInSessionKind(entry.kind)) lines.push(r.inSession(ctx.agentLabel));
  lines.push(`${r.status}: ${m.availability[entry.availability]}`);
  lines.push(`${r.documentation}: ${m.docStatus[entry.docStatus]}`);
  lines.push(`${r.local}: ${m.local[entry.local]}`);
  if (ctx.installation) for (const line of versionLines(entry, ctx.installation, m)) lines.push(`  ${line}`);
  lines.push(`${r.source}: ${entry.source ? `${entry.source.url} (${entry.source.section})` : r.noSource}`);
  return lines.join('\n');
}

/** Agents whose in-session entries may be shadowed by / share a name with a Skills Explorer skill. */
const XREF_KINDS: readonly CommandKind[] = ['skill', 'workflow', 'slash-command'];

/** The name an entry is typed as in a session, without its slash (`/review` → `review`). */
export function sessionName(name: string): string {
  return name.replace(/^\//, '').toLowerCase();
}

/**
 * Skills Explorer cross-reference: a Claude Code skill (in the listing already
 * loaded by the Skills store) with the same name as this Claude entry of kind
 * skill / workflow / slash-command. Never across agents.
 */
export function matchingSkill(view: Pick<CommandView, 'agent' | 'kind' | 'name'>, skills: readonly SkillEntry[]): SkillEntry | null {
  if (view.agent !== 'claude-code' || !XREF_KINDS.includes(view.kind)) return null;
  const name = sessionName(view.name);
  return (
    skills.find(
      (skill) =>
        skill.agent === 'claude-code' &&
        (skill.name.toLowerCase() === name || (skill.invocation !== null && sessionName(skill.invocation) === name)),
    ) ?? null
  );
}

/** Whether an agent's catalog comes from Main (TermHub's is built in the Renderer). */
export function isCommandAgent(agent: CatalogAgent): agent is Exclude<CatalogAgent, 'termhub'> {
  return agent !== 'termhub';
}
