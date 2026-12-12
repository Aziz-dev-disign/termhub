import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  configRegexpCommand,
  createGitClient,
  diffDriverNeutralizationArgs,
  GitSpawnError,
  MAX_FILTER_DRIVERS,
  numstatCommand,
  parseConfigSubsections,
  parseFilterDrivers,
  patchCommand,
  preflightContext,
  readChanges,
  REASON_CHANGES_UNEXPECTED,
  REASON_DIFF_UNEXPECTED,
  runCommand,
  safeDiffArgs,
  SHOW_TOPLEVEL_COMMAND,
  STATUS_COMMAND,
  type ScannedEntry,
} from '../src';
import { makeTmpDir, TEST_GIT_ENV, writeScript } from './helpers';

const CONTEXT = { root: '/repo', filters: ['lfs', 'Ev.Il'], diffDrivers: ['evil'] };

describe('parseConfigSubsections', () => {
  it('diff drivers: subsections only (diff.external / diff.noprefix ignored), case and dots kept', () => {
    const out =
      'diff.external\n/x/evil\0' +
      'diff.noprefix\ntrue\0' +
      'diff.evil.command\n/x/evil\0' +
      'diff.Ev.Il.textconv\ncat\0' +
      'diff.evil.cachetextconv\ntrue\0' +
      'diff.novalue.binary\0';
    expect(parseConfigSubsections(out, 'diff')).toEqual({ ok: true, names: ['evil', 'Ev.Il', 'novalue'] });
  });

  it('only keys of the requested section count', () => {
    expect(parseConfigSubsections('filter.lfs.clean\nx\0diff.a.textconv\ny\0', 'diff')).toEqual({ ok: true, names: ['a'] });
  });

  it('unsafe names and more than 64 drivers are refused (fail closed)', () => {
    expect(parseConfigSubsections('diff.a=b.command\nx\0', 'diff')).toEqual({ ok: false, reason: 'unsafe-name' });
    expect(parseConfigSubsections('diff.a\nb.command\0', 'diff')).toEqual({ ok: true, names: [] }); // key "diff.a", value "b.command"
    expect(parseConfigSubsections('diff.a\u0001b.command\nx\0', 'diff')).toEqual({ ok: false, reason: 'unsafe-name' });
    const many = Array.from({ length: MAX_FILTER_DRIVERS + 1 }, (_, i) => `diff.d${i}.textconv\nx\0`).join('');
    expect(parseConfigSubsections(many, 'diff')).toEqual({ ok: false, reason: 'too-many' });
  });

  it('parseFilterDrivers is unchanged (delegates to the generic parser)', () => {
    expect(parseFilterDrivers('filter.lfs.clean\nx\0diff.evil.command\ny\0')).toEqual({ ok: true, names: ['lfs'] });
  });

  it('diffDriverNeutralizationArgs empties command and textconv', () => {
    expect(diffDriverNeutralizationArgs(['evil', 'Ev.Il'])).toEqual([
      '-c',
      'diff.evil.command=',
      '-c',
      'diff.evil.textconv=',
      '-c',
      'diff.Ev.Il.command=',
      '-c',
      'diff.Ev.Il.textconv=',
    ]);
  });
});

