import { describe, expect, it } from 'vitest';
import {
  BUILTIN_TERMINAL_THEMES,
  DEFAULT_TERMINAL_APPEARANCE,
  DEFAULT_TERMINAL_BEHAVIOR,
  DEFAULT_TERMINAL_THEME_ID,
  DeleteCustomThemeRequestSchema,
  FontFamilyNameSchema,
  SaveCustomThemeRequestSchema,
  SetGlobalAppearanceRequestSchema,
  SetSessionAppearanceRequestSchema,
  TERMINAL_APPEARANCE_KEYS,
  TerminalAppearanceSchema,
  TerminalBehaviorSchema,
  TerminalThemeSchema,
  findTerminalTheme,
  isBuiltinThemeId,
  resolveTerminalAppearance,
  resolveTerminalTheme,
  type TerminalTheme,
} from '../../packages/shared/src';

const custom: TerminalTheme = {
  id: 'my-theme',
  name: 'My Theme',
  type: 'dark',
  version: 1,
  colors: {
    background: '#1E1E2E',
    foreground: '#CDD6F4',
    cursor: '#F5E0DC',
    cursorAccent: '#1E1E2E',
    selectionBackground: '#45475A',
    ansi: Array.from({ length: 16 }, () => '#89B4FA'),
  },
};

describe('built-in terminal themes', () => {
  it('ships the default plus the six themes of the specification, all valid and unique', () => {
    expect(BUILTIN_TERMINAL_THEMES.map((t) => t.name)).toEqual([
      'TermHub',
      'Dracula',
      'One Dark',
      'Solarized Dark',
      'GitHub Light',
      'Ubuntu',
      'Nord',
    ]);
    for (const t of BUILTIN_TERMINAL_THEMES) expect(TerminalThemeSchema.parse(t)).toEqual(t);
    expect(new Set(BUILTIN_TERMINAL_THEMES.map((t) => t.id)).size).toBe(BUILTIN_TERMINAL_THEMES.length);
    expect(BUILTIN_TERMINAL_THEMES[0]?.id).toBe(DEFAULT_TERMINAL_THEME_ID);
  });

  it('are immutable', () => {
    expect(Object.isFrozen(BUILTIN_TERMINAL_THEMES)).toBe(true);
    expect(isBuiltinThemeId('dracula')).toBe(true);
    expect(isBuiltinThemeId('my-theme')).toBe(false);
  });

  it('lookup: built-in first, custom next, unknown falls back to the default', () => {
    expect(findTerminalTheme('nord', [custom])?.name).toBe('Nord');
    expect(findTerminalTheme('my-theme', [custom])).toBe(custom);
    expect(findTerminalTheme('gone', [custom])).toBeUndefined();
    expect(resolveTerminalTheme('gone', [custom]).id).toBe(DEFAULT_TERMINAL_THEME_ID);
  });
});

describe('theme validation (import format)', () => {
  it('accepts the documented JSON format', () => {
    expect(TerminalThemeSchema.parse(custom)).toEqual(custom);
  });

  it.each([
    ['unknown key', { ...custom, command: 'rm -rf /' }],
    ['unknown color key', { ...custom, colors: { ...custom.colors, shell: '/bin/sh' } }],
    ['15 ANSI colors', { ...custom, colors: { ...custom.colors, ansi: custom.colors.ansi.slice(0, 15) } }],
    ['bad color', { ...custom, colors: { ...custom.colors, background: 'red' } }],
    ['short hex', { ...custom, colors: { ...custom.colors, background: '#FFF' } }],
    ['css injection in color', { ...custom, colors: { ...custom.colors, cursor: '#FFFFFF; background:url(x)' } }],
    ['path-like id', { ...custom, id: '../evil' }],
    ['upper-case id', { ...custom, id: 'Theme' }],
    ['control char in name', { ...custom, name: 'a\u0007b' }],
    ['empty name', { ...custom, name: '   ' }],
    ['wrong version', { ...custom, version: 2 }],
    ['wrong type', { ...custom, type: 'neon' }],
  ])('rejects %s', (_label, value) => {
    expect(TerminalThemeSchema.safeParse(value).success).toBe(false);
  });

  it('accepts #RRGGBBAA (translucent selection)', () => {
    const t = { ...custom, colors: { ...custom.colors, selectionBackground: '#9B80F559' } };
    expect(TerminalThemeSchema.safeParse(t).success).toBe(true);
  });
});

