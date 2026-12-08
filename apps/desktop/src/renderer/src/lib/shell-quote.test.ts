import { describe, expect, it } from 'vitest';
import { dropText, shellQuotePath } from './shell-quote';

describe('shellQuotePath', () => {
  it('keeps safe paths, single-quotes the rest', () => {
    expect(shellQuotePath('/Users/me/file.txt')).toBe('/Users/me/file.txt');
    expect(shellQuotePath('/Users/me/My File (1).png')).toBe(`'/Users/me/My File (1).png'`);
    expect(shellQuotePath(`/tmp/it's $HOME; rm -rf ~`)).toBe(`'/tmp/it'\\''s $HOME; rm -rf ~'`);
    expect(shellQuotePath('/tmp/é à.txt')).toBe(`'/tmp/é à.txt'`);
  });
  it('refuses empty paths and control characters (a newline would run the line)', () => {
    expect(shellQuotePath('')).toBeNull();
    expect(shellQuotePath('/tmp/a\nrm -rf ~')).toBeNull();
    expect(shellQuotePath('/tmp/a\u001b[31m')).toBeNull();
  });
});

describe('dropText', () => {
  it('joins quoted paths with a trailing space, skipping refused ones', () => {
    expect(dropText(['/a/b', '/c d'])).toBe(`/a/b '/c d' `);
    expect(dropText(['/x\ny'])).toBe('');
    expect(dropText([])).toBe('');
  });
});
