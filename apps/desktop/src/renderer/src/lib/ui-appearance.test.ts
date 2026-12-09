import { ACCENT_PRESETS, DEFAULT_UI_APPEARANCE, type UiAppearance } from '@termhub/shared/ui-appearance';
import { describe, expect, it } from 'vitest';

import {
  ACCENT_FOREGROUND_DARK,
  ACCENT_FOREGROUND_LIGHT,
  accentForeground,
  applyDocumentAppearance,
  contrastRatio,
  deriveAccentTokens,
  documentAppearance,
  fontSizeOffsetPx,
  initialAppearance,
  legibleAccent,
  MIN_ACCENT_CONTRAST,
  mixHex,
  parseHex,
  readCachedAppearance,
  resolveMotion,
  resolveTheme,
  THEME_BACKGROUND,
  toHex,
  UI_APPEARANCE_CACHE_KEY,
  writeCachedAppearance,
  type AppearanceTarget,
} from './ui-appearance';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function appearance(over: Partial<UiAppearance> = {}): UiAppearance {
  return { ...DEFAULT_UI_APPEARANCE, ...over };
}

describe('color math', () => {
  it('parses and formats #RRGGBB', () => {
    expect(parseHex('#9b80f5')).toEqual({ r: 0x9b, g: 0x80, b: 0xf5 });
    expect(parseHex('#fff')).toBeNull();
    expect(parseHex('9B80F5')).toBeNull();
    expect(toHex({ r: 300, g: -4, b: 15.6 })).toBe('#FF0010');
  });

  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(contrastRatio('#000000', '#FFFFFF'), 10);
  });

  it('mixes colors linearly', () => {
    expect(mixHex('#000000', '#FFFFFF', 0)).toBe('#000000');
    expect(mixHex('#000000', '#FFFFFF', 1)).toBe('#FFFFFF');
    expect(mixHex('#000000', '#FFFFFF', 0.5)).toBe('#808080');
  });
});