describe('appearance and behavior', () => {
  it('defaults keep the pre-lot-2 look and are valid', () => {
    expect(TerminalAppearanceSchema.parse(DEFAULT_TERMINAL_APPEARANCE)).toEqual({
      themeId: 'termhub',
      fontFamily: 'JetBrains Mono',
      fontSize: 13,
      fontWeight: 'normal',
      lineHeight: 1.15,
      letterSpacing: 0,
      cursorStyle: 'block',
      cursorBlink: true,
    });
    expect(TerminalBehaviorSchema.parse(DEFAULT_TERMINAL_BEHAVIOR)).toEqual(DEFAULT_TERMINAL_BEHAVIOR);
    expect(DEFAULT_TERMINAL_BEHAVIOR.scrollback).toBe(10_000);
    expect(DEFAULT_TERMINAL_BEHAVIOR.optionAsMeta).toBe(true);
  });

  it('font names cannot carry CSS', () => {
    expect(FontFamilyNameSchema.safeParse('Fira Code').success).toBe(true);
    expect(FontFamilyNameSchema.safeParse('MesloLGS NF').success).toBe(true);
    for (const bad of ['"Evil"', 'A, serif', 'a;b', 'x}body{', '', ' '.repeat(3)]) {
      expect(FontFamilyNameSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('ranges are enforced', () => {
    expect(SetGlobalAppearanceRequestSchema.safeParse({ patch: { fontSize: 9 } }).success).toBe(false);
    expect(SetGlobalAppearanceRequestSchema.safeParse({ patch: { fontSize: 25 } }).success).toBe(false);
    expect(SetGlobalAppearanceRequestSchema.safeParse({ patch: { fontSize: 14 } }).success).toBe(true);
    expect(SetGlobalAppearanceRequestSchema.safeParse({ patch: { lineHeight: 2.5 } }).success).toBe(false);
    expect(SetGlobalAppearanceRequestSchema.safeParse({ patch: { extra: 1 } }).success).toBe(false);
  });

  it('resolves Session > Project > Global per property and reports the source', () => {
    const global = { ...DEFAULT_TERMINAL_APPEARANCE };
    const project = { themeId: 'nord', fontSize: 15 };
    const session = { fontSize: 18 };
    const { value, source } = resolveTerminalAppearance(global, project, session);
    expect(value).toEqual({ ...global, themeId: 'nord', fontSize: 18 });
    expect(source.fontSize).toBe('session');
    expect(source.themeId).toBe('project');
    expect(source.cursorStyle).toBe('global');
    expect(Object.keys(source).sort()).toEqual([...TERMINAL_APPEARANCE_KEYS].sort());
  });

  it('a global change never overwrites overrides; {} inherits everything', () => {
    const project = { themeId: 'nord' };
    const after = resolveTerminalAppearance({ ...DEFAULT_TERMINAL_APPEARANCE, themeId: 'dracula', fontSize: 16 }, project, {});
    expect(after.value.themeId).toBe('nord');
    expect(after.value.fontSize).toBe(16);
    expect(resolveTerminalAppearance(DEFAULT_TERMINAL_APPEARANCE, {}, {}).value).toEqual(DEFAULT_TERMINAL_APPEARANCE);
    expect(resolveTerminalAppearance(DEFAULT_TERMINAL_APPEARANCE, null, undefined).value).toEqual(
      DEFAULT_TERMINAL_APPEARANCE,
    );
  });

  it('request schemas are strict', () => {
    expect(SetSessionAppearanceRequestSchema.safeParse({ sessionId: 'nope', overrides: {} }).success).toBe(false);
    expect(
      SaveCustomThemeRequestSchema.safeParse({ theme: custom, replace: false, overwrite: true }).success,
    ).toBe(false);
    expect(DeleteCustomThemeRequestSchema.safeParse({ themeId: 'my-theme', replacementThemeId: 'termhub' }).success).toBe(
      true,
    );
  });
});
