import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LANGUAGE_PREFERENCE,
  SetLanguageRequestSchema,
  resolveLanguage,
  resolveSystemLanguage,
} from '../../packages/shared/src';

describe('language contract', () => {
  it('defaults to the system language with an English fallback', () => {
    expect(DEFAULT_LANGUAGE_PREFERENCE).toBe('system');
    expect(resolveSystemLanguage([])).toBe('en');
    expect(resolveSystemLanguage(['de-DE', 'ja'])).toBe('en');
  });

  it('takes the first supported macOS language', () => {
    expect(resolveSystemLanguage(['fr-FR', 'en-US'])).toBe('fr');
    expect(resolveSystemLanguage(['en-BF', 'fr'])).toBe('en');
    expect(resolveSystemLanguage(['de', 'fr_CA', 'en'])).toBe('fr');
    expect(resolveSystemLanguage(['FR'])).toBe('fr');
  });

  it('an explicit choice wins over the system', () => {
    expect(resolveLanguage('fr', ['en-US'])).toBe('fr');
    expect(resolveLanguage('en', ['fr-FR'])).toBe('en');
    expect(resolveLanguage('system', ['fr-FR'])).toBe('fr');
  });

  it('rejects unknown languages and extra fields', () => {
    expect(SetLanguageRequestSchema.safeParse({ preference: 'fr' }).success).toBe(true);
    expect(SetLanguageRequestSchema.safeParse({ preference: 'de' }).success).toBe(false);
    expect(SetLanguageRequestSchema.safeParse({ preference: 'fr', x: 1 }).success).toBe(false);
  });
});
