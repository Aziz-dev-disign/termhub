import { describe, expect, it } from 'vitest';
import {
  ACCENT_PRESETS,
  DEFAULT_UI_APPEARANCE,
  SetUiAppearanceRequestSchema,
  UI_FONT_SIZE_OFFSET,
  UiAppearanceSchema,
} from '../../packages/shared/src';

describe('ui appearance contract', () => {
  it('defaults keep the TermHub look (dark, violet accent)', () => {
    expect(UiAppearanceSchema.parse(DEFAULT_UI_APPEARANCE)).toEqual({
      theme: 'dark',
      accentColor: '#9B80F5',
      uiFontSize: 'default',
      motion: 'system',
    });
    expect(ACCENT_PRESETS[0]?.color).toBe(DEFAULT_UI_APPEARANCE.accentColor);
  });

  it('presets are valid and unique', () => {
    for (const preset of ACCENT_PRESETS) expect(UiAppearanceSchema.shape.accentColor.parse(preset.color)).toBe(preset.color);
    expect(new Set(ACCENT_PRESETS.map((p) => p.id)).size).toBe(ACCENT_PRESETS.length);
  });

  it('every font size has an offset', () => {
    for (const size of UiAppearanceSchema.shape.uiFontSize.options) expect(typeof UI_FONT_SIZE_OFFSET[size]).toBe('number');
  });

  it('patches are partial and strict; colors cannot carry CSS', () => {
    expect(SetUiAppearanceRequestSchema.safeParse({ patch: { theme: 'light' } }).success).toBe(true);
    expect(SetUiAppearanceRequestSchema.safeParse({ patch: { theme: 'sepia' } }).success).toBe(false);
    for (const bad of ['#FFF', 'red', '#9B80F5;x', '#9B80F5AA', 'var(--x)']) {
      expect(SetUiAppearanceRequestSchema.safeParse({ patch: { accentColor: bad } }).success, bad).toBe(false);
    }
    expect(SetUiAppearanceRequestSchema.safeParse({ patch: { density: 'comfortable' } }).success).toBe(false);
  });
});
