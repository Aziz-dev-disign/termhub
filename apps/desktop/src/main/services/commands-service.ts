import {
  getCommandCatalog,
  parseHelp as defaultParseHelp,
  resolveCatalog as defaultResolveCatalog,
  type AgentInfo,
  type AgentRegistry,
  type ParseHelp,
  type ResolveCatalog,
} from '@termhub/agents';
import type {
  AgentCatalog,
  CommandAgent,
  CommandsInstallation,
  CommandsListing,
  CommandsListRequest,
  HelpSurface,
} from '@termhub/shared';
import type { Logger } from '../logger';
import { CommandsListFailedError } from './errors';

export interface CommandsServiceDeps {
  /**
   * The app's single agent registry: `list` (cached Phase 5 detection; `refresh`
   * re-runs the same `--version` / `--help` probes) and `helpText` (the help
   * captured by that detection, never an extra probe).
   */
  registry: Pick<AgentRegistry, 'list' | 'helpText'>;
  getCatalog?: (agent: CommandAgent) => AgentCatalog;
  parseHelp?: ParseHelp;
  resolveCatalog?: ResolveCatalog;
  logger: Logger;
  now?: () => number;
}

interface CacheEntry {
  /** Detection the listing was computed from (compared on every call). */
  status: CommandsInstallation['status'];
  version: string | null;
  path: string | null;
  help: string | null;
  listing: CommandsListing;
}

function installationOf(info: AgentInfo | undefined): CommandsInstallation {
  // No result for this agent despite the registry's contract: treat as a failed detection.
  if (!info) return { status: 'error', version: null, path: null };
  return { status: info.status, version: info.version, path: info.path };
}

/**
 * Agent Intelligence phase 3 — Agent Command Center (READ-ONLY).
 *
 * Resolves the static catalog of an agent against its installation and the
 * top-level `--help` captured by the Phase 5 detection. It never spawns a
 * process nor calls an adapter: everything comes from the registry's cached
 * detection; `refresh` asks the registry to re-run that same detection.
 * Nothing here runs, inserts or opens a command.
 *
 * The resolved listing is kept per agent until a refresh or until the
 * detection it was computed from changes (status, version, path or help).
 *
 * Logs: agent, counters, help state and duration only; never the help text
 * nor a path.
 */
export class CommandsService {
  private readonly cache = new Map<CommandAgent, CacheEntry>();
  private readonly getCatalog: (agent: CommandAgent) => AgentCatalog;
  private readonly parseHelp: ParseHelp;
  private readonly resolveCatalog: ResolveCatalog;
  private readonly now: () => number;

  constructor(private readonly deps: CommandsServiceDeps) {
    this.getCatalog = deps.getCatalog ?? getCommandCatalog;
    this.parseHelp = deps.parseHelp ?? defaultParseHelp;
    this.resolveCatalog = deps.resolveCatalog ?? defaultResolveCatalog;
    this.now = deps.now ?? Date.now;
  }

  async list(req: CommandsListRequest): Promise<CommandsListing> {
    const { agent } = req;
    const refresh = req.refresh === true;
    const started = this.now();

    let infos: readonly AgentInfo[];
    try {
      infos = await this.deps.registry.list(refresh ? { refresh: true } : undefined);
    } catch {
      this.deps.logger.warn('commands list failed', { agent, state: 'detection-error', durationMs: this.now() - started });
      throw new CommandsListFailedError();
    }
    const installation = installationOf(infos.find((info) => info.agentType === agent));

    // Help only for an available agent (from the cached detection; never a new probe).
    let help: string | null = null;
    if (installation.status === 'available') {
      try {
        help = await this.deps.registry.helpText(agent);
      } catch {
        // No local evidence, the catalog stays readable.
        this.deps.logger.warn('commands help unreadable', { agent, state: 'error' });
        help = null;
      }
    }

    const cached = this.cache.get(agent);
    if (
      !refresh &&
      cached &&
      cached.status === installation.status &&
      cached.version === installation.version &&
      cached.path === installation.path &&
      cached.help === help
    ) {
      return cached.listing;
    }

    let listing: CommandsListing;
    try {
      listing = this.compute(agent, installation, help);
    } catch {
      // Defensive: the engine is pure and documented as non-throwing.
      this.deps.logger.warn('commands list failed', { agent, state: 'resolve-error', durationMs: this.now() - started });
      throw new CommandsListFailedError();
    }
    this.cache.set(agent, { ...installation, help, listing });
    this.deps.logger.info('commands listed', {
      agent,
      installation: installation.status,
      help: listing.help.state,
      entries: listing.entries.length,
      versionDrift: listing.versionDrift,
      refresh,
      durationMs: this.now() - started,
    });
    return listing;
  }

  private compute(agent: CommandAgent, installation: CommandsInstallation, helpText: string | null): CommandsListing {
    const catalog = this.getCatalog(agent);
    const help: HelpSurface = this.parseHelp(installation.status === 'available' ? helpText : null);
    const { entries, versionDrift } = this.resolveCatalog({ catalog, installation, help });
    return {
      agent,
      installation,
      meta: catalog.meta,
      help: { state: help.state, options: help.options.length, subcommands: help.subcommands.length },
      versionDrift,
      entries,
      checkedAt: this.now(),
    };
  }
}
