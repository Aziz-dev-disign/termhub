import type { CommandAgent, CommandsListing, ResolvedCommand, SkillAgent, SkillEntry, SkillScope, SkillsReady } from '@termhub/shared';
import type { Language } from '@termhub/shared/language';

// Relative imports only: unit-tested without the `@renderer` alias.
import { agentCommandView, type CommandView } from './commands-filter';
import { matchingSkill, versionLabel } from './commands-display';
import type { Messages } from './i18n/messages';
import { verificationOf, sourceOfCommand, type PaletteSource, type PaletteVerification } from './palette-contract';
import type { PaletteEntry } from './palette-search';
import { settingsSections, type SettingsSectionId } from './settings-sections';
import { scopeKeyOf } from './skills-display';
import { skillKeyOf } from './skills-filter';

/**
 * Phase 5 palette sources: PURE builders turning the existing registers (the
 * Commands catalog listings, the Skills listing of the selected project, the
 * Settings sections) into palette entries. No second catalog: an entry only
 * carries ids and plain text, nothing is run, inserted or opened by it.
 * TermHub actions are NOT built here: they are already palette `action` entries.
 */

const AGENT_NAME: Record<CommandAgent | SkillAgent, string> = { 'claude-code': 'Claude Code', codex: 'Codex' };

interface RowTexts {
  /** CATEGORY label ("Claude Code command", "Skill", "Settings"…). */
  category: string;
  /** Short detail (summary / description). */
  detail: string;
  /** "Same name as …" (skill / catalog skill twins, never merged). */
  sameNameNote: string | null;
}

export interface AgentCommandItem extends PaletteEntry, RowTexts {
  kind: 'agent-command';
  agent: CommandAgent;
  commandKind: ResolvedCommand['kind'];
  source: PaletteSource;
  verification: PaletteVerification;
  /** Syntax verbatim (slash / dashes kept): what Alt+Enter copies. */
  syntax: string;
  /** Why it is (not) verified / available, plain text. */
  reason: string;
  /** Typed inside the agent session, not in the shell. */
  inSession: boolean;
}

export interface SkillItem extends PaletteEntry, RowTexts {
  kind: 'skill';
  /** `skillKeyOf(entry)`: also the entry id. */
  skillKey: string;
  skillScope: SkillScope;
  agent: SkillAgent;
  source: 'local-file';
  verification: 'not-applicable';
}

export interface SettingsItem extends PaletteEntry, RowTexts {
  kind: 'settings-section';
  sectionId: SettingsSectionId;
  source: 'termhub';
  verification: 'not-applicable';
}

export type NewPaletteItem = AgentCommandItem | SkillItem | SettingsItem;

/** Stripped, lower-cased name used to pair a local skill with a catalog skill. */
function pairView(entry: ResolvedCommand): Pick<CommandView, 'agent' | 'kind' | 'name'> {
  return { agent: entry.agent, kind: entry.kind, name: entry.name };
}

/** Catalog skill / workflow entries only (D4). */
function isSkillLike(entry: ResolvedCommand): boolean {
  return entry.kind === 'skill' || entry.kind === 'workflow';
}

/** Why the entry is marked the way it is: the Phase 3 wording (commands messages). */
export function verificationReason(entry: ResolvedCommand, verification: PaletteVerification, c: Messages['commands']): string {
  let base: string;
  switch (verification) {
    case 'removed':
      base =
        entry.docStatus === 'removed'
          ? c.docStatusExplanations.removed(entry.removedIn ? versionLabel(entry.removedIn) : null)
          : c.availabilityExplanations.removed;
      break;
    case 'requires-newer':
    case 'version-unconfirmed':
      base = c.availabilityExplanations[entry.availability];
      break;
    case 'unverified':
      base = entry.docStatus === 'unknown' ? c.docStatusExplanations.unknown : c.docStatusExplanations['not-documented'];
      break;
    default:
      base = c.availabilityExplanations[entry.availability];
  }
  const unavailable = c.availabilityExplanations['agent-unavailable'];
  return entry.availability === 'agent-unavailable' && base !== unavailable ? `${base} ${unavailable}` : base;
}

