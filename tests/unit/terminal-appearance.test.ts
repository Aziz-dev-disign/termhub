import { describe, expect, it } from 'vitest';

import {
  BUILTIN_TERMINAL_THEMES,
  DEFAULT_TERMINAL_APPEARANCE,
  DEFAULT_TERMINAL_BEHAVIOR,
  MAX_THEME_FILE_BYTES,
  TerminalThemeSchema,
  type AppearanceState,
  type TerminalTheme,
} from '@termhub/shared';

import {
  choicesWith,
  isOverridden,
  scopeView,
  withOverride,
  withoutOverride,
} from '../../apps/desktop/src/renderer/src/lib/appearance-scope';
import {
  CURATED_MONOSPACE_FONTS,
  isFontInstalled,
  validateFontName,
} from '../../apps/desktop/src/renderer/src/lib/font-detection';
import {
  fontLoadDescriptors,
  fontMetricsKey,
  inactiveSelectionColor,
  initialTerminalOptions,
  liveTerminalOptions,
  metricsChanged,
  terminalFontStack,
  terminalFontWeights,
  xtermTheme,
} from '../../apps/desktop/src/renderer/src/lib/terminal-appearance';
import {
  SCROLLBACK_LINES,
  TERMINAL_FONT_SIZE,
  TERMINAL_LINE_HEIGHT,
} from '../../apps/desktop/src/renderer/src/lib/terminal-defaults';
import {
  estimateTerminalSize,
  rememberFit,
  setCellSize,
} from '../../apps/desktop/src/renderer/src/lib/terminal-registry';
import {
  duplicateTheme,
  parseThemeFile,
  slugifyThemeName,
  uniqueThemeId,
} from '../../apps/desktop/src/renderer/src/lib/theme-utils';
import { MESSAGES } from '../../apps/desktop/src/renderer/src/lib/i18n/messages';

const INVALID_FONT = MESSAGES.en.settings.terminalAppearance.fontNameInvalid;

const TERMHUB = BUILTIN_TERMINAL_THEMES[0] as TerminalTheme;
const DRACULA = BUILTIN_TERMINAL_THEMES.find((t) => t.id === 'dracula') as TerminalTheme;

function customTheme(id: string, name = id): TerminalTheme {
  return { ...TERMHUB, id, name, colors: { ...TERMHUB.colors, background: '#101010' } };
}

describe('terminal-appearance: xterm options', () => {
  it('builds the font stack with the bundled font and Menlo as fallbacks', () => {
    expect(terminalFontStack('Fira Code')).toBe('"Fira Code", "JetBrains Mono", Menlo, monospace');
    expect(terminalFontStack('JetBrains Mono')).toBe('"JetBrains Mono", Menlo, monospace');
  });

  it('maps font weights to regular / bold xterm weights', () => {
    expect(terminalFontWeights('normal')).toEqual({ fontWeight: '400', fontWeightBold: '700' });
    expect(terminalFontWeights('medium')).toEqual({ fontWeight: '500', fontWeightBold: '700' });
    expect(terminalFontWeights('bold')).toEqual({ fontWeight: '700', fontWeightBold: '800' });
  });

  it('derives the inactive selection from the selection color', () => {
    // Original TermHub palette: rgba(155,128,245,0.35) active, 0.2 inactive.
    expect(inactiveSelectionColor('#9B80F559')).toBe('#9B80F533');
    expect(inactiveSelectionColor('#44475A')).toBe('#44475A99');
  });

  it('maps all 16 ANSI colors and keeps the Terminal Art transparency', () => {
    const theme = xtermTheme(DRACULA, false);
    expect(theme.background).toBe('#282A36');
    expect(theme.black).toBe(DRACULA.colors.ansi[0]);
    expect(theme.brightWhite).toBe(DRACULA.colors.ansi[15]);
    expect(theme.magenta).toBe(DRACULA.colors.ansi[5]);
    expect(xtermTheme(DRACULA, true).background).toBe('rgba(0, 0, 0, 0)');
    expect(xtermTheme(DRACULA, true).foreground).toBe('#F8F8F2');
  });

  it('defaults reproduce the original fixed look', () => {
    const options = initialTerminalOptions(DEFAULT_TERMINAL_APPEARANCE, TERMHUB, DEFAULT_TERMINAL_BEHAVIOR, {
      transparentBackground: false,
    });
    expect(options).toMatchObject({
      fontSize: 13,
      lineHeight: 1.15,
      fontWeight: '400',
      fontWeightBold: '700',
      letterSpacing: 0,
      cursorStyle: 'block',
      cursorBlink: true,
      scrollback: 10_000,
      macOptionIsMeta: true,
      scrollSensitivity: 1,
      smoothScrollDuration: 0,
    });
    expect(options.theme.background).toBe('#171719');
    expect(options.theme.foreground).toBe('#F4F4F5');
    expect(options.theme.cursor).toBe('#9B80F5');
    expect(TERMINAL_FONT_SIZE).toBe(13);
    expect(TERMINAL_LINE_HEIGHT).toBe(1.15);
    expect(SCROLLBACK_LINES).toBe(10_000);
  });

  it('maps behavior: smooth scrolling, sensitivity and Option as Meta', () => {
    const options = liveTerminalOptions(
      DEFAULT_TERMINAL_APPEARANCE,
      TERMHUB,
      { ...DEFAULT_TERMINAL_BEHAVIOR, smoothScrolling: true, scrollSensitivity: 3, optionAsMeta: false },
      { transparentBackground: false },
    );
    expect(options.smoothScrollDuration).toBe(125);
    expect(options.scrollSensitivity).toBe(3);
    expect(options.macOptionIsMeta).toBe(false);
    expect('scrollback' in options).toBe(false);
  });

  it('detects metric changes (refit) but not color / cursor changes', () => {
    const base = liveTerminalOptions(DEFAULT_TERMINAL_APPEARANCE, TERMHUB, DEFAULT_TERMINAL_BEHAVIOR, {
      transparentBackground: false,
    });
    const themed = liveTerminalOptions(
      { ...DEFAULT_TERMINAL_APPEARANCE, themeId: 'dracula', cursorStyle: 'bar' },
      DRACULA,
      DEFAULT_TERMINAL_BEHAVIOR,
      { transparentBackground: false },
    );
    expect(metricsChanged(base, themed)).toBe(false);
    for (const patch of [{ fontSize: 16 }, { fontFamily: 'Menlo' }, { lineHeight: 1.5 }, { letterSpacing: 1 }, { fontWeight: 'bold' as const }]) {
      const next = liveTerminalOptions({ ...DEFAULT_TERMINAL_APPEARANCE, ...patch }, TERMHUB, DEFAULT_TERMINAL_BEHAVIOR, {
        transparentBackground: false,
      });
      expect(metricsChanged(base, next), JSON.stringify(patch)).toBe(true);
    }
  });

  it('keys font metrics and lists fonts to load', () => {
    expect(fontMetricsKey(DEFAULT_TERMINAL_APPEARANCE)).toBe('JetBrains Mono/13/normal/1.15/0');
    expect(fontMetricsKey({ ...DEFAULT_TERMINAL_APPEARANCE, themeId: 'nord' })).toBe(
      fontMetricsKey(DEFAULT_TERMINAL_APPEARANCE),
    );
    expect(fontLoadDescriptors({ ...DEFAULT_TERMINAL_APPEARANCE, fontFamily: 'Menlo', fontWeight: 'medium' })).toEqual([
      '500 13px "Menlo"',
      '700 13px "Menlo"',
      '500 13px "JetBrains Mono"',
      '700 13px "JetBrains Mono"',
    ]);
  });
});