describe('accent derivations', () => {
  it('keeps the historical dark tokens for the default violet (no visual change)', () => {
    expect(deriveAccentTokens('#9B80F5', 'dark')).toEqual({ accent: '#9B80F5', hover: '#AB94F7', foreground: '#121214' });
  });

  it('keeps every preset unchanged on dark', () => {
    for (const preset of ACCENT_PRESETS) {
      expect(legibleAccent(preset.color, 'dark')).toBe(preset.color.toUpperCase());
    }
  });

  it('darkens accents on light until they read as text on the light background', () => {
    for (const preset of ACCENT_PRESETS) {
      const accent = legibleAccent(preset.color, 'light');
      expect(contrastRatio(accent, THEME_BACKGROUND.light)).toBeGreaterThanOrEqual(MIN_ACCENT_CONTRAST);
      // Same color family: darker, never lighter.
      expect(contrastRatio(accent, '#000000')).toBeLessThanOrEqual(contrastRatio(preset.color, '#000000'));
    }
  });

  it('lightens a too-dark custom accent on dark', () => {
    const accent = legibleAccent('#2A1E66', 'dark');
    expect(accent).not.toBe('#2A1E66');
    expect(contrastRatio(accent, THEME_BACKGROUND.dark)).toBeGreaterThanOrEqual(MIN_ACCENT_CONTRAST);
  });

  it('leaves an already legible custom accent as chosen (upper-cased)', () => {
    expect(legibleAccent('#3b2a8c', 'light')).toBe('#3B2A8C');
  });

  it('chooses a readable foreground on the accent', () => {
    expect(accentForeground('#F5E663')).toBe(ACCENT_FOREGROUND_DARK);
    expect(accentForeground('#3A2A8C')).toBe(ACCENT_FOREGROUND_LIGHT);
    for (const theme of ['dark', 'light'] as const) {
      for (const color of [...ACCENT_PRESETS.map((p) => p.color), '#FFFFFF', '#000000', '#808080', '#FF0000']) {
        const tokens = deriveAccentTokens(color, theme);
        expect(contrastRatio(tokens.foreground, tokens.accent)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('derives the hover shade toward white on dark and toward black on light', () => {
    const dark = deriveAccentTokens('#6CA0F0', 'dark');
    expect(contrastRatio(dark.hover, '#000000')).toBeGreaterThan(contrastRatio(dark.accent, '#000000'));
    const light = deriveAccentTokens('#6CA0F0', 'light');
    expect(contrastRatio(light.hover, '#FFFFFF')).toBeGreaterThan(contrastRatio(light.accent, '#FFFFFF'));
  });
});

describe('theme, motion and type scale', () => {
  it('resolves the theme', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('resolves motion; "full" wins over macOS Reduce motion', () => {
    expect(resolveMotion('system', true)).toBe('reduced');
    expect(resolveMotion('system', false)).toBe('full');
    expect(resolveMotion('full', true)).toBe('full');
    expect(resolveMotion('reduced', false)).toBe('reduced');
  });

  it('maps the interface text size to a pixel offset', () => {
    expect([fontSizeOffsetPx('small'), fontSizeOffsetPx('default'), fontSizeOffsetPx('large'), fontSizeOffsetPx('larger')]).toEqual([
      -1, 0, 1, 2,
    ]);
  });
});

describe('document mapping', () => {
  it('maps the defaults to the historical dark look', () => {
    const view = documentAppearance(DEFAULT_UI_APPEARANCE, 'dark', false);
    expect(view).toEqual({
      attributes: { 'data-theme': 'dark', 'data-theme-setting': 'dark', 'data-motion': 'full', 'data-ui-font-size': 'default' },
      properties: { '--th-accent': '#9B80F5', '--th-accent-hover': '#AB94F7', '--th-accent-fg': '#121214', '--th-font-offset': '0px' },
      darkClass: true,
    });
  });

  it('maps a light, large, reduced-motion appearance', () => {
    const view = documentAppearance(appearance({ theme: 'system', uiFontSize: 'larger', motion: 'system' }), 'light', true);
    expect(view.attributes).toEqual({
      'data-theme': 'light',
      'data-theme-setting': 'system',
      'data-motion': 'reduced',
      'data-ui-font-size': 'larger',
    });
    expect(view.properties['--th-font-offset']).toBe('2px');
    expect(view.properties['--th-accent-fg']).toBe('#FFFFFF');
    expect(view.darkClass).toBe(false);
  });

  it('writes attributes, variables and the dark class on the target', () => {
    const attributes = new Map<string, string>();
    const properties = new Map<string, string>();
    const classes = new Set<string>(['dark']);
    const target: AppearanceTarget = {
      setAttribute: (name, value) => void attributes.set(name, value),
      style: { setProperty: (name, value) => void properties.set(name, value) },
      classList: {
        toggle: (token, force) => {
          if (force) classes.add(token);
          else classes.delete(token);
          return Boolean(force);
        },
      },
    };
    applyDocumentAppearance(target, documentAppearance(appearance({ theme: 'light' }), 'light', false));
    expect(attributes.get('data-theme')).toBe('light');
    expect(properties.get('--th-accent')).toBe(legibleAccent('#9B80F5', 'light'));
    expect(classes.has('dark')).toBe(false);
  });
});

describe('startup cache', () => {
  it('round-trips the appearance', () => {
    const storage = memoryStorage();
    const value = appearance({ theme: 'light', accentColor: '#4FC1C0', uiFontSize: 'large', motion: 'reduced' });
    writeCachedAppearance(storage, value);
    expect(readCachedAppearance(storage)).toEqual(value);
    expect(initialAppearance(storage)).toEqual(value);
  });

  it('falls back to the defaults when absent, invalid or unreadable', () => {
    expect(initialAppearance(null)).toEqual(DEFAULT_UI_APPEARANCE);
    expect(initialAppearance(memoryStorage())).toEqual(DEFAULT_UI_APPEARANCE);
    expect(initialAppearance(memoryStorage({ [UI_APPEARANCE_CACHE_KEY]: '{not json' }))).toEqual(DEFAULT_UI_APPEARANCE);
    expect(
      initialAppearance(memoryStorage({ [UI_APPEARANCE_CACHE_KEY]: JSON.stringify({ ...DEFAULT_UI_APPEARANCE, theme: 'neon' }) })),
    ).toEqual(DEFAULT_UI_APPEARANCE);
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(initialAppearance(throwing)).toEqual(DEFAULT_UI_APPEARANCE);
    expect(() => writeCachedAppearance(throwing, DEFAULT_UI_APPEARANCE)).not.toThrow();
  });
});
