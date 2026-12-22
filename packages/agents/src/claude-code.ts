import {
  assertUuid,
  command,
  describeProbeFailure,
  helpDefinesOption,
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

export const CLAUDE_CODE_DOCS_URL = 'https://code.claude.com/docs/';
export const CLAUDE_CODE_EXECUTABLE = 'claude';

const IDENTITY: AdapterIdentity = { agentType: 'claude-code', name: 'Claude Code', docsUrl: CLAUDE_CODE_DOCS_URL };

/**
 * Capabilities from the installed `claude --help` (options it DEFINES):
 * `--session-id <uuid>` (assign the conversation id at start), `-r, --resume
 * [value]` (by id or name, picker without value), `-c, --continue` (most
 * recent conversation in the current directory).
 */
export function claudeCapabilitiesFromHelp(help: string): AgentCapabilities {
  const resume = helpDefinesOption(help, '--resume');
  return {
    assignSessionId: helpDefinesOption(help, '--session-id'),
    resumeById: resume,
    continueLast: helpDefinesOption(help, '--continue'),
    resumePicker: resume,
  };
}

/**
 * Claude Code adapter. Mapping (CLI help 2.1.x, code.claude.com/docs):
 * - start: `claude` [`--session-id <uuid>` when assigned and supported]
 * - resume by id: `claude --resume <id>`
 * - continue-last: `claude --continue`
 * - picker: `claude --resume`
 * Detection only runs `--version` and `--help` (never starts a conversation).
 */
export function createClaudeCodeAdapter(options: AdapterProbeOptions = {}): AgentAdapter {
  /** Same probes as before Phase 3; also returns the top-level `--help` stdout once it was read. */
  const detectDetailed = async (environment: AgentEnvironment): Promise<AgentDetection> => {
    const without = (info: AgentInfo): AgentDetection => ({ info, help: null });
    try {
      const executable = await findExecutable(CLAUDE_CODE_EXECUTABLE, environment.pathDirs, environment.launcher);
      if (!executable) {
        return without(makeInfo(IDENTITY, { status: 'missing', reason: 'claude was not found in the login-shell PATH' }));
      }
      const versionResult = await probe(executable, ['--version'], environment, options);
      if (!versionResult.ok) {
        return without(
          makeInfo(IDENTITY, {
            status: 'error',
            path: executable,
            reason: describeProbeFailure('claude --version', versionResult),
          }),
        );
      }
      const version = parseVersion(versionResult.stdout);
      const helpResult = await probe(executable, ['--help'], environment, options);
      if (!helpResult.ok) {
        return without(
          makeInfo(IDENTITY, {
            status: 'error',
            path: executable,
            version,
            reason: describeProbeFailure('claude --help', helpResult),
          }),
        );
      }
      const help = helpResult.stdout;
      const capabilities = claudeCapabilitiesFromHelp(help);
      if (!capabilities.resumeById) {
        const info = makeInfo(IDENTITY, {
          status: 'unsupported',
          path: executable,
          version,
          capabilities,
          reason: 'Version incompatible: this claude does not support --resume (update Claude Code)',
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
      const executable = requireAvailable(IDENTITY, context.installation);
      const { assignedSessionId } = context;
      if (assignedSessionId === undefined) return command(executable, []);
      assertUuid(assignedSessionId, 'assignedSessionId');
      // Contract: ignored when this claude cannot assign an id (caller checks capabilities).
      if (!context.installation.capabilities.assignSessionId) return command(executable, []);
      return command(executable, ['--session-id', assignedSessionId]);
    },

    buildResumeCommand(context) {
      const executable = requireAvailable(IDENTITY, context.installation);
      const caps = context.installation.capabilities;
      switch (context.mode) {
        case 'by-id': {
          if (!caps.resumeById) throw new AgentResumeUnsupportedError('This claude cannot resume by id');
          return command(executable, ['--resume', validateExternalSessionId(context.externalSessionId)]);
        }
        case 'continue-last':
          if (!caps.continueLast) throw new AgentResumeUnsupportedError('This claude cannot continue the last conversation');
          return command(executable, ['--continue']);
        case 'picker':
          if (!caps.resumePicker) throw new AgentResumeUnsupportedError('This claude has no conversation picker');
          return command(executable, ['--resume']);
        default:
          throw new TypeError(`Unknown resume mode "${String((context as { mode?: unknown }).mode)}"`);
      }
    },
  };
}
