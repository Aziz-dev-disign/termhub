import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AgentResumeUnsupportedError,
  AgentUnavailableError,
  CODEX_DOCS_URL,
  codexCapabilitiesFromHelp,
  createCodexAdapter,
  defaultCodexFallbackDirs,
  quoteCommandLine,
  resolveAgentEnvironment,
  type AgentInfo,
} from '../src';
import {
  CODEX_HELP,
  CODEX_RESUME_HELP,
  cleanProcessEnv,
  fakeEnvironment,
  loginShellCommandV,
  makeTmpDir,
  printText,
  writeScript,
} from './helpers';

const UUID = '7f9f9a2e-1b2c-4d3e-8f40-0a1b2c3d4e5f';

interface FakeCodexOptions {
  versionBody?: string;
  help?: string;
  helpBody?: string;
  resumeHelp?: string;
  resumeHelpBody?: string;
}

/** Fake codex: fixed --version / --help / resume --help; anything else leaves a marker (must never happen). */
function fakeCodex(dir: string, opts: FakeCodexOptions = {}): string {
  const marker = path.join(dir, 'STARTED');
  return writeScript(
    dir,
    'codex',
    `if [ "$1" = "--version" ]; then
${opts.versionBody ?? "echo 'codex-cli 0.46.0'"}
elif [ "$1" = "--help" ]; then
${opts.helpBody ?? printText(opts.help ?? CODEX_HELP)}
elif [ "$1" = "resume" ] && [ "$2" = "--help" ]; then
${opts.resumeHelpBody ?? printText(opts.resumeHelp ?? CODEX_RESUME_HELP)}
else
  touch '${marker}'; exit 99
fi`,
  );
}

const available = (overrides: Partial<AgentInfo> = {}): AgentInfo => ({
  agentType: 'codex',
  name: 'Codex',
  status: 'available',
  path: '/opt/homebrew/bin/codex',
  version: '0.46.0',
  reason: null,
  capabilities: { assignSessionId: false, resumeById: true, continueLast: true, resumePicker: true },
  docsUrl: CODEX_DOCS_URL,
  ...overrides,
});

describe('codexCapabilitiesFromHelp', () => {
  it('needs the resume subcommand; --last from resume --help', () => {
    expect(codexCapabilitiesFromHelp(CODEX_HELP, CODEX_RESUME_HELP)).toEqual({
      assignSessionId: false,
      resumeById: true,
      continueLast: true,
      resumePicker: true,
    });
    expect(codexCapabilitiesFromHelp(CODEX_HELP, null)).toMatchObject({ resumeById: true, continueLast: false });
    expect(codexCapabilitiesFromHelp(CODEX_HELP, 'Options:\n  --all  all')).toMatchObject({ continueLast: false });
    // Prose mentions are not a subcommand.
    expect(codexCapabilitiesFromHelp('Usage: codex\n  You can resume later with the TUI', CODEX_RESUME_HELP).resumeById).toBe(false);
    expect(codexCapabilitiesFromHelp('Commands:\n  resumed  x\n  exec  y', CODEX_RESUME_HELP).resumeById).toBe(false);
  });
});

