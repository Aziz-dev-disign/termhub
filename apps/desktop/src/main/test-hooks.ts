import { statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { SkillRoots } from '@termhub/agents';
import { DISABLE_FALLBACK_ENV, EXTRA_PATH_ENV } from '@termhub/agents';
import { GIT_PATH_ENV } from '@termhub/git';
import { FAKE_LOGIN_ITEM_MODES, type FakeLoginItemMode } from './services/login-item';
import { FAKE_SYSTEM_APPEARANCES, type FakeSystemAppearance } from './services/system-theme';

/** Test-only hook: absolute path of the tmux executable. */
export const TMUX_PATH_ENV = 'TERMHUB_TMUX_PATH';
/** Test-only hook (Phase 10): absolute path of the database offered by "Import from the development version". */
export const IMPORT_SOURCE_ENV = 'TERMHUB_IMPORT_SOURCE';
/**
 * Test-only hook (update notice): `http://127.0.0.1:<port>/...` endpoint
 * replacing the GitHub "latest release" API. Setting it also enables update
 * checks in a development build (otherwise 'unsupported'). Anything else is ignored.
 */
export const UPDATE_URL_ENV = 'TERMHUB_UPDATE_URL';
/** Test-only hook (update notice): delay of the first check after startup, in ms (0..600000). */
export const UPDATE_INITIAL_DELAY_ENV = 'TERMHUB_UPDATE_INITIAL_DELAY_MS';
/**
 * Test-only hook (Settings lot 3): replaces the macOS login item with an
 * in-memory fake (`not-registered` | `enabled` | `requires-approval` |
 * `not-found` | `fail`; see createFakeLoginItemBackend). Tests never touch
 * the real login items. Anything else is ignored.
 */
export const LOGIN_ITEM_FAKE_ENV = 'TERMHUB_LOGIN_ITEM_FAKE';
/**
 * Test-only hook (Settings lot 4): replaces the macOS light / dark appearance
 * seen by TermHub with an in-memory value (`dark` | `light`). While set, e2e
 * tests simulate a macOS switch from the main process with
 * `process.emit(SYSTEM_APPEARANCE_TEST_EVENT, 'light' | 'dark')`. The real
 * macOS appearance is never read for 'system' nor changed. Anything else is ignored.
 */
export const SYSTEM_APPEARANCE_FAKE_ENV = 'TERMHUB_SYSTEM_APPEARANCE_FAKE';
/** Process event listened to only when TERMHUB_SYSTEM_APPEARANCE_FAKE is honoured. */
export const SYSTEM_APPEARANCE_TEST_EVENT = 'termhub:test-system-appearance';

/**
 * Test-only hook (Settings lot 6): comma-separated BCP 47 tags replacing
 * `app.getPreferredSystemLanguages()` (e.g. `fr-FR,en-US`), so that tests never
 * depend on the machine's language. Malformed tags are dropped; nothing valid
 * means the hook is ignored.
 */
export const SYSTEM_LANGUAGES_FAKE_ENV = 'TERMHUB_SYSTEM_LANGUAGES_FAKE';

/**
 * Test-only hook (Agent Intelligence phase 1): `1` replaces "Reveal in Finder"
 * (`shell.showItemInFolder`) by an in-memory recorder, so tests never open
 * Finder. Each revealed absolute path is appended to
 * `globalThis[REVEAL_FAKE_GLOBAL]` in the MAIN process (bounded); e2e reads it
 * with `electronApp.evaluate(() => globalThis.__termhubRevealed ?? [])`.
 * Anything else than `1` is ignored.
 */
export const REVEAL_FAKE_ENV = 'TERMHUB_REVEAL_FAKE';
/** Main-process global holding the paths recorded while TERMHUB_REVEAL_FAKE is honoured. */
export const REVEAL_FAKE_GLOBAL = '__termhubRevealed';
const MAX_RECORDED_REVEALS = 100;

/**
 * Test-only hook (Agent Intelligence phase 2): absolute path of an existing
 * directory replacing the skill roots, so tests never read the real skills:
 * `{ home: <dir>/home, etcRoot: <dir>/etc, claudeManagedRoot: <dir>/managed,
 * codexHome: null }`. Anything else (relative, missing, not a directory) is ignored.
 */
export const SKILLS_ROOTS_FAKE_ENV = 'TERMHUB_SKILLS_ROOTS_FAKE';
/** Simulates a missing WSL prerequisite (problem name) so the guide / installer UI can be tested on any OS. */
export const WSL_SETUP_FAKE_ENV = 'TERMHUB_WSL_SETUP_FAKE';
export const WSL_SETUP_FAKE_PROBLEMS = ['wsl-missing', 'no-distro', 'distro-not-found', 'distro-unavailable', 'tmux-missing'] as const;

/**
 * Every `TERMHUB_*` variable read by TermHub, apart from TERMHUB_TMUX_SOCKET
 * (config.ts: honoured in all builds, it only isolates). Each is test-only.
 */
export const TEST_HOOK_ENV_NAMES = [
  TMUX_PATH_ENV,
  GIT_PATH_ENV,
  EXTRA_PATH_ENV,
  DISABLE_FALLBACK_ENV,
  IMPORT_SOURCE_ENV,
  UPDATE_URL_ENV,
  UPDATE_INITIAL_DELAY_ENV,
  LOGIN_ITEM_FAKE_ENV,
  SYSTEM_APPEARANCE_FAKE_ENV,
  SYSTEM_LANGUAGES_FAKE_ENV,
  REVEAL_FAKE_ENV,
  SKILLS_ROOTS_FAKE_ENV,
  WSL_SETUP_FAKE_ENV,
] as const;

/**
 * Test hooks, read ONCE at startup and passed explicitly to the services
 * (packages never read them from process.env on their own in the app).
 * Phase 10 (L5): all of them are ignored when the app is packaged.
 */
export interface TestHooks {
  /** TERMHUB_TMUX_PATH (validated later by resolveExplicitTmuxPath: invalid -> TMUX_NOT_FOUND). */
  tmuxPath?: string;
  /** TERMHUB_GIT_PATH (validated by locateGit: invalid -> Git unavailable). */
  gitPath?: string;
  /** TERMHUB_AGENT_DISABLE_FALLBACK=1: no Codex lookup in the ChatGPT app bundle. */
  agentDisableFallback: boolean;
  /** TERMHUB_IMPORT_SOURCE, only when absolute. */
  importSource?: string;
  /** TERMHUB_UPDATE_URL, only a loopback `http://127.0.0.1:<port>/` URL (see isLoopbackTestUrl). */
  updateUrl?: string;
  /** TERMHUB_UPDATE_INITIAL_DELAY_MS, only an integer in 0..600000. */
  updateInitialDelayMs?: number;
  /** TERMHUB_LOGIN_ITEM_FAKE, only one of FAKE_LOGIN_ITEM_MODES. */
  loginItemFake?: FakeLoginItemMode;
  /** TERMHUB_SYSTEM_APPEARANCE_FAKE, only one of FAKE_SYSTEM_APPEARANCES. */
  systemAppearanceFake?: FakeSystemAppearance;
  /** TERMHUB_SYSTEM_LANGUAGES_FAKE, only well-formed language tags (at least one). */
  systemLanguagesFake?: readonly string[];
  /** TERMHUB_REVEAL_FAKE=1: reveal records the path instead of opening Finder. */
  revealFake: boolean;
  /** TERMHUB_SKILLS_ROOTS_FAKE, only an absolute existing directory (roots derived from it). */
  skillsRootsFake?: SkillRoots;
  /** TERMHUB_WSL_SETUP_FAKE: one of WSL_SETUP_FAKE_PROBLEMS. */
  wslSetupFake?: (typeof WSL_SETUP_FAKE_PROBLEMS)[number];
}

const MAX_UPDATE_INITIAL_DELAY_MS = 600_000;

/** `http://127.0.0.1:<port>/...` without credentials: the only accepted update test endpoint. */
export function isLoopbackTestUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return (
    url.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    url.port !== '' &&
    url.username === '' &&
    url.password === ''
  );
}