export function buildAgentCommandItems(
  listings: Readonly<Partial<Record<CommandAgent, CommandsListing | null>>>,
  skills: readonly SkillEntry[],
  language: Language,
  m: Messages,
): AgentCommandItem[] {
  const t = m.search.palette;
  const items: AgentCommandItem[] = [];
  for (const agent of ['claude-code', 'codex'] as const) {
    const listing = listings[agent];
    if (!listing) continue;
    for (const entry of listing.entries) {
      const view = agentCommandView(entry, language);
      const verification = verificationOf(entry);
      const twin = isSkillLike(entry) ? matchingSkill(pairView(entry), skills) : null;
      const category = t.commandCategory[entry.kind](AGENT_NAME[agent]);
      const topic = m.commands.categories[entry.category];
      items.push({
        kind: 'agent-command',
        id: entry.id,
        name: entry.name,
        aliases: entry.aliases,
        commandKind: entry.kind,
        fields: [
          category,
          topic,
          view.summary,
          entry.syntax,
          ...(verification === 'verified' ? [] : [t.verification[verification]]),
        ],
        agent,
        source: sourceOfCommand(entry),
        verification,
        syntax: entry.syntax,
        reason: verificationReason(entry, verification, m.commands),
        inSession: ['slash-command', 'skill', 'workflow'].includes(entry.kind),
        category,
        detail: view.summary !== '' ? view.summary : entry.syntax,
        sameNameNote: twin ? t.sameNameAs(t.sameNameLocalSkill) : null,
      });
    }
  }
  return items;
}

export function buildSkillItems(
  skills: readonly SkillEntry[],
  listings: Readonly<Partial<Record<CommandAgent, CommandsListing | null>>>,
  m: Messages,
): SkillItem[] {
  const t = m.search.palette;
  // Catalog twin of each local skill (same pairing rule as the Phase 3 sheet).
  const twinOf = new Map<string, ResolvedCommand>();
  for (const listing of Object.values(listings)) {
    if (!listing) continue;
    for (const entry of listing.entries) {
      if (!isSkillLike(entry)) continue;
      const skill = matchingSkill(pairView(entry), skills);
      if (skill && !twinOf.has(skillKeyOf(skill))) twinOf.set(skillKeyOf(skill), entry);
    }
  }
  return skills.map((skill) => {
    const key = skillKeyOf(skill);
    const twin = twinOf.get(key);
    return {
      kind: 'skill',
      id: key,
      name: skill.name,
      aliases: skill.invocation !== null ? [skill.invocation] : [],
      fields: [t.skillCategory, AGENT_NAME[skill.agent], skill.description ?? '', skill.path],
      skillKey: key,
      skillScope: skill.scope,
      agent: skill.agent,
      source: 'local-file',
      verification: 'not-applicable',
      category: t.skillCategory,
      detail: skill.description ?? t.localSkillDetail(AGENT_NAME[skill.agent]),
      sameNameNote: twin ? t.sameNameAs(t.sameNameCatalogEntry(twin.syntax || twin.name)) : null,
    } satisfies SkillItem;
  });
}

export function buildSettingsItems(m: Messages): SettingsItem[] {
  const t = m.search.palette;
  return settingsSections(m.settings.sections).map((section) => ({
    kind: 'settings-section',
    id: section.id,
    name: section.label,
    fields: [section.description, t.settingsCategory],
    sectionId: section.id,
    source: 'termhub',
    verification: 'not-applicable',
    category: t.settingsCategory,
    detail: section.description,
    sameNameNote: null,
  }));
}

/** The skills of one scope (a project id or `global`): never another project's. */
export function skillEntriesOf(
  scopes: Readonly<Record<string, { data: SkillsReady | null } | undefined>>,
  projectId: string | null,
): readonly SkillEntry[] {
  return scopes[scopeKeyOf(projectId)]?.data?.entries ?? [];
}

/** Every Phase 5 entry, in a deterministic order (catalog by agent, skills, settings). */
export function buildNewPaletteItems(input: {
  listings: Readonly<Partial<Record<CommandAgent, CommandsListing | null>>>;
  skills: readonly SkillEntry[];
  language: Language;
  m: Messages;
}): NewPaletteItem[] {
  return [
    ...buildAgentCommandItems(input.listings, input.skills, input.language, input.m),
    ...buildSkillItems(input.skills, input.listings, input.m),
    ...buildSettingsItems(input.m),
  ];
}