describe('Codex adapter: detect (fake executables)', () => {
  const adapter = createCodexAdapter({ timeoutMs: 1000 });

  it('detects an available install without starting a session', async () => {
    const dir = makeTmpDir();
    const exe = fakeCodex(dir);
    const info = await adapter.detect(fakeEnvironment(dir));
    expect(info).toEqual(available({ path: exe }));
    expect(fs.existsSync(path.join(dir, 'STARTED'))).toBe(false);
  });

  it('reports missing when codex is not in PATH', async () => {
    const info = await adapter.detect(fakeEnvironment(makeTmpDir()));
    expect(info).toMatchObject({ status: 'missing', path: null, version: null, docsUrl: CODEX_DOCS_URL });
    expect(info.reason).toMatch(/not found/);
  });

  it('a failing --version gives version null, not an error', async () => {
    const dir = makeTmpDir();
    fakeCodex(dir, { versionBody: 'exit 2' });
    const info = await adapter.detect(fakeEnvironment(dir));
    expect(info.status).toBe('available');
    expect(info.version).toBeNull();
  });

  it('reports unsupported without a resume subcommand', async () => {
    const dir = makeTmpDir();
    fakeCodex(dir, { help: 'Commands:\n  exec  Run\n  login  Login\n\nOptions:\n  -h, --help  Print help' });
    const info = await adapter.detect(fakeEnvironment(dir));
    expect(info.status).toBe('unsupported');
    expect(info.reason).toMatch(/Version incompatible/);
    expect(info.version).toBe('0.46.0');
  });

  it('is available without --last (continueLast false)', async () => {
    const dir = makeTmpDir();
    fakeCodex(dir, { resumeHelp: 'Options:\n  --all  Show all\n  -h, --help  Print help' });
    const info = await adapter.detect(fakeEnvironment(dir));
    expect(info.status).toBe('available');
    expect(info.capabilities).toEqual({ assignSessionId: false, resumeById: true, continueLast: false, resumePicker: true });
  });

  it('a failing resume --help only disables continueLast', async () => {
    const dir = makeTmpDir();
    fakeCodex(dir, { resumeHelpBody: 'exit 1' });
    const info = await adapter.detect(fakeEnvironment(dir));
    expect(info.status).toBe('available');
    expect(info.capabilities.continueLast).toBe(false);
  });

  it('reports error when --help fails or hangs (bounded)', async () => {
    const failing = makeTmpDir();
    fakeCodex(failing, { helpBody: 'exit 3' });
    expect(await adapter.detect(fakeEnvironment(failing))).toMatchObject({ status: 'error', path: path.join(failing, 'codex') });

    const hanging = makeTmpDir();
    fakeCodex(hanging, { helpBody: 'sleep 30' });
    const started = Date.now();
    const info = await createCodexAdapter({ timeoutMs: 300 }).detect(fakeEnvironment(hanging));
    expect(Date.now() - started).toBeLessThan(3000);
    expect(info.status).toBe('error');
    expect(info.reason).toMatch(/codex --help timed out/);
  });

  it('PATH order: the first codex wins', async () => {
    const a = makeTmpDir();
    const b = makeTmpDir();
    fakeCodex(a, { versionBody: "echo 'codex-cli 1.0.0'" });
    fakeCodex(b, { versionBody: "echo 'codex-cli 2.0.0'" });
    expect((await adapter.detect(fakeEnvironment(b, a))).version).toBe('2.0.0');
  });
});

describe('Codex adapter: commands', () => {
  const adapter = createCodexAdapter();

  it('start: codex (assignedSessionId ignored)', () => {
    expect(adapter.buildStartCommand({ installation: available() })).toEqual({ executable: '/opt/homebrew/bin/codex', args: [] });
    expect(adapter.buildStartCommand({ installation: available(), assignedSessionId: UUID }).args).toEqual([]);
  });

  it('resume: by id, --last, picker', () => {
    const installation = available();
    expect(adapter.buildResumeCommand({ installation, mode: 'by-id', externalSessionId: UUID }).args).toEqual(['resume', UUID]);
    expect(adapter.buildResumeCommand({ installation, mode: 'continue-last' }).args).toEqual(['resume', '--last']);
    expect(adapter.buildResumeCommand({ installation, mode: 'picker' }).args).toEqual(['resume']);
    expect(quoteCommandLine(adapter.buildResumeCommand({ installation, mode: 'by-id', externalSessionId: UUID }))).toBe(
      `/opt/homebrew/bin/codex resume ${UUID}`,
    );
  });

  it('rejects invalid ids, unsupported modes and unavailable installs', () => {
    expect(() => adapter.buildResumeCommand({ installation: available(), mode: 'by-id', externalSessionId: '--last' })).toThrow(TypeError);
    const noLast = available({ capabilities: { assignSessionId: false, resumeById: true, continueLast: false, resumePicker: true } });
    expect(() => adapter.buildResumeCommand({ installation: noLast, mode: 'continue-last' })).toThrow(AgentResumeUnsupportedError);
    expect(() => adapter.buildStartCommand({ installation: available({ status: 'missing', path: null }) })).toThrow(AgentUnavailableError);
    expect(() => adapter.buildStartCommand({ installation: available({ agentType: 'claude-code' }) })).toThrow(TypeError);
  });
});

