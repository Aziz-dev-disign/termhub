import { describe, expect, it } from 'vitest';
import { PathMapper, PathMappingError } from './path-mapper';

const m = new PathMapper({ distro: 'Ubuntu' });

describe('PathMapper.toWsl', () => {
  it.each([
    ['C:\\Users\\Zoé\\Mon Projet', '/mnt/c/Users/Zoé/Mon Projet'],
    ['D:\\', '/mnt/d'],
    ['d:/work/app', '/mnt/d/work/app'],
    ['C:\\a\\..\\b', '/mnt/c/b'],
    ['C:\\Users\\naïve 日本\\x', '/mnt/c/Users/naïve 日本/x'],
    ['\\\\?\\C:\\long\\path', '/mnt/c/long/path'],
    ['\\\\wsl$\\Ubuntu\\home\\me\\proj', '/home/me/proj'],
    ['\\\\wsl.localhost\\ubuntu\\home\\me', '/home/me'],
    ['\\\\wsl$\\Ubuntu', '/'],
  ])('%s -> %s', (input, expected) => expect(m.toWsl(input)).toBe(expected));

  it.each(['', 'relative\\dir', 'C:folder', '/home/me', '\\\\server\\share\\x', '\\\\wsl$\\Debian\\home', 'C:\\a\0b', '\\\\?\\UNC\\srv\\s'])(
    'refuses %j',
    (input) => expect(() => m.toWsl(input)).toThrow(PathMappingError),
  );

  it('honours a custom automount root', () => {
    expect(new PathMapper({ distro: 'Ubuntu', automountRoot: '/' }).toWsl('C:\\x')).toBe('/c/x');
  });

  it('never lets .. climb out of the root', () => {
    expect(m.toWsl('\\\\wsl$\\Ubuntu\\..\\..\\etc')).toBe('/etc');
  });
});

describe('PathMapper.toWindows', () => {
  it.each([
    ['/mnt/c/Users/Zoé/Mon Projet', 'C:\\Users\\Zoé\\Mon Projet'],
    ['/mnt/d', 'D:\\'],
    ['/home/me/proj', '\\\\wsl$\\Ubuntu\\home\\me\\proj'],
    ['/', '\\\\wsl$\\Ubuntu\\'],
    ['/mnt/wsl/x', '\\\\wsl$\\Ubuntu\\mnt\\wsl\\x'],
    ['/home/me/', '\\\\wsl$\\Ubuntu\\home\\me'],
  ])('%s -> %s', (input, expected) => expect(m.toWindows(input)).toBe(expected));

  it('round-trips', () => {
    for (const p of ['C:\\Users\\a b\\é', '\\\\wsl$\\Ubuntu\\home\\me\\x y']) expect(m.toWindows(m.toWsl(p))).toBe(p);
  });

  it('refuses relative or NUL paths', () => {
    expect(() => m.toWindows('home/me')).toThrow(PathMappingError);
    expect(() => m.toWindows('/a\0')).toThrow(PathMappingError);
  });
});
