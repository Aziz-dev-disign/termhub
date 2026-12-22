import os from 'node:os';
import path from 'node:path';
import { ExternalSessionIdSchema } from '@termhub/shared';
import { runProbe, stripAnsi, type ProbeResult } from './process';
import {
  AgentUnavailableError,
  type AgentCapabilities,
  type AgentEnvironment,
  type AgentInfo,
  type AgentType,
  type CommandSpec,
} from './types';

export type AgentKind = Exclude<AgentType, 'shell'>;

export const NO_CAPABILITIES: AgentCapabilities = Object.freeze({
  assignSessionId: false,
  resumeById: false,
  continueLast: false,
  resumePicker: false,
});

export interface AdapterIdentity {
  agentType: AgentKind;
  name: string;
  docsUrl: string;
}

export interface AdapterProbeOptions {
  /** Per-probe timeout (default 5 s). */
  timeoutMs?: number;
  maxBuffer?: number;
}

export function makeInfo(
  identity: AdapterIdentity,
  fields: Pick<AgentInfo, 'status'> & Partial<Pick<AgentInfo, 'path' | 'version' | 'reason' | 'capabilities'>>,
): AgentInfo {
  return {
    agentType: identity.agentType,
    name: identity.name,
    status: fields.status,
    path: fields.path ?? null,
    version: fields.version ?? null,
    reason: fields.reason ?? null,
    capabilities: { ...(fields.capabilities ?? NO_CAPABILITIES) },
    docsUrl: identity.docsUrl,
  };
}

/** First semver-like token (`2.1.337`, `0.46.0-alpha.1`) of a `--version` output. */
export function parseVersion(output: string): string | null {
  const match = /\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/.exec(stripAnsi(output));
  return match?.[1] ?? null;
}

/**
 * True if the help text DEFINES the long option, i.e. a line that starts with
 * it (optionally after a short alias): `  -r, --resume [value]`,
 * `  --session-id <uuid>`. Mentions inside descriptions do not count.
 */
export function helpDefinesOption(help: string, longOption: string): boolean {
  const escaped = longOption.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^[ \\t]*(?:-[A-Za-z0-9],[ \\t]*)?${escaped}(?![\\w-])`, 'm').test(stripAnsi(help));
}

/**
 * True if the help text lists the subcommand: an indented line starting with
 * it, followed by column padding (2+ spaces), an alias comma or the line end
 * (clap/commander "Commands:" tables). Prose mentions do not count.
 */
export function helpListsSubcommand(help: string, subcommand: string): boolean {
  const escaped = subcommand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^[ \\t]+${escaped}(?:[ \\t]{2,}|,|[ \\t]*$)`, 'm').test(stripAnsi(help));
}

export function describeProbeFailure(what: string, result: Extract<ProbeResult, { ok: false }>): string {
  switch (result.reason) {
    case 'timeout':
      return `${what} timed out`;
    case 'max-buffer':
      return `${what} produced too much output`;
    case 'spawn-failed':
      return `${what} could not be started (${result.detail})`;
    case 'exit-code':
      return `${what} failed (${result.detail})`;
  }
}

/** Runs a probe with the agent environment (colors disabled, cwd = home). */
export function probe(
  executable: string,
  args: readonly string[],
  environment: AgentEnvironment,
  options: AdapterProbeOptions,
): Promise<ProbeResult> {
  return runProbe(executable, args, {
    env: { ...environment.env, NO_COLOR: '1' },
    cwd: environment.launcher ? undefined : os.homedir(),
    ...(environment.launcher ? { launcher: environment.launcher } : {}),
    timeoutMs: options.timeoutMs,
    maxBuffer: options.maxBuffer,
  });
}

/** Asserts the installation is an available install of this adapter's agent; returns its executable. */
export function requireAvailable(identity: AdapterIdentity, installation: AgentInfo): string {
  if (typeof installation !== 'object' || installation === null) {
    throw new TypeError('installation must be an AgentInfo');
  }
  if (installation.agentType !== identity.agentType) {
    throw new TypeError(`installation is for "${installation.agentType}", not "${identity.agentType}"`);
  }
  if (installation.status !== 'available') {
    throw new AgentUnavailableError(
      `${identity.name} is not available (${installation.status}${installation.reason ? `: ${installation.reason}` : ''})`,
    );
  }
  if (typeof installation.path !== 'string' || !path.isAbsolute(installation.path)) {
    throw new AgentUnavailableError(`${identity.name} has no executable path`);
  }
  return installation.path;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Canonical 8-4-4-4-12 hex uuid; TypeError otherwise. */
export function assertUuid(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError(`${label} must be a uuid`);
}

/** Validates a resume id with the shared IPC rule (ExternalSessionIdSchema); returns the normalized id. */
export function validateExternalSessionId(value: unknown): string {
  const parsed = ExternalSessionIdSchema.safeParse(value);
  if (!parsed.success) throw new TypeError('externalSessionId is invalid (letters, digits, ".", "_" and "-" only)');
  return parsed.data;
}

export function command(executable: string, args: readonly string[]): CommandSpec {
  return { executable, args: Object.freeze([...args]) };
}
