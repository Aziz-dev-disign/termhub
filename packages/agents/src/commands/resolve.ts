/**
 * Agent Intelligence phase 3 — catalog resolution against the installed CLI.
 *
 * Pure and deterministic: catalog + Phase 5 installation + parsed help in,
 * resolved entries out. Two independent dimensions per entry (`docStatus`
 * from the catalog, `local` from the help) plus a `versionCheck`, from which
 * the availability is derived by the ordered rules of
 * shared/commands.ts `COMMAND_AVAILABILITIES`.
 *
 * Help items that no catalog entry claims (by `helpMatch`, name or alias)
 * become `detected-undocumented` entries. Nothing is special-cased: if the
 * catalog does not list `--help`, `--version` or the `help` subcommand, they
 * appear as detected-undocumented like any other help item. They are only
 * produced when the installation is `available` (otherwise the help does not
 * describe a usable install and rule 2 would hide them anyway).
 */
import type {
  CatalogEntry,
  CommandAgent,
  CommandAvailability,
  CommandMaturity,
  DocStatus,
  HelpOption,
  HelpSubcommand,
  HelpSurface,
  LocalEvidence,
  LocalStatus,
  ResolvedCommand,
  VersionCheck,
} from '@termhub/shared/commands';
import type { ResolveInput, ResolveOutput } from './contract';
import { compareVersions } from './version';

const EXECUTABLES: Record<CommandAgent, string> = { 'claude-code': 'claude', codex: 'codex' };
const ID_PREFIXES: Record<CommandAgent, string> = { 'claude-code': 'cc', codex: 'cx' };

type HelpMatch =
  | { from: 'option'; item: HelpOption }
  | { from: 'subcommand'; item: HelpSubcommand };

function findOption(help: HelpSurface, flag: string): HelpOption | undefined {
  return help.options.find((option) => option.long === flag || option.short === flag);
}

function findSubcommand(help: HelpSurface, name: string): HelpSubcommand | undefined {
  return help.subcommands.find((sub) => sub.name === name || sub.aliases.includes(name));
}

function matchHelp(entry: CatalogEntry, help: HelpSurface): HelpMatch | null {
  const target = entry.helpMatch;
  if (target === null) return null;
  if ('option' in target) {
    const item = findOption(help, target.option);
    return item ? { from: 'option', item } : null;
  }
  const item = findSubcommand(help, target.subcommand);
  return item ? { from: 'subcommand', item } : null;
}

function localStatus(entry: CatalogEntry, input: ResolveInput, match: HelpMatch | null): LocalStatus {
  if (input.installation.status !== 'available') return 'agent-not-installed';
  if (entry.helpMatch === null) return 'not-checked';
  if (input.help.state === 'unavailable' || input.help.state === 'unparsed') return 'not-checked';
  if (match) return 'detected-locally';
  // A truncated help is a partial list: absence proves nothing.
  return input.help.state === 'truncated' ? 'not-checked' : 'not-detected-locally';
}

function versionCheck(entry: CatalogEntry, installed: string | null): VersionCheck {
  if (entry.minVersion === null && entry.removedIn === null) return 'no-constraint';
  if (installed === null) return 'version-unknown';
  if (entry.removedIn !== null) {
    const order = compareVersions(installed, entry.removedIn);
    if (order === null) return 'version-unknown';
    if (order >= 0) return 'removed';
  }
  if (entry.minVersion !== null) {
    const order = compareVersions(installed, entry.minVersion);
    if (order === null) return 'version-unknown';
    if (order < 0) return 'too-old';
  }
  return 'satisfied';
}

/** The ordered rules of `COMMAND_AVAILABILITIES` (first match wins). */
export function deriveAvailability(docStatus: DocStatus, local: LocalStatus, check: VersionCheck): CommandAvailability {
  if (docStatus === 'removed' || check === 'removed') return 'removed';
  if (local === 'agent-not-installed') return 'agent-unavailable';
  if (docStatus === 'not-documented') return 'detected-undocumented';
  if (check === 'too-old' && local !== 'detected-locally') return 'requires-newer';
  if (local === 'detected-locally') return 'documented-detected';
  if (check === 'version-unknown') return 'version-unconfirmed';
  if (local === 'not-detected-locally') return 'documented-not-detected';
  return 'documented';
}

function evidenceOf(match: HelpMatch): LocalEvidence {
  return match.from === 'option'
    ? { from: 'option', description: match.item.description, argument: match.item.argument, experimental: false }
    : {
        from: 'subcommand',
        description: match.item.description,
        argument: match.item.argument,
        experimental: match.item.experimental,
      };
}

function maturityOf(
  docs: CommandMaturity | null,
  evidence: LocalEvidence | null,
): Pick<ResolvedCommand, 'maturity' | 'maturitySource'> {
  if (docs !== null) return { maturity: docs, maturitySource: 'docs' };
  if (evidence?.experimental) return { maturity: 'experimental', maturitySource: 'local-help' };
  return { maturity: null, maturitySource: null };
}

