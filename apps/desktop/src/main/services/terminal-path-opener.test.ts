import { describe, expect, it, vi } from 'vitest';

import { openTerminalPath, type TerminalPathOpenerDeps } from './terminal-path-opener';

type Info = { isFile: boolean; isDirectory: boolean; executable: boolean } | null;
const FILE: Info = { isFile: true, isDirectory: false, executable: false };

function setup(info: Info, openError = ''): { deps: TerminalPathOpenerDeps; openPath: ReturnType<typeof vi.fn>; reveal: ReturnType<typeof vi.fn> } {
  const openPath = vi.fn(async () => openError);
  const reveal = vi.fn();
  return { deps: { home: () => '/Users/me', inspect: async () => info, openPath, reveal }, openPath, reveal };
}

describe('openTerminalPath', () => {
  it('opens an existing regular file with the default app', async () => {
    const { deps, openPath, reveal } = setup(FILE);
    expect(await openTerminalPath('/private/tmp/x/verif.sql', deps)).toEqual({ outcome: 'opened' });
    expect(openPath).toHaveBeenCalledWith('/private/tmp/x/verif.sql');
    expect(reveal).not.toHaveBeenCalled();
  });

  it('expands ~/ and opens folders', async () => {
    const { deps, openPath } = setup({ isFile: false, isDirectory: true, executable: true });
    expect(await openTerminalPath('~/Documents', deps)).toEqual({ outcome: 'opened' });
    expect(openPath).toHaveBeenCalledWith('/Users/me/Documents');
  });

  it('reveals instead of opening anything that could run', async () => {
    for (const path of ['/a/run.sh', '/a/x.command', '/Applications/X.app', '/a/i.pkg', '/a/s.py', '/a/l.webloc']) {
      const { deps, openPath, reveal } = setup(FILE);
      expect(await openTerminalPath(path, deps), path).toEqual({ outcome: 'revealed' });
      expect(reveal).toHaveBeenCalledWith(path);
      expect(openPath).not.toHaveBeenCalled();
    }
    const exec = setup({ isFile: true, isDirectory: false, executable: true });
    expect(await openTerminalPath('/a/tool', exec.deps)).toEqual({ outcome: 'revealed' });
    expect(exec.openPath).not.toHaveBeenCalled();
  });

  it('refuses relative paths and NUL bytes; reports missing files', async () => {
    const { deps, openPath } = setup(FILE);
    expect(await openTerminalPath('relative/file.txt', deps)).toEqual({ outcome: 'refused' });
    expect(await openTerminalPath('./file.txt', deps)).toEqual({ outcome: 'refused' });
    expect(await openTerminalPath('/a/b\0c', deps)).toEqual({ outcome: 'refused' });
    expect(openPath).not.toHaveBeenCalled();
    expect(await openTerminalPath('/nope', setup(null).deps)).toEqual({ outcome: 'not-found' });
    expect(await openTerminalPath('/dev/x', setup({ isFile: false, isDirectory: false, executable: false }).deps)).toEqual({ outcome: 'refused' });
  });

  it('reports a failure when the system cannot open the file', async () => {
    expect(await openTerminalPath('/a/b.txt', setup(FILE, 'No application').deps)).toEqual({ outcome: 'failed' });
  });
});

describe('OpenTerminalPathRequestSchema', () => {
  it('is strict and bounded', async () => {
    const { OpenTerminalPathRequestSchema } = await import('@termhub/shared');
    expect(OpenTerminalPathRequestSchema.safeParse({ path: '/a/b' }).success).toBe(true);
    for (const bad of [{}, { path: '' }, { path: 'x'.repeat(1025) }, { path: '/a', extra: 1 }, { path: 5 }, null, '/a']) {
      expect(OpenTerminalPathRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('openTerminalPath: translate (WSL)', () => {
  const base = { openPath: vi.fn(async () => ''), reveal: vi.fn() };
  const inspect = async () => ({ isFile: true, isDirectory: false, executable: false });
  it('uses the translated path, refuses when it cannot be translated, never opens Windows-runnable files', async () => {
    const seen: string[] = [];
    const deps = { ...base, inspect: async (p: string) => (seen.push(p), await inspect()), translate: (raw: string) => (raw.startsWith('/') ? `/translated${raw}` : null) };
    expect(await openTerminalPath('/home/me/a.txt', deps)).toEqual({ outcome: 'opened' });
    expect(seen[0]).toContain('translated');
    expect(await openTerminalPath('relative.txt', deps)).toEqual({ outcome: 'refused' });
    expect(await openTerminalPath('/home/me/setup.reg', deps)).toEqual({ outcome: 'revealed' });
    expect(await openTerminalPath('/home/me/run.cpl', deps)).toEqual({ outcome: 'revealed' });
  });
});
