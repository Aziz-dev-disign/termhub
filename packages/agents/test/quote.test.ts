import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { quoteCommandLine } from '../src';

const q = (...args: string[]): string => quoteCommandLine({ executable: '/usr/bin/printf', args });

/** Runs the quoted line in a real shell and returns the argv it received (one per line). */
function argvThroughShell(shell: '/bin/zsh' | '/bin/bash' | '/bin/sh', args: string[]): string[] {
  const line = quoteCommandLine({ executable: '/usr/bin/printf', args: ['%s\\0', ...args] });
  const out = execFileSync(shell, ['-c', line], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } });
  const parts = out.split('\0');
  parts.pop();
  return parts;
}

describe('quoteCommandLine', () => {
  it('leaves safe tokens unquoted', () => {
    expect(quoteCommandLine({ executable: '/Users/me/.local/bin/claude', args: ['--session-id', '0b6f4c3e-1a2b-4c3d-8e9f-001122334455'] })).toBe(
      '/Users/me/.local/bin/claude --session-id 0b6f4c3e-1a2b-4c3d-8e9f-001122334455',
    );
    expect(q('a_b@c%d+e=f:g,h.i/j-k')).toBe('/usr/bin/printf a_b@c%d+e=f:g,h.i/j-k');
    expect(quoteCommandLine({ executable: '/opt/codex', args: [] })).toBe('/opt/codex');
  });

  it('single-quotes everything else', () => {
    expect(q('hello world')).toBe("/usr/bin/printf 'hello world'");
    expect(q('$HOME')).toBe("/usr/bin/printf '$HOME'");
    expect(q('`id`')).toBe("/usr/bin/printf '`id`'");
    expect(q('$(rm -rf /)')).toBe("/usr/bin/printf '$(rm -rf /)'");
    expect(q('a;b|c&d>e<f')).toBe("/usr/bin/printf 'a;b|c&d>e<f'");
    expect(q('*?[x]{a,b}~!#')).toBe("/usr/bin/printf '*?[x]{a,b}~!#'");
    expect(q('"double"')).toBe(`/usr/bin/printf '"double"'`);
    expect(q('back\\slash')).toBe("/usr/bin/printf 'back\\slash'");
    expect(q('café')).toBe("/usr/bin/printf 'café'");
    expect(quoteCommandLine({ executable: '/Applications/My Tools/claude', args: [] })).toBe("'/Applications/My Tools/claude'");
  });

  it('escapes embedded single quotes', () => {
    expect(q("it's")).toBe("/usr/bin/printf 'it'\\''s'");
    expect(q("'")).toBe("/usr/bin/printf ''\\'''");
  });

  it('quotes the empty string and tokens starting with "=" (zsh EQUALS expansion)', () => {
    expect(q('')).toBe("/usr/bin/printf ''");
    expect(q('=ls')).toBe("/usr/bin/printf '=ls'");
    expect(q('a=b')).toBe('/usr/bin/printf a=b');
  });

  it('rejects control characters (no newline can ever be typed)', () => {
    for (const bad of ['a\nb', 'a\rb', 'a\u0000b', 'tab\t', 'esc\u001b[31m', 'del\u007f', 'c1\u0085', 'c1\u009b']) {
      expect(() => q(bad)).toThrow(TypeError);
    }
    expect(() => quoteCommandLine({ executable: '/bin/x\n', args: [] })).toThrow(TypeError);
  });

  it('rejects a relative or missing executable and non-string args', () => {
    expect(() => quoteCommandLine({ executable: 'claude', args: [] })).toThrow(TypeError);
    expect(() => quoteCommandLine({ executable: '', args: [] })).toThrow(TypeError);
    expect(() => quoteCommandLine({ executable: '/bin/x', args: [42 as unknown as string] })).toThrow(TypeError);
    expect(() => quoteCommandLine({ executable: '/bin/x', args: 'a' as unknown as string[] })).toThrow(TypeError);
    expect(() => quoteCommandLine(null as unknown as { executable: string; args: string[] })).toThrow(TypeError);
  });

  it('never outputs a newline', () => {
    const line = q('a b', "c'd", '$e', 'é ü 日本 🙂');
    expect(line).not.toMatch(/[\n\r]/);
  });

  const tricky = [
    'plain',
    'with space',
    "it's",
    "''",
    '"',
    '$HOME',
    '${PATH}',
    '`id`',
    '$(echo pwned)',
    '\\',
    '\\n',
    '!!',
    '!$',
    '~',
    '~root',
    '*',
    '?',
    '[a]',
    '{a,b}',
    '=ls',
    '%1',
    '#comment',
    ';',
    '&&',
    '|',
    '>out',
    '<in',
    '-n',
    '--',
    '',
    'é ü 日本 🙂',
    'a b',
  ];

  for (const shell of ['/bin/zsh', '/bin/bash', '/bin/sh'] as const) {
    it(`round-trips every token unchanged through ${shell}`, () => {
      expect(argvThroughShell(shell, tricky)).toEqual(tricky);
    });
  }
});
