import { describe, expect, it } from 'vitest';
import { trimInvisibleTrailingSpaces } from '../src/attach-state';

describe('trimInvisibleTrailingSpaces', () => {
  it('drops plain trailing spaces (so ^line$ search and copy match live output)', () => {
    expect(trimInvisibleTrailingSpaces('2998      ')).toBe('2998');
    expect(trimInvisibleTrailingSpaces('      ')).toBe('');
    expect(trimInvisibleTrailingSpaces('no-trailing')).toBe('no-trailing');
  });

  it('drops trailing spaces after a reset or a foreground-only colour', () => {
    expect(trimInvisibleTrailingSpaces('\x1b[41mred\x1b[0m   ')).toBe('\x1b[41mred\x1b[0m');
    expect(trimInvisibleTrailingSpaces('\x1b[1;32mok   ')).toBe('\x1b[1;32mok');
    expect(trimInvisibleTrailingSpaces('\x1b[38;5;196mfg   ')).toBe('\x1b[38;5;196mfg');
    expect(trimInvisibleTrailingSpaces('\x1b[38;2;10;20;30mfg   ')).toBe('\x1b[38;2;10;20;30mfg');
  });

  it('keeps trailing spaces that carry a visible attribute (TUI status bars)', () => {
    expect(trimInvisibleTrailingSpaces('\x1b[44mstatus   ')).toBe('\x1b[44mstatus   ');
    expect(trimInvisibleTrailingSpaces('\x1b[7mreverse   ')).toBe('\x1b[7mreverse   ');
    expect(trimInvisibleTrailingSpaces('\x1b[4mul   ')).toBe('\x1b[4mul   ');
    expect(trimInvisibleTrailingSpaces('\x1b[48;5;236mbg   ')).toBe('\x1b[48;5;236mbg   ');
    expect(trimInvisibleTrailingSpaces('\x1b[48;2;1;2;3mbg   ')).toBe('\x1b[48;2;1;2;3mbg   ');
    expect(trimInvisibleTrailingSpaces('\x1b[100mbright   ')).toBe('\x1b[100mbright   ');
  });

  it('treats an attribute switched off again as invisible', () => {
    expect(trimInvisibleTrailingSpaces('\x1b[44mx\x1b[49m   ')).toBe('\x1b[44mx\x1b[49m');
    expect(trimInvisibleTrailingSpaces('\x1b[7mx\x1b[27m   ')).toBe('\x1b[7mx\x1b[27m');
  });
});