describe('safeDiffArgs (single argv builder)', () => {
  const SAFETY_PREFIX = [
    '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', '/repo', '-c', 'diff.autoRefreshIndex=false', '--literal-pathspecs',
  ];

  it('every command carries the base options, literal pathspecs and both neutralizations before the subcommand', () => {
    const commands = [SHOW_TOPLEVEL_COMMAND, configRegexpCommand('diff'), STATUS_COMMAND, numstatCommand(true), numstatCommand(false), patchCommand(true), patchCommand(false, true)];
    for (const command of commands) {
      const argv = safeDiffArgs(CONTEXT, command);
      expect(argv.slice(0, SAFETY_PREFIX.length)).toEqual(SAFETY_PREFIX);
      const sub = argv.indexOf(command[0]!);
      const options = argv.slice(SAFETY_PREFIX.length, sub);
      expect(options).toEqual([
        '-c', 'filter.lfs.clean=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false',
        '-c', 'filter.Ev.Il.clean=', '-c', 'filter.Ev.Il.smudge=', '-c', 'filter.Ev.Il.process=', '-c', 'filter.Ev.Il.required=false',
        '-c', 'diff.evil.command=', '-c', 'diff.evil.textconv=',
      ]);
      expect(argv.slice(sub)).toEqual(command);
    }
  });

  it('every diff disables external diff, textconv, color and submodules', () => {
    for (const command of [numstatCommand(true), numstatCommand(false), patchCommand(true), patchCommand(false), patchCommand(true, true)]) {
      for (const flag of ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all']) expect(command).toContain(flag);
    }
    expect(numstatCommand(true)).toContain('--cached');
    expect(numstatCommand(false)).not.toContain('--cached');
    expect(numstatCommand(true)).not.toContain('-C');
    expect(numstatCommand(true, true)).toContain('-C');
    expect(patchCommand(false, true)).toEqual(expect.arrayContaining(['-C']));
    expect(STATUS_COMMAND).toEqual(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignore-submodules=all']);
  });

  it('paths only after `--`, verbatim (hostile names stay data)', () => {
    const hostile = ['--output=/tmp/x', '-x', '*', ':(top)', 'a\nb'];
    const argv = safeDiffArgs(CONTEXT, patchCommand(false), hostile);
    const dashdash = argv.indexOf('--');
    expect(dashdash).toBeGreaterThan(0);
    expect(argv.slice(dashdash + 1)).toEqual(hostile);
    expect(argv.slice(0, dashdash).some((arg) => hostile.includes(arg))).toBe(false);
    expect(safeDiffArgs(CONTEXT, STATUS_COMMAND)).not.toContain('--');
  });

  it('preflight context neutralizes nothing yet but keeps the base options', () => {
    expect(safeDiffArgs(preflightContext('/d'), SHOW_TOPLEVEL_COMMAND)).toEqual([
      '--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', '/d', '-c', 'diff.autoRefreshIndex=false', '--literal-pathspecs',
      'rev-parse', '--show-toplevel',
    ]);
  });
});

describe('runCommand + AbortSignal', () => {
  it('abort kills the whole process group and resolves `aborted`', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'child-survived');
    const slow = writeScript(tmp, 'slow', `(sleep 1; touch '${marker}') &\nsleep 5`);
    const controller = new AbortController();
    const started = Date.now();
    const pending = runCommand(slow, [], { env: TEST_GIT_ENV, signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    await expect(pending).resolves.toEqual({ ok: false, reason: 'aborted' });
    expect(Date.now() - started).toBeLessThan(2000);
    await new Promise((r) => setTimeout(r, 1500));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('an already aborted signal never spawns', async () => {
    const tmp = makeTmpDir();
    const marker = path.join(tmp, 'ran');
    const script = writeScript(tmp, 'touch-it', `touch '${marker}'`);
    const controller = new AbortController();
    controller.abort();
    await expect(runCommand(script, [], { env: TEST_GIT_ENV, signal: controller.signal })).resolves.toEqual({ ok: false, reason: 'aborted' });
    await new Promise((r) => setTimeout(r, 200));
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('a signal that is never aborted changes nothing; keepBytes returns the raw bytes', async () => {
    const tmp = makeTmpDir();
    const script = writeScript(tmp, 'out', `printf 'h\\377i'`);
    const result = await runCommand(script, [], { env: TEST_GIT_ENV, signal: new AbortController().signal, keepBytes: true });
    expect(result.ok && [...(result.bytes ?? [])]).toEqual([0x68, 0xff, 0x69]);
  });
});

describe('readChanges failure modes (fake git)', () => {
  it('a slow git aborted mid-read -> cancelled, quickly', async () => {
    const tmp = makeTmpDir();
    const slow = writeScript(tmp, 'git', 'sleep 5');
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 150);
    const started = Date.now();
    await expect(readChanges(tmp, { executable: slow, env: TEST_GIT_ENV, signal: controller.signal, now: () => 4 })).resolves.toEqual({
      state: 'cancelled',
      checkedAt: 4,
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('git that cannot be started -> GitSpawnError', async () => {
    const tmp = makeTmpDir();
    await expect(readChanges(tmp, { executable: path.join(tmp, 'no-such-git'), env: TEST_GIT_ENV })).rejects.toBeInstanceOf(GitSpawnError);
  });

  it('a git failure never echoes its output', async () => {
    const tmp = makeTmpDir();
    const bad = writeScript(tmp, 'git', `echo "secret/path" >&2\nexit 3`);
    await expect(readChanges(tmp, { executable: bad, env: TEST_GIT_ENV, now: () => 1 })).resolves.toEqual({
      state: 'error',
      reason: 'Git failed (exit code 3).',
      checkedAt: 1,
    });
  });
});

describe('createGitClient (changes)', () => {
  const ENTRY: ScannedEntry = {
    area: 'staged',
    kind: 'modified',
    path: 'a',
    originalPath: null,
    conflict: null,
    lines: null,
    binary: null,
    fingerprint: 'f',
  };
  const env = async () => ({ pathDirs: [], env: {} });

  it('git unavailable -> unavailable listing / error diff with the user-safe reason', async () => {
    const client = createGitClient({ resolveEnvironment: env, locate: async () => ({ ok: false, reason: 'nope' }), now: () => 2 });
    await expect(client.changes('/d')).resolves.toEqual({ state: 'unavailable', reason: 'nope', checkedAt: 2 });
    await expect(client.fileDiff(ENTRY, { root: '/d', headOid: null })).resolves.toEqual({ kind: 'error', reason: 'nope', base: null });
  });

  it('passes the located executable, env and signal; a spawn failure re-locates', async () => {
    const locate = vi.fn(async () => ({ ok: true as const, executable: '/fake/git' }));
    const readChangesFake = vi
      .fn()
      .mockRejectedValueOnce(new GitSpawnError())
      .mockResolvedValue({ state: 'missing', checkedAt: 1 });
    const readFileDiffFake = vi.fn(async () => ({ kind: 'cancelled' as const }));
    const client = createGitClient({ resolveEnvironment: env, locate, readChanges: readChangesFake, readFileDiff: readFileDiffFake, now: () => 3 });
    const signal = new AbortController().signal;
    await expect(client.changes('/d', { signal })).resolves.toEqual({ state: 'unavailable', reason: 'Git could not be started.', checkedAt: 3 });
    await expect(client.changes('/d', { signal })).resolves.toEqual({ state: 'missing', checkedAt: 1 });
    expect(locate).toHaveBeenCalledTimes(2);
    expect(readChangesFake.mock.calls[1]?.[1]).toMatchObject({ executable: '/fake/git', signal });
    await expect(client.fileDiff(ENTRY, { root: '/r', headOid: 'abc', signal })).resolves.toEqual({ kind: 'cancelled' });
    expect(readFileDiffFake).toHaveBeenCalledWith(ENTRY, expect.objectContaining({ executable: '/fake/git', root: '/r', headOid: 'abc', signal }));
  });

  it('unexpected errors -> fixed reasons', async () => {
    const boom = async (): Promise<never> => {
      throw new TypeError('bug');
    };
    const client = createGitClient({
      resolveEnvironment: env,
      locate: async () => ({ ok: true, executable: '/g' }),
      readChanges: boom,
      readFileDiff: boom,
      now: () => 9,
    });
    await expect(client.changes('/d')).resolves.toEqual({ state: 'error', reason: REASON_CHANGES_UNEXPECTED, checkedAt: 9 });
    await expect(client.fileDiff(ENTRY, { root: '/d', headOid: null })).resolves.toEqual({ kind: 'error', reason: REASON_DIFF_UNEXPECTED, base: null });
    expect(typeof client.resolveRevealPath).toBe('function');
  });
});
