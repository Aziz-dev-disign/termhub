import { describe, expect, it } from 'vitest';

import { errorMessage } from './app-error';
import { MESSAGES } from './i18n/messages';

/** Settings lot 6: user-visible error text per interface language (the code is never translated). */
describe('errorMessage', () => {
  it('shows Main\'s raw message unchanged in English', () => {
    expect(errorMessage({ code: 'SESSION_NOT_FOUND', message: 'tmux session "x" is gone' }, 'en')).toBe(
      'tmux session "x" is gone',
    );
  });

  it('maps a known code to its French message', () => {
    const expected = MESSAGES.fr.errors.codes.SESSION_NOT_FOUND;
    expect(typeof expected).toBe('string');
    expect(errorMessage({ code: 'SESSION_NOT_FOUND', message: 'tmux session "x" is gone' }, 'fr')).toBe(expected);
  });

  it('keeps Main\'s detail for codes whose catalog entry is a function', () => {
    const text = errorMessage({ code: 'PROJECT_PATH_INVALID', message: 'ENOENT: no such directory' }, 'fr');
    expect(text).toContain('ENOENT: no such directory');
    expect(text).not.toBe('ENOENT: no such directory');
  });

  it('falls back to the raw message for an unknown code', () => {
    expect(errorMessage({ code: 'SOMETHING_NEW', message: 'Raw detail' }, 'fr')).toBe('Raw detail');
  });
});