function parseDelay(raw: string | undefined): number | undefined {
  if (raw === undefined || !/^\d{1,6}$/.test(raw)) return undefined;
  const value = Number(raw);
  return value <= MAX_UPDATE_INITIAL_DELAY_MS ? value : undefined;
}

function parseLoginItemFake(raw: string | undefined): FakeLoginItemMode | undefined {
  return FAKE_LOGIN_ITEM_MODES.find((mode) => mode === raw);
}

function parseSystemAppearanceFake(raw: string | undefined): FakeSystemAppearance | undefined {
  return FAKE_SYSTEM_APPEARANCES.find((value) => value === raw);
}

const MAX_FAKE_LANGUAGES = 16;
/** Language[-script][-region…] subtags only: no spaces, quotes or anything else. */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{1,8})*$/;

function parseSystemLanguagesFake(raw: string | undefined): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  const tags = raw
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => LANGUAGE_TAG.test(tag))
    .slice(0, MAX_FAKE_LANGUAGES);
  return tags.length > 0 ? tags : undefined;
}

function defaultIsDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function parseSkillsRootsFake(raw: string | undefined, isDirectory: (path: string) => boolean): SkillRoots | undefined {
  if (raw === undefined || !isAbsolute(raw) || !isDirectory(raw)) return undefined;
  return { home: join(raw, 'home'), etcRoot: join(raw, 'etc'), claudeManagedRoot: join(raw, 'managed'), codexHome: null };
}

