import { describe, expect, it } from 'vitest';
import { PathMapper } from './path-mapper';
import { wslSkillRoots, wslClaudeProjectsDir } from './wsl-roots';
import { translateTerminalPath } from './wsl-terminal-path';

const wsl = { mapper: new PathMapper({ distro: 'Ubuntu' }), home: '/home/me' };

describe('translateTerminalPath', () => {
  it.each([
    ['/mnt/c/Users/me/a b.txt', 'C:\\Users\\me\\a b.txt'],
    ['/home/me/proj/src/x.ts', '\\\\wsl$\\Ubuntu\\home\\me\\proj\\src\\x.ts'],
    ['~/notes.md', '\\\\wsl$\\Ubuntu\\home\\me\\notes.md'],
    ['~', '\\\\wsl$\\Ubuntu\\home\\me'],
    ['C:\\Users\\me\\x', 'C:\\Users\\me\\x'],
  ])('%s -> %s', (input, out) => expect(translateTerminalPath(input, wsl)).toBe(out));

  it.each(['relative/x', './x', '../x', '~other/x', '', '/a\0b'])('refuses %j', (input) => expect(translateTerminalPath(input, wsl)).toBeNull());
});

describe('WSL roots (Windows paths of the distribution files)', () => {
  it('skills roots and Claude projects directory', () => {
    expect(wslSkillRoots(wsl)).toEqual({
      home: '\\\\wsl$\\Ubuntu\\home\\me',
      etcRoot: '\\\\wsl$\\Ubuntu\\etc',
      claudeManagedRoot: '\\\\wsl$\\Ubuntu\\etc\\claude-code',
      codexHome: null,
    });
    expect(wslClaudeProjectsDir(wsl)).toBe('\\\\wsl$\\Ubuntu\\home\\me\\.claude\\projects');
  });
});