describe('terminal-registry: fitted sizes keyed by font metrics', () => {
  it('never reuses the fitted size of another font', () => {
    const small = fontMetricsKey(DEFAULT_TERMINAL_APPEARANCE);
    const large = fontMetricsKey({ ...DEFAULT_TERMINAL_APPEARANCE, fontSize: 20 });
    rememberFit(small, 801, 401, { cols: 100, rows: 25 });
    expect(estimateTerminalSize(small, 801, 401)).toEqual({ cols: 100, rows: 25 });
    setCellSize(large, 12, 24);
    expect(estimateTerminalSize(large, 801, 401)).toEqual({ cols: 66, rows: 16 });
    setCellSize(small, 8, 16);
    expect(estimateTerminalSize(small, 400, 160)).toEqual({ cols: 50, rows: 10 });
  });
});

describe('theme-utils', () => {
  it('slugifies names into valid unique ids', () => {
    expect(slugifyThemeName('My Théme!! 2')).toBe('my-theme-2');
    expect(slugifyThemeName('***')).toBe('custom-theme');
    expect(uniqueThemeId('termhub', ['termhub'])).toBe('termhub-2');
    expect(uniqueThemeId('a', ['a', 'a-2'])).toBe('a-3');
    expect(uniqueThemeId('fresh', ['a'])).toBe('fresh');
  });

  it('duplicates any theme into a valid custom draft with a free id', () => {
    const copy = duplicateTheme(DRACULA, [customTheme('dracula-copy')]);
    expect(copy.id).toBe('dracula-copy-2');
    expect(copy.name).toBe('Dracula Copy');
    expect(copy.colors).toEqual(DRACULA.colors);
    expect(copy.colors.ansi).not.toBe(DRACULA.colors.ansi);
    expect(TerminalThemeSchema.safeParse(copy).success).toBe(true);
  });

  it('accepts a valid theme file', () => {
    const file = { ...customTheme('catppuccin', 'Catppuccin') };
    const result = parseThemeFile(JSON.stringify(file), 500, []);
    expect(result).toEqual({ ok: true, theme: file, renamedFrom: null });
  });

  it('never overwrites: a used id gets a new free id', () => {
    const file = customTheme('dracula', 'My Dracula');
    const result = parseThemeFile(JSON.stringify(file), 500, [customTheme('dracula-2')]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.renamedFrom).toBe('dracula');
      expect(result.theme.id).toBe('dracula-3');
    }
  });

  it('rejects oversized, non-JSON, malformed and extra-key files with readable errors', () => {
    expect(parseThemeFile('{}', MAX_THEME_FILE_BYTES + 1, [])).toMatchObject({ ok: false });
    expect(parseThemeFile('not json', 10, [])).toEqual({ ok: false, errors: ['The file is not valid JSON.'] });
    expect(parseThemeFile('not json', 10, [], MESSAGES.fr.settings.themeFile)).toEqual({
      ok: false,
      errors: ['Le fichier n\'est pas un JSON valide.'],
    });
    const tooLarge = parseThemeFile('{}', MAX_THEME_FILE_BYTES + 1, [], MESSAGES.fr.settings.themeFile);
    if (!tooLarge.ok) expect(tooLarge.errors[0]).toContain('trop volumineux');

    const badColor = { ...customTheme('x'), colors: { ...TERMHUB.colors, background: 'red' } };
    const r1 = parseThemeFile(JSON.stringify(badColor), 100, []);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.errors.join('\n')).toContain('colors.background');

    const shortAnsi = { ...customTheme('x'), colors: { ...TERMHUB.colors, ansi: ['#000000'] } };
    expect(parseThemeFile(JSON.stringify(shortAnsi), 100, []).ok).toBe(false);

    const withCommand = { ...customTheme('x'), command: 'rm -rf ~' };
    const r2 = parseThemeFile(JSON.stringify(withCommand), 100, []);
    expect(r2.ok).toBe(false);

    const pathId = { ...customTheme('x'), id: '../etc/passwd' };
    expect(parseThemeFile(JSON.stringify(pathId), 100, []).ok).toBe(false);
  });
});