function resolveEntry(entry: CatalogEntry, input: ResolveInput): ResolvedCommand {
  const match = input.installation.status === 'available' ? matchHelp(entry, input.help) : null;
  const local = localStatus(entry, input, match);
  const localEvidence = local === 'detected-locally' && match ? evidenceOf(match) : null;
  const check = versionCheck(entry, input.installation.version);
  return {
    id: entry.id,
    agent: entry.agent,
    kind: entry.kind,
    category: entry.category,
    name: entry.name,
    aliases: [...entry.aliases],
    syntax: entry.syntax,
    summary: { ...entry.summary },
    params: entry.params.map((param) => ({ ...param, summary: param.summary ? { ...param.summary } : null })),
    example: entry.example,
    source: { ...entry.source },
    docStatus: entry.docStatus,
    local,
    localEvidence,
    versionCheck: check,
    availability: deriveAvailability(entry.docStatus, local, check),
    minVersion: entry.minVersion,
    removedIn: entry.removedIn,
    ...maturityOf(entry.maturity, localEvidence),
    conditions: entry.conditions.map((condition) => ({ ...condition, note: { ...condition.note } })),
    effects: entry.effects.map((effect) => ({ ...effect, note: effect.note ? { ...effect.note } : null })),
    notes: entry.notes.map((note) => ({ ...note })),
    related: [...entry.related],
  };
}

/** Names the catalog claims, per help namespace. */
function claimedNames(entries: readonly CatalogEntry[], exe: string): { options: Set<string>; commands: Set<string> } {
  const options = new Set<string>();
  const commands = new Set<string>();
  const commandWord = (name: string): string => (name.startsWith(`${exe} `) ? name.slice(exe.length + 1) : name);
  for (const entry of entries) {
    if (entry.helpMatch !== null) {
      if ('option' in entry.helpMatch) options.add(entry.helpMatch.option);
      else commands.add(entry.helpMatch.subcommand);
    }
    if (entry.kind === 'cli-option') {
      for (const name of [entry.name, ...entry.aliases]) options.add(name);
    } else if (entry.kind === 'cli-command') {
      for (const name of [entry.name, ...entry.aliases]) commands.add(commandWord(name));
    }
  }
  return { options, commands };
}

function slugOf(name: string): string {
  const slug = name
    .replace(/^-+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 60) : 'item';
}

function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
  used.add(id);
  return id;
}

function undocumented(
  fields: Pick<ResolvedCommand, 'id' | 'agent' | 'kind' | 'name' | 'aliases' | 'syntax'>,
  evidence: LocalEvidence,
  documentedChildren: readonly string[] = [],
): ResolvedCommand {
  return {
    ...fields,
    category: 'other',
    summary: null,
    params: [],
    example: null,
    source: null,
    docStatus: 'not-documented',
    local: 'detected-locally',
    localEvidence: evidence,
    versionCheck: 'no-constraint',
    availability: deriveAvailability('not-documented', 'detected-locally', 'no-constraint'),
    minVersion: null,
    removedIn: null,
    ...maturityOf(null, evidence),
    conditions: [],
    effects: [],
    notes:
      documentedChildren.length === 0
        ? []
        : [
            {
              en: 'The documentation lists some of its subcommands (see related entries), but not this command group itself.',
              fr: 'La documentation décrit certaines de ses sous-commandes (voir les entrées liées), mais pas ce groupe de commandes lui-même.',
            },
          ],
    related: [...documentedChildren],
  };
}

function localOnlyEntries(input: ResolveInput): ResolvedCommand[] {
  const { catalog, help, installation } = input;
  if (installation.status !== 'available') return [];
  if (help.state !== 'ok' && help.state !== 'truncated') return [];
  const agent = catalog.meta.agent;
  const exe = EXECUTABLES[agent];
  const prefix = ID_PREFIXES[agent];
  const claimed = claimedNames(catalog.entries, exe);
  const used = new Set(catalog.entries.map((entry) => entry.id));
  const out: ResolvedCommand[] = [];
  for (const option of help.options) {
    if (claimed.options.has(option.long) || (option.short !== null && claimed.options.has(option.short))) continue;
    out.push(
      undocumented(
        {
          id: uniqueId(`${prefix}.local.opt.${slugOf(option.long)}`, used),
          agent,
          kind: 'cli-option',
          name: option.long,
          aliases: option.short === null ? [] : [option.short],
          syntax: option.argument === null ? option.long : `${option.long} ${option.argument}`,
        },
        { from: 'option', description: option.description, argument: option.argument, experimental: false },
      ),
    );
  }
  for (const sub of help.subcommands) {
    if (claimed.commands.has(sub.name) || sub.aliases.some((alias) => claimed.commands.has(alias))) continue;
    const name = `${exe} ${sub.name}`;
    out.push(
      undocumented(
        {
          id: uniqueId(`${prefix}.local.cmd.${slugOf(sub.name)}`, used),
          agent,
          kind: 'cli-command',
          name,
          aliases: [...sub.aliases],
          syntax: sub.argument === null ? name : `${name} ${sub.argument}`,
        },
        { from: 'subcommand', description: sub.description, argument: sub.argument, experimental: sub.experimental },
        // A group such as `claude auth` whose nested commands (`claude auth login`) are documented.
        catalog.entries.filter((entry) => entry.kind === 'cli-command' && entry.name.startsWith(`${name} `)).map((entry) => entry.id),
      ),
    );
  }
  return out;
}

/** See contract.ts `ResolveCatalog`. */
export function resolveCatalog(input: ResolveInput): ResolveOutput {
  const entries = [...input.catalog.entries.map((entry) => resolveEntry(entry, input)), ...localOnlyEntries(input)];
  const installed = input.installation.version;
  const verified = input.catalog.meta.localVersionAtVerification;
  const versionDrift = installed === null || verified === null || compareVersions(installed, verified) !== 0;
  return { entries, versionDrift };
}