describe('Codex adapter: fallback locations (ChatGPT app bundle)', () => {
  it('finds codex in a fallback dir only when it is not on the PATH (PATH wins)', async () => {
    const onPath = makeTmpDir();
    const bundle = makeTmpDir();
    const bundled = fakeCodex(bundle);
    const env = { pathDirs: [makeTmpDir()], env: { PATH: '/usr/bin:/bin' } };
    expect((await createCodexAdapter({ fallbackDirs: [bundle] }).detect(env)).path).toBe(bundled);
    const first = fakeCodex(onPath);
    const withPath = { pathDirs: [onPath], env: { PATH: `${onPath}:/usr/bin:/bin` } };
    expect((await createCodexAdapter({ fallbackDirs: [bundle] }).detect(withPath)).path).toBe(first);
    const none = await createCodexAdapter({ fallbackDirs: [] }).detect(env);
    expect(none.status).toBe('missing');
  });

  it('default fallback dirs point at the ChatGPT bundle and can be disabled (test hook)', () => {
    expect(defaultCodexFallbackDirs('/Users/x', {})).toEqual([
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin',
      '/Users/x/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin',
    ]);
    expect(defaultCodexFallbackDirs('/Users/x', { TERMHUB_AGENT_DISABLE_FALLBACK: '1' })).toEqual([]);
  });
});

describe('Codex adapter: REAL environment (only --help / --version are run)', () => {
  const bundled = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex';
  it('detection is consistent with the login-shell PATH and the ChatGPT bundle', async () => {
    const environment = await resolveAgentEnvironment({ baseEnv: { ...cleanProcessEnv(), PATH: '/usr/bin:/bin' } });
    // Real fallback dirs (the suite disables them by default via the test hook).
    const adapter = createCodexAdapter({ fallbackDirs: defaultCodexFallbackDirs(os.homedir(), {}) });
    const info = await adapter.detect(environment);
    const real = loginShellCommandV('codex') ?? (fs.existsSync(bundled) ? bundled : null);
    if (real) {
      expect(info.path).toBe(real);
      expect(info.status).toBe('available');
      expect(info.version).toMatch(/^\d+\.\d+/);
      expect(info.capabilities).toEqual({ assignSessionId: false, resumeById: true, continueLast: true, resumePicker: true });
    } else {
      expect(info.status).toBe('missing');
      expect(info.path).toBeNull();
    }
  });
});

describe('Codex adapter: detectDetailed (Phase 3)', () => {
  const adapter = createCodexAdapter({ timeoutMs: 1000, fallbackDirs: [] });

  it('returns the same info as detect plus the top-level --help (not the resume help)', async () => {
    const dir = makeTmpDir();
    const exe = fakeCodex(dir);
    const detailed = await adapter.detectDetailed!(fakeEnvironment(dir));
    expect(detailed.info).toEqual(available({ path: exe }));
    expect(detailed.help).toBe(`${CODEX_HELP}\n`);
    expect(await adapter.detect(fakeEnvironment(dir))).toEqual(detailed.info);
    expect(fs.existsSync(path.join(dir, 'STARTED'))).toBe(false);
  });

  it('help null when missing or when --help fails; kept when --version fails', async () => {
    expect((await adapter.detectDetailed!(fakeEnvironment(makeTmpDir()))).help).toBeNull();
    const failing = makeTmpDir();
    fakeCodex(failing, { helpBody: 'exit 3' });
    expect(await adapter.detectDetailed!(fakeEnvironment(failing))).toMatchObject({ info: { status: 'error' }, help: null });
    const noVersion = makeTmpDir();
    fakeCodex(noVersion, { versionBody: 'exit 2' });
    const detailed = await adapter.detectDetailed!(fakeEnvironment(noVersion));
    expect(detailed.info).toMatchObject({ status: 'available', version: null });
    expect(detailed.help).toBe(`${CODEX_HELP}\n`);
  });
});