describe('appearance-scope', () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const sessionId = '22222222-2222-4222-8222-222222222222';
  const state: AppearanceState = {
    global: { ...DEFAULT_TERMINAL_APPEARANCE, fontSize: 14 },
    behavior: DEFAULT_TERMINAL_BEHAVIOR,
    customThemes: [],
    projectOverrides: { [projectId]: { themeId: 'nord', fontSize: 16 } },
    sessionOverrides: { [sessionId]: { fontSize: 18 } },
  };

  it('Global scope edits the global appearance itself', () => {
    const view = scopeView(state, { kind: 'global' });
    expect(view.overrides).toBeNull();
    expect(view.effective.value.fontSize).toBe(14);
    expect(isOverridden(view, 'fontSize')).toBe(false);
  });

  it('Project scope inherits from Global', () => {
    const view = scopeView(state, { kind: 'project', projectId });
    expect(view.effective.value).toMatchObject({ themeId: 'nord', fontSize: 16, lineHeight: 1.15 });
    expect(view.inherited.value.fontSize).toBe(14);
    expect(isOverridden(view, 'themeId')).toBe(true);
    expect(isOverridden(view, 'cursorStyle')).toBe(false);
  });

  it('Session scope resolves per property: Session > Project > Global', () => {
    const view = scopeView(state, { kind: 'session', sessionId, projectId });
    expect(view.effective.value).toMatchObject({ themeId: 'nord', fontSize: 18 });
    expect(view.effective.source).toMatchObject({ themeId: 'project', fontSize: 'session', cursorStyle: 'global' });
    expect(view.inherited.value.fontSize).toBe(16);
    expect(view.inherited.source.fontSize).toBe('project');
  });

  it('adds and removes single overrides without touching the others', () => {
    const next = withOverride({ themeId: 'nord' }, 'fontSize', 20);
    expect(next).toEqual({ themeId: 'nord', fontSize: 20 });
    expect(withoutOverride(next, 'themeId')).toEqual({ fontSize: 20 });
    expect(choicesWith([1, 2], 1.5)).toEqual([1, 1.5, 2]);
    expect(choicesWith([1, 2], 2)).toEqual([1, 2]);
  });
});

describe('font-detection', () => {
  it('detects a font when it changes the width over a generic fallback', () => {
    const installed = new Set(['Menlo']);
    const measure = (stack: string): number => {
      const match = /^"([^"]+)"/.exec(stack);
      return match && installed.has(match[1] ?? '') ? 101 : 100;
    };
    expect(isFontInstalled('Menlo', measure)).toBe(true);
    expect(isFontInstalled('Fira Code', measure)).toBe(false);
    // Bundled: always available, never measured.
    expect(isFontInstalled('JetBrains Mono', () => 0)).toBe(true);
  });

  it('curated names are valid font names; free entry is validated', () => {
    for (const family of CURATED_MONOSPACE_FONTS) expect(validateFontName(family, INVALID_FONT).ok, family).toBe(true);
    expect(validateFontName('  Fira Code ', INVALID_FONT)).toEqual({ ok: true, family: 'Fira Code' });
    expect(validateFontName('Evil", serif; x', INVALID_FONT).ok).toBe(false);
    expect(validateFontName('', INVALID_FONT).ok).toBe(false);
  });
});
