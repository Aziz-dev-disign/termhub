import { describe, expect, it } from 'vitest';
import { describeError, redactLogText, stackFrames } from './logger';

describe('describeError / redactLogText (Phase 9, L3)', () => {
  it('replaces absolute and home-relative paths, keeps the error name and code', () => {
    const err = Object.assign(new Error("ENOENT: no such file or directory, open '/Users/alice/projects/secret/termhub.db'"), {
      code: 'ENOENT',
    });
    const text = describeError(err);
    expect(text).toBe("Error [ENOENT]: ENOENT: no such file or directory, open '<path>'");
    expect(redactLogText('cwd ~/work/x and /private/tmp/y')).toBe('cwd <path> and <path>');
    expect(redactLogText('see file:///Users/alice/a.txt')).toBe('see <path>');
  });

  it('never logs a command line (Node execFile "Command failed: <argv>")', () => {
    const err = new Error('Command failed: /opt/homebrew/bin/tmux -L termhub new-session -c /Users/alice/p -- /bin/zsh -l\nstderr');
    expect(describeError(err)).toBe('Error: Command failed');
  });

  it('keeps URLs, tmux session names and plain words; only the first line; bounded length', () => {
    expect(redactLogText('fetch https://example.com/a/b failed')).toBe('fetch https://example.com/a/b failed');
    expect(redactLogText('tmux session not found: termhub_abc-1')).toBe('tmux session not found: termhub_abc-1');
    expect(redactLogText('line one\n/secret/line/two')).toBe('line one');
    expect(redactLogText('x'.repeat(500)).length).toBeLessThanOrEqual(201);
    expect(describeError('raw /Users/alice/x')).toBe('raw <path>');
    expect(describeError(42)).toBe('42');
  });

  it('stackFrames drops the (unredacted) message line', () => {
    const err = new Error('open /Users/alice/secret');
    const frames = stackFrames(err) ?? '';
    expect(frames).not.toContain('secret');
    expect(frames).toMatch(/^\s+at /);
    expect(stackFrames('not an error')).toBeUndefined();
  });
});
