import { describe, expect, it } from 'vitest';
import { parseStartupConfig, toStartupConfig } from './session-service';

describe('startup config round trip (stored JSON <-> SessionStartup)', () => {
  it('shell and command configs written by toStartupConfig are read back unchanged', () => {
    expect(parseStartupConfig(toStartupConfig({ mode: 'shell' }))).toEqual({ mode: 'shell' });
    expect(parseStartupConfig(toStartupConfig({ mode: 'command', command: 'npm run dev' }))).toEqual({
      mode: 'command',
      command: 'npm run dev',
    });
  });

  it('unreadable values give null (never a guessed command)', () => {
    const v = (toStartupConfig({ mode: 'shell' }) as Record<string, unknown>)['version'];
    for (const bad of [
      null,
      'shell',
      [],
      { mode: 'shell' },
      { version: v, mode: 'nope' },
      { version: v, mode: 'command' },
      { version: v, mode: 'shell', command: 'rm -rf /' },
      { version: v, mode: 'command', command: '  padded  ' },
    ]) {
      expect(parseStartupConfig(bad as never)).toBeNull();
    }
  });
});
