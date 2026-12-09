import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  createFakeSystemTheme,
  createNativeSystemTheme,
  isFakeSystemAppearance,
  type NativeThemeLike,
  type ThemeSource,
} from './system-theme';

class FakeNativeTheme extends EventEmitter implements NativeThemeLike {
  themeSourceWrites: ThemeSource[] = [];
  private source: ThemeSource = 'system';
  constructor(public macDark = true) {
    super();
  }
  get themeSource(): ThemeSource {
    return this.source;
  }
  set themeSource(value: ThemeSource) {
    this.themeSourceWrites.push(value);
    this.source = value;
    this.emit('updated');
  }
  get shouldUseDarkColors(): boolean {
    return this.source === 'system' ? this.macDark : this.source === 'dark';
  }
}

describe('createNativeSystemTheme', () => {
  it('reads shouldUseDarkColors, sets the app theme source only when it differs, and (un)subscribes to updated', () => {
    const native = new FakeNativeTheme(false);
    const theme = createNativeSystemTheme(native);
    expect(theme.shouldUseDarkColors()).toBe(false);
    theme.setThemeSource('system');
    expect(native.themeSourceWrites).toEqual([]);
    theme.setThemeSource('dark');
    expect(native.themeSourceWrites).toEqual(['dark']);
    expect(theme.shouldUseDarkColors()).toBe(true);

    const listener = vi.fn();
    const off = theme.onUpdated(listener);
    native.emit('updated');
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    native.emit('updated');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(native.listenerCount('updated')).toBe(0);
  });
});

describe('createFakeSystemTheme (test hook)', () => {
  it('reports the faked macOS value while the source is system, the forced value otherwise', () => {
    const fake = createFakeSystemTheme('light');
    expect(fake.shouldUseDarkColors()).toBe(false);
    fake.setThemeSource('dark');
    expect(fake.shouldUseDarkColors()).toBe(true);
    fake.setThemeSource('system');
    expect(fake.shouldUseDarkColors()).toBe(false);
  });

  it('emits updated only when the faked value changes', () => {
    const fake = createFakeSystemTheme('dark');
    const listener = vi.fn();
    const off = fake.onUpdated(listener);
    fake.setSystemAppearance('dark');
    expect(listener).not.toHaveBeenCalled();
    fake.setSystemAppearance('light');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(fake.shouldUseDarkColors()).toBe(false);
    off();
    fake.setSystemAppearance('dark');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("drives the app's nativeTheme with the effective value ('system' is forwarded as the faked value)", () => {
    const native = new FakeNativeTheme(true);
    const fake = createFakeSystemTheme('light', native);
    fake.setThemeSource('system');
    expect(native.themeSource).toBe('light');
    fake.setSystemAppearance('dark');
    expect(native.themeSource).toBe('dark');
    fake.setThemeSource('light');
    expect(native.themeSource).toBe('light');
    fake.setSystemAppearance('light');
    fake.setSystemAppearance('dark'); // forced 'light' stays
    expect(native.themeSource).toBe('light');
    expect(native.themeSourceWrites).not.toContain('system');
  });

  it('isFakeSystemAppearance accepts dark / light only', () => {
    expect(isFakeSystemAppearance('dark')).toBe(true);
    expect(isFakeSystemAppearance('light')).toBe(true);
    for (const bad of ['system', 'Dark', 1, null, undefined]) expect(isFakeSystemAppearance(bad)).toBe(false);
  });
});
