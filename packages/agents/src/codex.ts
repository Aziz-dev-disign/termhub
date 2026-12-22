import { homedir } from 'node:os';
import path from 'node:path';
import {
  command,
  describeProbeFailure,
  helpDefinesOption,
  helpListsSubcommand,
  makeInfo,
  parseVersion,
  probe,
  requireAvailable,
  validateExternalSessionId,
  type AdapterIdentity,
  type AdapterProbeOptions,
} from './adapter-common';
import { findExecutable } from './process';
import {
  AgentResumeUnsupportedError,
  type AgentAdapter,
  type AgentCapabilities,
  type AgentDetection,
  type AgentEnvironment,
  type AgentInfo,
} from './types';

export const CODEX_DOCS_URL = 'https://developers.openai.com/codex/cli';
export const CODEX_EXECUTABLE = 'codex';

/** Test-only: set to "1" to ignore the fallback locations (deterministic "missing"). */
export const DISABLE_FALLBACK_ENV = 'TERMHUB_AGENT_DISABLE_FALLBACK';

/**
 * Official OpenAI bundle locations searched AFTER the login-shell PATH: the
 * ChatGPT desktop app ships the Codex CLI at
 * `ChatGPT.app/Contents/Resources/codex-cli/bin/codex` (entrypoint declared in
 * its `codex-package.json`) without putting it on the PATH.
 */
export function defaultCodexFallbackDirs(home: string = homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  if (env[DISABLE_FALLBACK_ENV] === '1') return [];
  const bundle = 'ChatGPT.app/Contents/Resources/codex-cli/bin';
  return [path.join('/Applications', bundle), path.join(home, 'Applications', bundle)];
}

export interface CodexAdapterOptions extends AdapterProbeOptions {
  /** Directories searched after the PATH. Default: defaultCodexFallbackDirs(). */
  fallbackDirs?: readonly string[];
}

const IDENTITY: AdapterIdentity = { agentType: 'codex', name: 'Codex', docsUrl: CODEX_DOCS_URL };

/**
 * Capabilities from the installed CLI: `codex --help` lists the `resume`
 * subcommand (by id or session name; picker without argument) and
 * `codex resume --help` defines `--last` (most recent conversation in the
 * current directory). Codex has no documented way to assign an id at start.
 */
export function codexCapabilitiesFromHelp(help: string, resumeHelp: string | null): AgentCapabilities {
  const resume = helpListsSubcommand(help, 'resume');
  return {
    assignSessionId: false,
    resumeById: resume,
    continueLast: resume && resumeHelp !== null && helpDefinesOption(resumeHelp, '--last'),
    resumePicker: resume,
  };
}

/**
 * OpenAI Codex CLI adapter (official docs; verified against codex-cli
 * 0.174.0-alpha.17 bundled with the ChatGPT app). Mapping:
 * - start: `codex`
 * - resume by id: `codex resume <id>`
 * - continue-last: `codex resume --last`
 * - picker: `codex resume`
 * `--version` is not documented: a failing `--version` gives version null (not
 * an error) as long as `--help` works.
 */
export function createCodexAdapter(options: CodexAdapterOptions = {}): AgentAdapter {
  const fallbackDirs = options.fallbackDirs ?? defaultCodexFallbackDirs();

  /** Same probes as before Phase 3; also returns the top-level `--help` stdout once it was read. */
  const detectDetailed = async (environment: AgentEnvironment): Promise<AgentDetection> => {
    const without = (info: AgentInfo): AgentDetection => ({ info, help: null });
    try {
      const executable =
        (await findExecutable(CODEX_EXECUTABLE, environment.pathDirs, environment.launcher)) ??
        // The ChatGPT.app bundle is a macOS location: never searched behind a launcher.
        (environment.launcher ? null : await findExecutable(CODEX_EXECUTABLE, fallbackDirs));
      if (!executable) {
        return without(
          makeInfo(IDENTITY, {
            status: 'missing',
            reason: environment.launcher
              ? 'codex was not found in the login-shell PATH of the WSL distribution'
              : 'codex was not found in the login-shell PATH nor in the ChatGPT app bundle',
          }),
        );
      }
      const helpResult = await probe(executable, ['--help'], environment, options);
      if (!helpResult.ok) {
        return without(
          makeInfo(IDENTITY, {
            status: 'error',
            path: executable,
            reason: describeProbeFailure('codex --help', helpResult),
          }),
        );
      }
      const help = helpResult.stdout;
      const versionResult = await probe(executable, ['--version'], environment, options);
      const version = versionResult.ok ? parseVersion(versionResult.stdout) : null;
      let resumeHelp: string | null = null;
      if (helpListsSubcommand(help, 'resume')) {
        const resumeResult = await probe(executable, ['resume', '--help'], environment, options);
        resumeHelp = resumeResult.ok ? resumeResult.stdout : null;
      }
      const capabilities = codexCapabilitiesFromHelp(help, resumeHelp);
      if (!capabilities.resumeById) {
        const info = makeInfo(IDENTITY, {
          status: 'unsupported',
          path: executable,
          version,
          capabilities,
          reason: 'Version incompatible: this codex has no "resume" command (update Codex CLI)',
        });
        return { info, help };
      }
      return { info: makeInfo(IDENTITY, { status: 'available', path: executable, version, capabilities }), help };
    } catch (error) {
      return without(
        makeInfo(IDENTITY, {
          status: 'error',
          reason: `Detection failed: ${error instanceof Error ? error.message : String(error)}`,
        }),
      );
    }
  };

  return {
    agentType: IDENTITY.agentType,
    name: IDENTITY.name,
    docsUrl: IDENTITY.docsUrl,

    async detect(environment) {
      return (await detectDetailed(environment)).info;
    },

    detectDetailed,

    buildStartCommand(context) {
      // assignedSessionId is ignored: Codex cannot assign a conversation id.
      return command(requireAvailable(IDENTITY, context.installation), []);
    },

    buildResumeCommand(context) {
      const executable = requireAvailable(IDENTITY, context.installation);
      const caps = context.installation.capabilities;
      switch (context.mode) {
        case 'by-id':
          if (!caps.resumeById) throw new AgentResumeUnsupportedError('This codex cannot resume by id');
          return command(executable, ['resume', validateExternalSessionId(context.externalSessionId)]);
        case 'continue-last':
          if (!caps.continueLast) throw new AgentResumeUnsupportedError('This codex cannot resume the last conversation');
          return command(executable, ['resume', '--last']);
        case 'picker':
          if (!caps.resumePicker) throw new AgentResumeUnsupportedError('This codex has no conversation picker');
          return command(executable, ['resume']);
        default:
          throw new TypeError(`Unknown resume mode "${String((context as { mode?: unknown }).mode)}"`);
      }
    },
  };
}