function nonEmpty(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

export function readTestHooks(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
  isDirectory: (path: string) => boolean = defaultIsDirectory,
): TestHooks {
  if (isPackaged) return { agentDisableFallback: false, revealFake: false };
  const tmuxPath = nonEmpty(env, TMUX_PATH_ENV);
  const gitPath = nonEmpty(env, GIT_PATH_ENV);
  const importSource = nonEmpty(env, IMPORT_SOURCE_ENV);
  const updateUrl = nonEmpty(env, UPDATE_URL_ENV);
  const updateInitialDelayMs = parseDelay(nonEmpty(env, UPDATE_INITIAL_DELAY_ENV));
  const loginItemFake = parseLoginItemFake(nonEmpty(env, LOGIN_ITEM_FAKE_ENV));
  const systemAppearanceFake = parseSystemAppearanceFake(nonEmpty(env, SYSTEM_APPEARANCE_FAKE_ENV));
  const systemLanguagesFake = parseSystemLanguagesFake(nonEmpty(env, SYSTEM_LANGUAGES_FAKE_ENV));
  const wslFakeRaw = nonEmpty(env, WSL_SETUP_FAKE_ENV);
  const wslSetupFake = WSL_SETUP_FAKE_PROBLEMS.find((p) => p === wslFakeRaw);
  const skillsRootsFake = parseSkillsRootsFake(nonEmpty(env, SKILLS_ROOTS_FAKE_ENV), isDirectory);
  return {
    ...(tmuxPath !== undefined ? { tmuxPath } : {}),
    ...(gitPath !== undefined ? { gitPath } : {}),
    ...(wslSetupFake !== undefined ? { wslSetupFake } : {}),
    agentDisableFallback: env[DISABLE_FALLBACK_ENV] === '1',
    revealFake: env[REVEAL_FAKE_ENV] === '1',
    ...(importSource !== undefined && isAbsolute(importSource) ? { importSource } : {}),
    ...(updateUrl !== undefined && isLoopbackTestUrl(updateUrl) ? { updateUrl } : {}),
    ...(updateInitialDelayMs !== undefined ? { updateInitialDelayMs } : {}),
    ...(loginItemFake !== undefined ? { loginItemFake } : {}),
    ...(systemAppearanceFake !== undefined ? { systemAppearanceFake } : {}),
    ...(systemLanguagesFake !== undefined ? { systemLanguagesFake } : {}),
    ...(skillsRootsFake !== undefined ? { skillsRootsFake } : {}),
  };
}

/**
 * "Reveal in Finder" of the TERMHUB_REVEAL_FAKE hook: records the path in
 * `globalThis[REVEAL_FAKE_GLOBAL]` (last MAX_RECORDED_REVEALS) and opens nothing.
 */
export function createRevealRecorder(target: object = globalThis): (absolutePath: string) => void {
  return (absolutePath) => {
    const holder = target as Record<string, unknown>;
    const existing = holder[REVEAL_FAKE_GLOBAL];
    const recorded: string[] = Array.isArray(existing) ? (existing as string[]) : [];
    recorded.push(absolutePath);
    if (recorded.length > MAX_RECORDED_REVEALS) recorded.splice(0, recorded.length - MAX_RECORDED_REVEALS);
    holder[REVEAL_FAKE_GLOBAL] = recorded;
  };
}

/**
 * Base environment of agent detection (login-shell PATH probe). When
 * packaged, every `TERMHUB_*` variable is removed, so that
 * TERMHUB_AGENT_EXTRA_PATH (read by @termhub/agents from this environment)
 * has no effect. Unpackaged: unchanged.
 */
export function agentBaseEnv(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!isPackaged) return env;
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('TERMHUB_')) out[key] = value;
  }
  return out;
}
